import { randomUUID } from 'node:crypto';
import {
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export const QA_DOMAIN_SCHEMA_VERSION = 1;
export const QA_DOMAIN_MAX_FILE_BYTES = 16 * 1024 * 1024;
const LOCK_WAIT_MS = 5000;
const LOCK_STALE_MS = 30000;
const COLLECTION_LIMITS = {
  requirements: 2000,
  testCases: 5000,
  manualExecutions: 20000,
  defects: 5000,
  apiRunLinks: 5000,
  apiAutomations: 500
};
const PRIORITIES = new Set(['low', 'medium', 'high', 'critical']);
const REQUIREMENT_STATUSES = new Set(['draft', 'approved', 'retired']);
const CASE_STATUSES = new Set(['draft', 'active', 'retired']);
const EXECUTION_OUTCOMES = new Set(['passed', 'failed', 'blocked']);
const DEFECT_SEVERITIES = new Set(['low', 'medium', 'high', 'critical']);
const DEFECT_STATUSES = new Set([
  'open',
  'in-progress',
  'fixed',
  'retest',
  'closed',
  'rejected'
]);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STORE_KEYS = [
  'schemaVersion',
  'requirements',
  'testCases',
  'manualExecutions',
  'defects',
  'apiRunLinks',
  'apiAutomations'
];
const RECORD_KEYS = {
  requirements: [
    'id',
    'projectId',
    'key',
    'title',
    'description',
    'priority',
    'status',
    'acceptanceCriteria',
    'createdAt',
    'updatedAt'
  ],
  testCases: [
    'id',
    'projectId',
    'key',
    'title',
    'preconditions',
    'steps',
    'expected',
    'priority',
    'kind',
    'requirementIds',
    'status',
    'createdAt',
    'updatedAt'
  ],
  manualExecutions: [
    'id',
    'projectId',
    'testCaseId',
    'outcome',
    'actualResult',
    'notes',
    'executedBy',
    'executedAt',
    'retestOfRunId'
  ],
  defects: [
    'id',
    'projectId',
    'key',
    'title',
    'description',
    'severity',
    'priority',
    'status',
    'requirementIds',
    'testCaseIds',
    'createdAt',
    'updatedAt'
  ],
  apiRunLinks: [
    'id',
    'projectId',
    'historyExecutionId',
    'testCaseIds',
    'linkedAt'
  ],
  apiAutomations: [
    'id',
    'projectId',
    'name',
    'requests',
    'createdAt',
    'updatedAt'
  ]
};
const OPTIONAL_RECORD_KEYS = {
  defects: [
    'reproductionSteps',
    'expectedResult',
    'observedResult'
  ],
  apiRunLinks: ['requestMappings']
};

export class QaDomainStoreError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = 'QaDomainStoreError';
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
    throw new QaDomainStoreError(`El campo ${field} no es válido.`, 400);
  }
  return value.trim();
}

function cleanTextList(value, field, maximumCount, maximumLength) {
  if (!Array.isArray(value) || value.length > maximumCount) {
    throw new QaDomainStoreError(`El campo ${field} no es válido.`, 400);
  }
  return value.map(item => cleanText(item, field, maximumLength));
}

function cleanRequiredTextList(value, field, maximumCount, maximumLength) {
  const items = cleanTextList(value, field, maximumCount, maximumLength);
  if (items.length === 0) {
    throw new QaDomainStoreError(`El campo ${field} debe tener al menos un elemento.`, 400);
  }
  return items;
}

function validateInputRecord(collection, record) {
  try {
    return validateRecord(collection, record);
  } catch (error) {
    if (error instanceof QaDomainStoreError) {
      throw new QaDomainStoreError(error.message, 400);
    }
    throw error;
  }
}

