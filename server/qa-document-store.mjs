import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

export const QA_DOCUMENT_SCHEMA_VERSION = 1;
export const QA_DOCUMENT_MAX_FILE_BYTES = 32 * 1024 * 1024;
export const QA_EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;
export const QA_EVIDENCE_MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_EVIDENCE_COUNT = 500;
const MAX_REPORT_COUNT = 500;
const MAX_REVIEW_COUNT = 5000;
const MAX_REPORT_BYTES = 2 * 1024 * 1024;
const LOCK_WAIT_MS = 5000;
const LOCK_STALE_MS = 30000;
const STATES = new Set([
  'draft',
  'in-review',
  'approved',
  'changes-requested',
  'rejected'
]);
const ENTITY_TYPES = new Set([
  'requirement',
  'testCase',
  'manualExecution',
  'defect',
  'apiRun'
]);
const REVIEW_DECISIONS = new Set(['approve', 'reject', 'request-changes']);
const MIME_TYPES = new Map([
  ['.pdf', 'application/pdf'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.txt', 'text/plain']
]);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STORE_KEYS = ['schemaVersion', 'evidences', 'reports', 'reviews'];
const EVIDENCE_KEYS = [
  'id',
  'projectId',
  'entityType',
  'entityId',
  'fileName',
  'mediaType',
  'sizeBytes',
  'sha256',
  'uploadedAt',
  'uploadedBy',
  'blobName'
];
const REPORT_KEYS = [
  'id',
  'projectId',
  'version',
  'title',
  'createdAt',
  'createdBy',
  'status',
  'submittedAt',
  'snapshot'
];
const REVIEW_KEYS = [
  'id',
  'projectId',
  'reportId',
  'reviewer',
  'decision',
  'comments',
  'decidedAt'
];

export class QaDocumentStoreError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = 'QaDocumentStoreError';
    this.status = status;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanText(value, field, maxLength, allowEmpty = false) {
  if (
    typeof value !== 'string' ||
    value.length > maxLength ||
    (!allowEmpty && value.trim().length === 0) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  ) {
    throw new QaDocumentStoreError(`El campo ${field} no es válido.`, 400);
  }
  return value.trim();
}

function exactKeys(value, keys) {
  return isRecord(value) &&
    Object.keys(value).length === keys.length &&
    Object.keys(value).every(key => keys.includes(key));
}

function validStoredFileName(fileName) {
  return typeof fileName === 'string' &&
    basename(fileName) === fileName &&
    !/[\\/:<>:"|?*]/.test(fileName) &&
    !fileName.startsWith('.') &&
    !/[\u0000-\u001f\u007f]/.test(fileName);
}

function validateData(data) {
  if (
    !exactKeys(data, STORE_KEYS) ||
    data.schemaVersion !== QA_DOCUMENT_SCHEMA_VERSION ||
    !Array.isArray(data.evidences) ||
    data.evidences.length > MAX_EVIDENCE_COUNT ||
    !Array.isArray(data.reports) ||
    data.reports.length > MAX_REPORT_COUNT ||
    !Array.isArray(data.reviews) ||
    data.reviews.length > MAX_REVIEW_COUNT
  ) {
    throw new QaDocumentStoreError('El esquema documental no es compatible; no se modificó.');
  }
  const ids = new Set();
  for (const evidence of data.evidences) {
    if (
      !exactKeys(evidence, EVIDENCE_KEYS) ||
      !UUID_PATTERN.test(evidence.id) ||
      !UUID_PATTERN.test(evidence.projectId) ||
      !ENTITY_TYPES.has(evidence.entityType) ||
      !UUID_PATTERN.test(evidence.entityId) ||
      !validStoredFileName(evidence.fileName) ||
      MIME_TYPES.get(evidence.fileName.slice(evidence.fileName.lastIndexOf('.')).toLowerCase()) !== evidence.mediaType ||
      !Number.isSafeInteger(evidence.sizeBytes) ||
      evidence.sizeBytes < 1 ||
      evidence.sizeBytes > QA_EVIDENCE_MAX_BYTES ||
      !/^[a-f0-9]{64}$/.test(evidence.sha256) ||
      !Number.isFinite(Date.parse(evidence.uploadedAt)) ||
      !cleanText(evidence.uploadedBy, 'uploadedBy', 120) ||
      evidence.blobName !== `${evidence.id}.blob`
    ) {
      throw new QaDocumentStoreError('Un registro de evidencia no cumple el esquema.');
    }
    if (ids.has(evidence.id)) throw new QaDocumentStoreError('Hay identificadores duplicados.');
    ids.add(evidence.id);
  }
  if (data.evidences.reduce((sum, item) => sum + item.sizeBytes, 0) > QA_EVIDENCE_MAX_TOTAL_BYTES) {
    throw new QaDocumentStoreError('El almacenamiento de evidencias supera su límite.');
  }
  for (const report of data.reports) {
    if (
      !exactKeys(report, REPORT_KEYS) ||
      !UUID_PATTERN.test(report.id) ||
      !UUID_PATTERN.test(report.projectId) ||
      !Number.isSafeInteger(report.version) ||
      report.version < 1 ||
      !cleanText(report.title, 'title', 200) ||
      !Number.isFinite(Date.parse(report.createdAt)) ||
      !cleanText(report.createdBy, 'createdBy', 120) ||
      !STATES.has(report.status) ||
      !(report.submittedAt === null || Number.isFinite(Date.parse(report.submittedAt))) ||
      !isRecord(report.snapshot) ||
      Buffer.byteLength(JSON.stringify(report.snapshot), 'utf8') > MAX_REPORT_BYTES
    ) {
      throw new QaDocumentStoreError('Un informe QA no cumple el esquema.');
    }
    if (ids.has(report.id)) throw new QaDocumentStoreError('Hay identificadores duplicados.');
    ids.add(report.id);
  }
  const reportsById = new Map(data.reports.map(report => [report.id, report]));
  for (const review of data.reviews) {
    if (
      !exactKeys(review, REVIEW_KEYS) ||
      !UUID_PATTERN.test(review.id) ||
      !UUID_PATTERN.test(review.projectId) ||
      !UUID_PATTERN.test(review.reportId) ||
      !cleanText(review.reviewer, 'reviewer', 120) ||
      !REVIEW_DECISIONS.has(review.decision) ||
      !cleanText(review.comments, 'comments', 5000, true) ||
      !Number.isFinite(Date.parse(review.decidedAt)) ||
      reportsById.get(review.reportId)?.projectId !== review.projectId
    ) {
      throw new QaDocumentStoreError('Una revisión documental no cumple el esquema.');
    }
    if (ids.has(review.id)) throw new QaDocumentStoreError('Hay identificadores duplicados.');
    ids.add(review.id);
  }
}

function emptyData() {
  return {
    schemaVersion: QA_DOCUMENT_SCHEMA_VERSION,
    evidences: [],
    reports: [],
    reviews: []
  };
}

function isProcessAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function getDefaultFilePath() {
  const dataDirectory = process.env.TESTPILOT_DATA_DIR ||
    (process.platform === 'win32' && process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'TestPilotAI')
      : join(homedir(), '.testpilot-ai'));
  return join(resolve(dataDirectory), 'qa-documents.json');
}

function validateEvidenceBytes(extension, mediaType, bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > QA_EVIDENCE_MAX_BYTES) {
    throw new QaDocumentStoreError('El archivo de evidencia supera el límite de 5 MiB o está vacío.', 413);
  }
  if (MIME_TYPES.get(extension) !== mediaType) {
    throw new QaDocumentStoreError('El tipo de archivo no coincide con su extensión.', 415);
  }
  const validSignature = extension === '.png'
    ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : extension === '.jpg' || extension === '.jpeg'
      ? bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : extension === '.webp'
        ? bytes.length >= 12 &&
          bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
          bytes.subarray(8, 12).toString('ascii') === 'WEBP'
        : extension === '.pdf'
          ? bytes.subarray(0, 5).toString('ascii') === '%PDF-'
          : extension === '.txt'
            ? validUtf8Text(bytes)
            : false;
  if (!validSignature) {
    throw new QaDocumentStoreError('El contenido del archivo no coincide con el tipo permitido.', 415);
  }
}