function validateRecord(collection, record) {
  const keys = RECORD_KEYS[collection];
  const optionalKeys = OPTIONAL_RECORD_KEYS[collection] ?? [];
  const recordKeys = isRecord(record) ? Object.keys(record) : [];
  if (
    !isRecord(record) ||
    keys.some(key => !recordKeys.includes(key)) ||
    recordKeys.some(key => !keys.includes(key) && !optionalKeys.includes(key)) ||
    !UUID_PATTERN.test(record.id) ||
    !UUID_PATTERN.test(record.projectId)
  ) {
    throw new QaDomainStoreError('Un registro QA no cumple el esquema.');
  }

  if (collection === 'requirements') {
    cleanText(record.key, 'key', 32);
    cleanText(record.title, 'title', 200);
    cleanText(record.description, 'description', 10000);
    cleanTextList(record.acceptanceCriteria, 'acceptanceCriteria', 100, 1000);
    if (!PRIORITIES.has(record.priority) ||
        !REQUIREMENT_STATUSES.has(record.status)) {
      throw new QaDomainStoreError('Un requisito QA contiene valores inválidos.');
    }
  } else if (collection === 'testCases') {
    cleanText(record.key, 'key', 32);
    cleanText(record.title, 'title', 200);
    cleanText(record.preconditions, 'preconditions', 5000, true);
    cleanTextList(record.steps, 'steps', 100, 2000);
    cleanText(record.expected, 'expected', 5000);
    cleanText(record.kind, 'kind', 40);
    if (
      !PRIORITIES.has(record.priority) ||
      !CASE_STATUSES.has(record.status) ||
      !Array.isArray(record.requirementIds) ||
      record.requirementIds.length > 100 ||
      record.requirementIds.some(id => !UUID_PATTERN.test(id))
    ) {
      throw new QaDomainStoreError('Un caso de prueba contiene valores inválidos.');
    }
  } else if (collection === 'manualExecutions') {
    cleanText(record.testCaseId, 'testCaseId', 36);
    cleanText(record.actualResult, 'actualResult', 5000, true);
    cleanText(record.notes, 'notes', 5000, true);
    cleanText(record.executedBy, 'executedBy', 120);
    if (
      !UUID_PATTERN.test(record.testCaseId) ||
      !EXECUTION_OUTCOMES.has(record.outcome) ||
      !Number.isFinite(Date.parse(record.executedAt)) ||
      !(record.retestOfRunId === null || UUID_PATTERN.test(record.retestOfRunId))
    ) {
      throw new QaDomainStoreError('Una ejecución manual contiene valores inválidos.');
    }
  } else if (collection === 'defects') {
    cleanText(record.key, 'key', 32);
    cleanText(record.title, 'title', 200);
    cleanText(record.description, 'description', 10000);
    cleanText(record.reproductionSteps ?? '', 'reproductionSteps', 5000, true);
    cleanText(record.expectedResult ?? '', 'expectedResult', 5000, true);
    cleanText(record.observedResult ?? '', 'observedResult', 5000, true);
    if (
      !DEFECT_SEVERITIES.has(record.severity) ||
      !PRIORITIES.has(record.priority) ||
      !DEFECT_STATUSES.has(record.status) ||
      !Array.isArray(record.requirementIds) ||
      record.requirementIds.length > 100 ||
      record.requirementIds.some(id => !UUID_PATTERN.test(id)) ||
      !Array.isArray(record.testCaseIds) ||
      record.testCaseIds.length > 100 ||
      record.testCaseIds.some(id => !UUID_PATTERN.test(id))
    ) {
      throw new QaDomainStoreError('Un defecto contiene valores inválidos.');
    }
  } else if (collection === 'apiRunLinks') {
    cleanText(record.historyExecutionId, 'historyExecutionId', 36);
    if (
      !UUID_PATTERN.test(record.historyExecutionId) ||
      !Array.isArray(record.testCaseIds) ||
      record.testCaseIds.length < 1 ||
      record.testCaseIds.length > 100 ||
      record.testCaseIds.some(id => !UUID_PATTERN.test(id)) ||
      !Number.isFinite(Date.parse(record.linkedAt))
    ) {
      throw new QaDomainStoreError('Un vínculo de ejecución API contiene valores inválidos.');
    }
    if (record.requestMappings !== undefined) {
      if (!Array.isArray(record.requestMappings) ||
          record.requestMappings.length < 1 ||
          record.requestMappings.length > 100) {
        throw new QaDomainStoreError('Las asociaciones de solicitudes API no son válidas.');
      }
      const requestIndexes = new Set();
      const mappedCaseIds = new Set();
      for (const mapping of record.requestMappings) {
        if (
          !isRecord(mapping) ||
          Object.keys(mapping).length !== 3 ||
          !Number.isSafeInteger(mapping.requestIndex) ||
          mapping.requestIndex < 0 ||
          mapping.requestIndex > 99 ||
          !/^[a-f0-9]{64}$/.test(mapping.fingerprint) ||
          !Array.isArray(mapping.testCaseIds) ||
          mapping.testCaseIds.length < 1 ||
          mapping.testCaseIds.length > 100 ||
          new Set(mapping.testCaseIds).size !== mapping.testCaseIds.length ||
          mapping.testCaseIds.some(id => !UUID_PATTERN.test(id)) ||
          requestIndexes.has(mapping.requestIndex)
        ) {
          throw new QaDomainStoreError('Una asociación de solicitud API no cumple el esquema.');
        }
        requestIndexes.add(mapping.requestIndex);
        for (const id of mapping.testCaseIds) mappedCaseIds.add(id);
      }
      if (
        mappedCaseIds.size !== record.testCaseIds.length ||
        record.testCaseIds.some(id => !mappedCaseIds.has(id))
      ) {
        throw new QaDomainStoreError('Las asociaciones individuales no coinciden con los casos vinculados.');
      }
    }
  } else {
    cleanText(record.name, 'name', 120);
    if (!Array.isArray(record.requests) ||
        record.requests.length < 1 ||
        record.requests.length > 20) {
      throw new QaDomainStoreError('La configuración Postman debe contener entre 1 y 20 solicitudes.');
    }
    for (const request of record.requests) {
      if (
        !isRecord(request) ||
        Object.keys(request).length !== 3 ||
        typeof request.name !== 'string' ||
        typeof request.url !== 'string' ||
        !Array.isArray(request.testCaseIds) ||
        request.testCaseIds.length < 1 ||
        request.testCaseIds.length > 100 ||
        new Set(request.testCaseIds).size !== request.testCaseIds.length ||
        request.testCaseIds.some(id => !UUID_PATTERN.test(id))
      ) {
        throw new QaDomainStoreError('Una solicitud configurada no cumple el esquema.');
      }
      cleanText(request.name, 'request name', 240);
      cleanText(request.url, 'request url', 2048);
      let url;
      try {
        url = new URL(request.url);
      } catch {
        throw new QaDomainStoreError('Una solicitud configurada tiene una URL inválida.');
      }
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.hostname !== '127.0.0.1' ||
        !url.port ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.href !== request.url
      ) {
        throw new QaDomainStoreError('La configuración solo admite destinos locales explícitos.');
      }
    }
  }

  if (
    (collection !== 'manualExecutions' && collection !== 'apiRunLinks') &&
    (
      typeof record.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(record.createdAt)) ||
      typeof record.updatedAt !== 'string' ||
      !Number.isFinite(Date.parse(record.updatedAt))
    )
  ) {
    throw new QaDomainStoreError('Las fechas del registro QA no son válidas.');
  }
  return record;
}

function emptyData() {
  return {
    schemaVersion: QA_DOMAIN_SCHEMA_VERSION,
    requirements: [],
    testCases: [],
    manualExecutions: [],
    defects: [],
    apiRunLinks: [],
    apiAutomations: []
  };
}

function validateData(data) {
  const legacyKeys = STORE_KEYS.filter(key => key !== 'apiAutomations');
  if (
    isRecord(data) &&
    Object.keys(data).length === legacyKeys.length &&
    Object.keys(data).every(key => legacyKeys.includes(key))
  ) {
    data.apiAutomations = [];
  }
  if (
    !isRecord(data) ||
    Object.keys(data).length !== STORE_KEYS.length ||
    Object.keys(data).some(key => !STORE_KEYS.includes(key)) ||
    data.schemaVersion !== QA_DOMAIN_SCHEMA_VERSION
  ) {
    throw new QaDomainStoreError(
      'El esquema del espacio QA no es compatible; no se modificó.'
    );
  }

  const allIds = new Set();
  for (const [collection, maximum] of Object.entries(COLLECTION_LIMITS)) {
    if (!Array.isArray(data[collection]) || data[collection].length > maximum) {
      throw new QaDomainStoreError('El almacenamiento QA supera sus límites.');
    }
    for (const record of data[collection]) {
      validateRecord(collection, record);
      if (allIds.has(record.id)) {
        throw new QaDomainStoreError('El almacenamiento contiene identificadores duplicados.');
      }
      allIds.add(record.id);
    }
  }

  const requirementIds = new Set(data.requirements.map(item => item.id));
  const caseIds = new Set(data.testCases.map(item => item.id));
  const manualRunIds = new Set(data.manualExecutions.map(item => item.id));
  for (const item of data.testCases) {
    if (item.requirementIds.some(id =>
      !requirementIds.has(id) ||
      data.requirements.find(requirement => requirement.id === id)?.projectId !== item.projectId
    )) {
      throw new QaDomainStoreError('Un caso enlaza un requisito inexistente o de otro proyecto.');
    }
  }
  for (const item of data.manualExecutions) {
    const testCase = data.testCases.find(candidate => candidate.id === item.testCaseId);
    const previous = item.retestOfRunId
      ? data.manualExecutions.find(candidate => candidate.id === item.retestOfRunId)
      : null;
    if (
      !testCase ||
      testCase.projectId !== item.projectId ||
      (item.retestOfRunId &&
        (!previous ||
          previous.testCaseId !== item.testCaseId ||
          previous.projectId !== item.projectId))
    ) {
      throw new QaDomainStoreError('Una ejecución manual enlaza registros incompatibles.');
    }
  }
  for (const item of data.defects) {
    if (
      item.requirementIds.some(id =>
        !requirementIds.has(id) ||
        data.requirements.find(requirement => requirement.id === id)?.projectId !== item.projectId
      ) ||
      item.testCaseIds.some(id =>
        !caseIds.has(id) ||
        data.testCases.find(testCase => testCase.id === id)?.projectId !== item.projectId
      )
    ) {
      throw new QaDomainStoreError('Un defecto enlaza registros inexistentes o de otro proyecto.');
    }
  }
  for (const item of data.apiRunLinks) {
    if (item.testCaseIds.some(id =>
      !caseIds.has(id) ||
      data.testCases.find(testCase => testCase.id === id)?.projectId !== item.projectId
    )) {
      throw new QaDomainStoreError('Una ejecución API enlaza casos inexistentes o de otro proyecto.');
    }
  }
  for (const automation of data.apiAutomations) {
    if (automation.requests.some(request =>
      request.testCaseIds.some(id =>
        !caseIds.has(id) ||
        data.testCases.find(testCase => testCase.id === id)?.projectId !== automation.projectId
      )
    )) {
      throw new QaDomainStoreError('Una configuración API enlaza casos inexistentes o de otro proyecto.');
    }
  }
  return data;
}