function validUtf8Text(bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text);
  } catch {
    return false;
  }
}

export class QaDocumentStore {
  constructor({
    filePath = getDefaultFilePath(),
    now = () => new Date(),
    renameFile = rename
  } = {}) {
    this.filePath = resolve(filePath);
    this.evidenceDirectory = join(dirname(this.filePath), 'qa-evidence');
    this.lockPath = `${this.filePath}.lock`;
    this.now = now;
    this.renameFile = renameFile;
  }

  async load() {
    let info;
    try {
      info = await stat(this.filePath);
    } catch (error) {
      if (error.code === 'ENOENT') return emptyData();
      throw new QaDocumentStoreError('No se pudo acceder al almacenamiento documental.');
    }
    if (info.size > QA_DOCUMENT_MAX_FILE_BYTES) {
      throw new QaDocumentStoreError('El almacenamiento documental supera el límite permitido.');
    }
    let contents;
    try {
      contents = await readFile(this.filePath, 'utf8');
    } catch {
      throw new QaDocumentStoreError('No se pudo leer el almacenamiento documental.');
    }
    let data;
    try {
      data = JSON.parse(contents);
    } catch {
      throw new QaDocumentStoreError('El almacenamiento documental está corrupto; no se modificó.');
    }
    validateData(data);
    return data;
  }