function nextKey(items, prefix) {
  const largest = items.reduce((maximum, item) => {
    const match = item.key.match(new RegExp(`^${prefix}-(\\d+)$`));
    return match ? Math.max(maximum, Number(match[1])) : maximum;
  }, 0);
  return `${prefix}-${String(largest + 1).padStart(3, '0')}`;
}

function getDefaultFilePath() {
  const dataDirectory = process.env.TESTPILOT_DATA_DIR ||
    (process.platform === 'win32' && process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'TestPilotAI')
      : join(homedir(), '.testpilot-ai'));
  return join(resolve(dataDirectory), 'qa-workspace.json');
}

function ensureKeys(input, requiredKeys, optionalKeys = []) {
  if (
    !isRecord(input) ||
    requiredKeys.some(key => !Object.hasOwn(input, key)) ||
    Object.keys(input).some(key =>
      !requiredKeys.includes(key) && !optionalKeys.includes(key)
    )
  ) {
    throw new QaDomainStoreError('Los campos enviados no son válidos.', 400);
  }
}

function requireReferences(records, ids, projectId, label) {
  if (!Array.isArray(ids) || ids.length > 100 ||
      new Set(ids).size !== ids.length) {
    throw new QaDomainStoreError(`Los vínculos de ${label} no son válidos.`, 400);
  }
  const available = new Set(
    records
      .filter(record => record.projectId === projectId)
      .map(record => record.id)
  );
  if (ids.some(id => !available.has(id))) {
    throw new QaDomainStoreError(`Hay vínculos de ${label} que no pertenecen a este proyecto.`, 400);
  }
}