  async save(data) {
    validateData(data);
    const contents = JSON.stringify(data);
    if (Buffer.byteLength(contents, 'utf8') > QA_DOCUMENT_MAX_FILE_BYTES) {
      throw new QaDocumentStoreError('El almacenamiento documental alcanzó el límite permitido.');
    }
    const temporaryPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      const handle = await open(temporaryPath, 'wx', 0o600);
      try {
        await handle.writeFile(contents, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await this.renameFile(temporaryPath, this.filePath);
    } catch {
      throw new QaDocumentStoreError('No se pudo escribir el almacenamiento documental.');
    } finally {
      await rm(temporaryPath, { force: true });
    }
  }

  async withLock(operation) {
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 }).catch(() => {
      throw new QaDocumentStoreError('No se pudo acceder al directorio documental.');
    });
    const startedAt = Date.now();
    let handle;
    while (Date.now() - startedAt < LOCK_WAIT_MS) {
      try {
        handle = await open(this.lockPath, 'wx', 0o600);
        await handle.writeFile(JSON.stringify({ pid: process.pid }));
        await handle.sync();
        break;
      } catch (error) {
        if (error.code !== 'EEXIST') {
          if (handle) {
            await handle.close();
            await rm(this.lockPath, { force: true });
          }
          throw new QaDocumentStoreError('No se pudo bloquear el almacenamiento documental.');
        }
        try {
          const [contents, info] = await Promise.all([
            readFile(this.lockPath, 'utf8'),
            stat(this.lockPath)
          ]);
          if (Date.now() - info.mtimeMs > LOCK_STALE_MS) {
            let lock;
            try {
              lock = JSON.parse(contents);
            } catch {
              lock = null;
            }
            if (!lock || !isProcessAlive(lock.pid)) {
              await rm(this.lockPath, { force: true });
            }
          }
        } catch (lockError) {
          if (lockError.code !== 'ENOENT') {
            throw new QaDocumentStoreError('No se pudo comprobar el bloqueo documental.');
          }
        }
        await new Promise(resolveSleep => setTimeout(resolveSleep, 25));
      }
    }
    if (!handle) {
      throw new QaDocumentStoreError('El almacenamiento documental está ocupado.', 503);
    }
    try {
      return await operation();
    } finally {
      await handle.close();
      await rm(this.lockPath, { force: true });
    }
  }

  async listProject(projectId) {
    return this.withLock(async () => {
      const data = await this.load();
      const reports = data.reports
        .filter(item => item.projectId === projectId)
        .sort((left, right) => right.version - left.version);
      const reportIds = new Set(reports.map(item => item.id));
      return {
        evidences: data.evidences.filter(item => item.projectId === projectId),
        reports: reports.map(report => ({
          ...report,
          reviews: data.reviews.filter(item => item.reportId === report.id)
        })),
        reviews: data.reviews.filter(item => reportIds.has(item.reportId))
      };
    });
  }

  async getReport(projectId, reportId) {
    return this.withLock(async () => {
      const data = await this.load();
      const report = data.reports.find(item =>
        item.id === reportId && item.projectId === projectId
      );
      if (!report) return null;
      return {
        ...report,
        reviews: data.reviews.filter(item => item.reportId === reportId)
      };
    });
  }

  async createReport(projectId, { title, createdBy, snapshot }) {
    cleanText(title, 'title', 200);
    cleanText(createdBy, 'createdBy', 120);
    if (!isRecord(snapshot) || Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > MAX_REPORT_BYTES) {
      throw new QaDocumentStoreError('El contenido del informe no es válido o es demasiado grande.', 400);
    }
    return this.withLock(async () => {
      const data = await this.load();
      const version = data.reports
        .filter(report => report.projectId === projectId)
        .reduce((maximum, report) => Math.max(maximum, report.version), 0) + 1;
      const report = {
        id: randomUUID(),
        projectId,
        version,
        title: cleanText(title, 'title', 200),
        createdAt: this.now().toISOString(),
        createdBy: cleanText(createdBy, 'createdBy', 120),
        status: 'draft',
        submittedAt: null,
        snapshot
      };
      data.reports.push(report);
      await this.save(data);
      return { ...report, reviews: [] };
    });
  }

  async submitReport(projectId, reportId) {
    return this.withLock(async () => {
      const data = await this.load();
      const report = data.reports.find(item =>
        item.id === reportId && item.projectId === projectId
      );
      if (!report) return null;
      if (!['draft', 'changes-requested'].includes(report.status)) {
        throw new QaDocumentStoreError('Solo un borrador puede enviarse a revisión.', 409);
      }
      report.status = 'in-review';
      report.submittedAt = this.now().toISOString();
      await this.save(data);
      return {
        ...report,
        reviews: data.reviews.filter(item => item.reportId === reportId)
      };
    });
  }

  async reviewReport(projectId, reportId, input) {
    if (
      !exactKeys(input, ['reviewer', 'decision', 'comments']) ||
      !REVIEW_DECISIONS.has(input.decision)
    ) {
      throw new QaDocumentStoreError('La decisión de revisión no es válida.', 400);
    }
    const reviewer = cleanText(input.reviewer, 'reviewer', 120);
    const comments = cleanText(input.comments, 'comments', 5000, true);
    return this.withLock(async () => {
      const data = await this.load();
      const report = data.reports.find(item =>
        item.id === reportId && item.projectId === projectId
      );
      if (!report) return null;
      if (report.status !== 'in-review') {
        throw new QaDocumentStoreError('El informe debe estar en revisión antes de registrar una decisión.', 409);
      }
      const review = {
        id: randomUUID(),
        projectId,
        reportId,
        reviewer,
        decision: input.decision,
        comments,
        decidedAt: this.now().toISOString()
      };
      report.status = input.decision === 'approve'
        ? 'approved'
        : input.decision === 'reject'
          ? 'rejected'
          : 'changes-requested';
      data.reviews.push(review);
      await this.save(data);
      return {
        report: {
          ...report,
          reviews: data.reviews.filter(item => item.reportId === reportId)
        },
        review
      };
    });
  }

  async addEvidence(projectId, input, bytes, validEntityIds) {
    if (
      !exactKeys(input, ['entityType', 'entityId', 'fileName', 'mediaType', 'uploadedBy']) ||
      !ENTITY_TYPES.has(input.entityType) ||
      !UUID_PATTERN.test(input.entityId)
    ) {
      throw new QaDocumentStoreError('Los datos de la evidencia no son válidos.', 400);
    }
    const fileName = cleanText(input.fileName, 'fileName', 255);
    if (!validStoredFileName(fileName)) {
      throw new QaDocumentStoreError('El nombre del archivo no es válido.', 400);
    }
    const extension = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
    validateEvidenceBytes(extension, input.mediaType, bytes);
    const uploadedBy = cleanText(input.uploadedBy, 'uploadedBy', 120);
    const allowedEntities = new Set(validEntityIds);
    if (!allowedEntities.has(input.entityId)) {
      throw new QaDocumentStoreError('La evidencia debe vincularse a un registro del mismo proyecto.', 400);
    }
    const id = randomUUID();
    const blobName = `${id}.blob`;
    const temporaryPath = join(this.evidenceDirectory, `${id}.tmp`);
    const blobPath = join(this.evidenceDirectory, blobName);
    const metadata = {
      id,
      projectId,
      entityType: input.entityType,
      entityId: input.entityId,
      fileName,
      mediaType: input.mediaType,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      uploadedAt: this.now().toISOString(),
      uploadedBy,
      blobName
    };
    return this.withLock(async () => {
      const data = await this.load();
      if (data.evidences.length >= MAX_EVIDENCE_COUNT ||
          data.evidences.reduce((sum, item) => sum + item.sizeBytes, 0) + bytes.length > QA_EVIDENCE_MAX_TOTAL_BYTES) {
        throw new QaDocumentStoreError('El límite de almacenamiento de evidencias se alcanzó.', 413);
      }
      await mkdir(this.evidenceDirectory, { recursive: true, mode: 0o700 });
      try {
        const handle = await open(temporaryPath, 'wx', 0o600);
        try {
          await handle.writeFile(bytes);
          await handle.sync();
        } finally {
          await handle.close();
        }
        await this.renameFile(temporaryPath, blobPath);
        data.evidences.push(metadata);
        await this.save(data);
        return metadata;
      } catch (error) {
        await rm(temporaryPath, { force: true });
        await rm(blobPath, { force: true });
        if (error instanceof QaDocumentStoreError) throw error;
        throw new QaDocumentStoreError('No se pudo guardar la evidencia local.');
      }
    });
  }

  async getEvidence(projectId, evidenceId) {
    return this.withLock(async () => {
      const data = await this.load();
      const metadata = data.evidences.find(item =>
        item.id === evidenceId && item.projectId === projectId
      );
      if (!metadata) return null;
      let bytes;
      try {
        bytes = await readFile(join(this.evidenceDirectory, metadata.blobName));
      } catch {
        throw new QaDocumentStoreError('El archivo de evidencia no está disponible.');
      }
      if (
        bytes.length !== metadata.sizeBytes ||
        createHash('sha256').update(bytes).digest('hex') !== metadata.sha256
      ) {
        throw new QaDocumentStoreError('La evidencia no coincide con su huella almacenada.');
      }
      return { metadata, bytes };
    });
  }
}