export class QaDomainStore {
  constructor({
    filePath = getDefaultFilePath(),
    now = () => new Date(),
    renameFile = rename
  } = {}) {
    if (typeof filePath !== 'string' || filePath.length === 0) {
      throw new QaDomainStoreError('La ruta del almacenamiento QA es obligatoria.');
    }
    this.filePath = resolve(filePath);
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
      throw new QaDomainStoreError('No se pudo acceder al almacenamiento de QA.');
    }
    if (info.size > QA_DOMAIN_MAX_FILE_BYTES) {
      throw new QaDomainStoreError('El almacenamiento QA supera el tamaño permitido.');
    }
    let contents;
    try {
      contents = await readFile(this.filePath, 'utf8');
    } catch {
      throw new QaDomainStoreError('No se pudo leer el almacenamiento QA.');
    }
    let data;
    try {
      data = JSON.parse(contents);
    } catch {
      throw new QaDomainStoreError('El almacenamiento QA está corrupto; no se modificó.');
    }
    return validateData(data);
  }

  async save(data) {
    validateData(data);
    const contents = JSON.stringify(data);
    if (Buffer.byteLength(contents, 'utf8') > QA_DOMAIN_MAX_FILE_BYTES) {
      throw new QaDomainStoreError('El almacenamiento QA alcanzó el tamaño permitido.');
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
      throw new QaDomainStoreError('No se pudo escribir el almacenamiento QA.');
    } finally {
      await rm(temporaryPath, { force: true });
    }
  }

  async withLock(operation) {
    try {
      await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    } catch {
      throw new QaDomainStoreError('No se pudo acceder al directorio de datos QA.');
    }
    const startedAt = Date.now();
    let lockHandle;
    while (Date.now() - startedAt < LOCK_WAIT_MS) {
      try {
        lockHandle = await open(this.lockPath, 'wx', 0o600);
        await lockHandle.writeFile(JSON.stringify({ pid: process.pid }));
        await lockHandle.sync();
        break;
      } catch (error) {
        if (error.code !== 'EEXIST') {
          if (lockHandle) {
            await lockHandle.close();
            await rm(this.lockPath, { force: true });
          }
          throw new QaDomainStoreError('No se pudo bloquear el almacenamiento QA.');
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
            if (!lock || !Number.isSafeInteger(lock.pid) || !isProcessAlive(lock.pid)) {
              await rm(this.lockPath, { force: true });
            }
          }
        } catch (lockError) {
          if (lockError.code !== 'ENOENT') {
            throw new QaDomainStoreError('No se pudo comprobar el bloqueo QA.');
          }
        }
        await new Promise(resolveSleep => setTimeout(resolveSleep, 25));
      }
    }
    if (!lockHandle) {
      throw new QaDomainStoreError('El almacenamiento QA está ocupado.', 503);
    }
    try {
      return await operation();
    } finally {
      await lockHandle.close();
      await rm(this.lockPath, { force: true });
    }
  }

  async readProject(projectId) {
    if (!UUID_PATTERN.test(projectId)) {
      throw new QaDomainStoreError('El identificador del proyecto no es válido.', 400);
    }
    return this.withLock(async () => {
      const data = await this.load();
      return Object.fromEntries(
        Object.keys(COLLECTION_LIMITS).map(collection => [
          collection,
          data[collection]
            .filter(record => record.projectId === projectId)
            .sort((left, right) =>
              (right.updatedAt || right.executedAt || right.linkedAt || '')
                .localeCompare(left.updatedAt || left.executedAt || left.linkedAt || '')
            )
        ])
      );
    });
  }

  async createRequirement(projectId, input) {
    ensureKeys(input, ['title', 'description', 'priority', 'acceptanceCriteria']);
    const timestamp = this.now().toISOString();
    return this.mutate(data => {
      const items = data.requirements.filter(item => item.projectId === projectId);
      const record = validateInputRecord('requirements', {
        id: randomUUID(),
        projectId,
        key: nextKey(items, 'REQ'),
        title: cleanText(input.title, 'title', 200),
        description: cleanText(input.description, 'description', 10000),
        priority: input.priority,
        status: 'draft',
        acceptanceCriteria: cleanRequiredTextList(input.acceptanceCriteria, 'acceptanceCriteria', 100, 1000),
        createdAt: timestamp,
        updatedAt: timestamp
      });
      data.requirements.push(record);
      return record;
    });
  }

  async updateRequirement(projectId, id, input) {
    const allowed = ['title', 'description', 'priority', 'status', 'acceptanceCriteria'];
    ensureKeys(input, [], allowed);
    if (Object.keys(input).length === 0) {
      throw new QaDomainStoreError('Incluye al menos un campo para actualizar.', 400);
    }
    return this.mutate(data => {
      const item = data.requirements.find(record =>
        record.id === id && record.projectId === projectId
      );
      if (!item) return null;
      const updated = validateInputRecord('requirements', {
        ...item,
        ...input,
        ...(Object.hasOwn(input, 'title') ? { title: cleanText(input.title, 'title', 200) } : {}),
        ...(Object.hasOwn(input, 'description') ? { description: cleanText(input.description, 'description', 10000) } : {}),
        ...(Object.hasOwn(input, 'acceptanceCriteria') ? {
          acceptanceCriteria: cleanRequiredTextList(input.acceptanceCriteria, 'acceptanceCriteria', 100, 1000)
        } : {}),
        updatedAt: this.now().toISOString()
      });
      data.requirements[data.requirements.indexOf(item)] = updated;
      return updated;
    });
  }

  async createTestCase(projectId, input) {
    ensureKeys(input, [
      'title',
      'preconditions',
      'steps',
      'expected',
      'priority',
      'kind',
      'requirementIds'
    ]);
    return this.mutate(data => {
      requireReferences(data.requirements, input.requirementIds, projectId, 'requisitos');
      const timestamp = this.now().toISOString();
      const items = data.testCases.filter(item => item.projectId === projectId);
      const record = validateInputRecord('testCases', {
        id: randomUUID(),
        projectId,
        key: nextKey(items, 'TC'),
        title: cleanText(input.title, 'title', 200),
        preconditions: cleanText(input.preconditions, 'preconditions', 5000, true),
        steps: cleanRequiredTextList(input.steps, 'steps', 100, 2000),
        expected: cleanText(input.expected, 'expected', 5000),
        priority: input.priority,
        kind: cleanText(input.kind, 'kind', 40),
        requirementIds: input.requirementIds,
        status: 'active',
        createdAt: timestamp,
        updatedAt: timestamp
      });
      data.testCases.push(record);
      return record;
    });
  }

  async updateTestCase(projectId, id, input) {
    const allowed = [
      'title',
      'preconditions',
      'steps',
      'expected',
      'priority',
      'kind',
      'requirementIds',
      'status'
    ];
    ensureKeys(input, [], allowed);
    if (Object.keys(input).length === 0) {
      throw new QaDomainStoreError('Incluye al menos un campo para actualizar.', 400);
    }
    return this.mutate(data => {
      const item = data.testCases.find(record =>
        record.id === id && record.projectId === projectId
      );
      if (!item) return null;
      const requirementIds = input.requirementIds ?? item.requirementIds;
      requireReferences(data.requirements, requirementIds, projectId, 'requisitos');
      const updated = validateInputRecord('testCases', {
        ...item,
        ...input,
        ...(Object.hasOwn(input, 'title') ? { title: cleanText(input.title, 'title', 200) } : {}),
        ...(Object.hasOwn(input, 'preconditions') ? {
          preconditions: cleanText(input.preconditions, 'preconditions', 5000, true)
        } : {}),
        ...(Object.hasOwn(input, 'steps') ? { steps: cleanRequiredTextList(input.steps, 'steps', 100, 2000) } : {}),
        ...(Object.hasOwn(input, 'expected') ? { expected: cleanText(input.expected, 'expected', 5000) } : {}),
        ...(Object.hasOwn(input, 'kind') ? { kind: cleanText(input.kind, 'kind', 40) } : {}),
        updatedAt: this.now().toISOString()
      });
      data.testCases[data.testCases.indexOf(item)] = updated;
      return updated;
    });
  }

  async createManualExecution(projectId, testCaseId, input) {
    ensureKeys(input, ['outcome', 'actualResult', 'notes', 'executedBy', 'retestOfRunId']);
    return this.mutate(data => {
      const testCase = data.testCases.find(item =>
        item.id === testCaseId && item.projectId === projectId
      );
      if (!testCase) return null;
      if (input.retestOfRunId !== null) {
        const previous = data.manualExecutions.find(item =>
          item.id === input.retestOfRunId &&
          item.testCaseId === testCaseId &&
          item.projectId === projectId
        );
        if (!previous) {
          throw new QaDomainStoreError('El retesting debe referenciar una ejecución del mismo caso.', 400);
        }
      }
      const record = validateInputRecord('manualExecutions', {
        id: randomUUID(),
        projectId,
        testCaseId,
        outcome: input.outcome,
        actualResult: cleanText(input.actualResult, 'actualResult', 5000, true),
        notes: cleanText(input.notes, 'notes', 5000, true),
        executedBy: cleanText(input.executedBy, 'executedBy', 120),
        executedAt: this.now().toISOString(),
        retestOfRunId: input.retestOfRunId
      });
      data.manualExecutions.push(record);
      return record;
    });
  }

  async createDefect(projectId, input) {
    ensureKeys(input, [
      'title',
      'description',
      'severity',
      'priority',
      'requirementIds',
      'testCaseIds'
    ], ['reproductionSteps', 'expectedResult', 'observedResult']);
    return this.mutate(data => {
      requireReferences(data.requirements, input.requirementIds, projectId, 'requisitos');
      requireReferences(data.testCases, input.testCaseIds, projectId, 'casos');
      const timestamp = this.now().toISOString();
      const items = data.defects.filter(item => item.projectId === projectId);
      const record = validateInputRecord('defects', {
        id: randomUUID(),
        projectId,
        key: nextKey(items, 'BUG'),
        title: cleanText(input.title, 'title', 200),
        description: cleanText(input.description, 'description', 10000),
        reproductionSteps: cleanText(input.reproductionSteps ?? '', 'reproductionSteps', 5000, true),
        expectedResult: cleanText(input.expectedResult ?? '', 'expectedResult', 5000, true),
        observedResult: cleanText(input.observedResult ?? '', 'observedResult', 5000, true),
        severity: input.severity,
        priority: input.priority,
        status: 'open',
        requirementIds: input.requirementIds,
        testCaseIds: input.testCaseIds,
        createdAt: timestamp,
        updatedAt: timestamp
      });
      data.defects.push(record);
      return record;
    });
  }

  async updateDefect(projectId, id, input) {
    const allowed = [
      'title',
      'description',
      'severity',
      'priority',
      'status',
      'requirementIds',
      'testCaseIds',
      'reproductionSteps',
      'expectedResult',
      'observedResult'
    ];
    ensureKeys(input, [], allowed);
    if (Object.keys(input).length === 0) {
      throw new QaDomainStoreError('Incluye al menos un campo para actualizar.', 400);
    }
    return this.mutate(data => {
      const item = data.defects.find(record =>
        record.id === id && record.projectId === projectId
      );
      if (!item) return null;
      const requirementIds = input.requirementIds ?? item.requirementIds;
      const testCaseIds = input.testCaseIds ?? item.testCaseIds;
      requireReferences(data.requirements, requirementIds, projectId, 'requisitos');
      requireReferences(data.testCases, testCaseIds, projectId, 'casos');
      const updated = validateInputRecord('defects', {
        ...item,
        ...input,
        ...(Object.hasOwn(input, 'title') ? { title: cleanText(input.title, 'title', 200) } : {}),
        ...(Object.hasOwn(input, 'description') ? {
          description: cleanText(input.description, 'description', 10000)
        } : {}),
        ...(Object.hasOwn(input, 'reproductionSteps') ? {
          reproductionSteps: cleanText(input.reproductionSteps, 'reproductionSteps', 5000, true)
        } : {}),
        ...(Object.hasOwn(input, 'expectedResult') ? {
          expectedResult: cleanText(input.expectedResult, 'expectedResult', 5000, true)
        } : {}),
        ...(Object.hasOwn(input, 'observedResult') ? {
          observedResult: cleanText(input.observedResult, 'observedResult', 5000, true)
        } : {}),
        updatedAt: this.now().toISOString()
      });
      data.defects[data.defects.indexOf(item)] = updated;
      return updated;
    });
  }

  async createApiRunLink(projectId, input) {
    ensureKeys(input, ['historyExecutionId', 'testCaseIds'], ['requestMappings']);
    return this.mutate(data => {
      requireReferences(data.testCases, input.testCaseIds, projectId, 'casos');
      if (data.apiRunLinks.some(item =>
        item.projectId === projectId &&
        item.historyExecutionId === input.historyExecutionId
      )) {
        throw new QaDomainStoreError('La ejecución ya está vinculada a este proyecto.', 409);
      }
      const record = validateInputRecord('apiRunLinks', {
        id: randomUUID(),
        projectId,
        historyExecutionId: cleanText(input.historyExecutionId, 'historyExecutionId', 36),
        testCaseIds: input.testCaseIds,
        ...(input.requestMappings ? { requestMappings: input.requestMappings } : {}),
        linkedAt: this.now().toISOString()
      });
      data.apiRunLinks.push(record);
      return record;
    });
  }

  async listApiAutomations(projectId) {
    if (!UUID_PATTERN.test(projectId)) {
      throw new QaDomainStoreError('El proyecto no es válido.', 400);
    }
    return this.withLock(async () => {
      const data = await this.load();
      return data.apiAutomations
        .filter(item => item.projectId === projectId)
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
        .map(item => structuredClone(item));
    });
  }

  async getApiAutomation(projectId, automationId) {
    if (!UUID_PATTERN.test(projectId) || !UUID_PATTERN.test(automationId)) {
      throw new QaDomainStoreError('La configuración Postman no es válida.', 400);
    }
    return this.withLock(async () => {
      const data = await this.load();
      const automation = data.apiAutomations.find(item =>
        item.projectId === projectId && item.id === automationId
      );
      return automation ? structuredClone(automation) : null;
    });
  }

  async createApiAutomation(projectId, input) {
    ensureKeys(input, ['name', 'requests']);
    if (!Array.isArray(input.requests) ||
        input.requests.length < 1 ||
        input.requests.length > 20) {
      throw new QaDomainStoreError('La configuración debe incluir entre 1 y 20 solicitudes.', 400);
    }
    return this.mutate(data => {
      const requests = input.requests.map(request => {
        ensureKeys(request, ['name', 'url', 'testCaseIds']);
        requireReferences(data.testCases, request.testCaseIds, projectId, 'casos');
        return {
          name: cleanText(request.name, 'request name', 240),
          url: cleanText(request.url, 'request url', 2048),
          testCaseIds: [...request.testCaseIds]
        };
      });
      const record = validateInputRecord('apiAutomations', {
        id: randomUUID(),
        projectId,
        name: cleanText(input.name, 'name', 120),
        requests,
        createdAt: this.now().toISOString(),
        updatedAt: this.now().toISOString()
      });
      data.apiAutomations.push(record);
      return structuredClone(record);
    });
  }

  async mutate(operation) {
    return this.withLock(async () => {
      const data = await this.load();
      const result = operation(data);
      if (result && typeof result.then === 'function') {
        throw new QaDomainStoreError('La operación QA no es válida.');
      }
      if (result === null) return null;
      await this.save(data);
      return result;
    });
  }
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
