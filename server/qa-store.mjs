import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export const QA_SCHEMA_VERSION = 1;
export const MAX_QA_PROJECTS = 100;
export const QA_PROJECT_MAX_FILE_BYTES = 8 * 1024 * 1024;
const LOCK_WAIT_MS = 5000;
const LOCK_STALE_MS = 30000;
const EDITABLE_FIELDS = [
  'name',
  'organization',
  'description',
  'qaLead',
  'environment',
  'softwareVersion',
  'cycle'
];
const FIELD_LIMITS = {
  name: 120,
  organization: 120,
  description: 2000,
  qaLead: 120,
  environment: 100,
  softwareVersion: 80,
  cycle: 80
};
const STATES = new Set(['active', 'archived']);
const PROJECT_KEYS = [
  'id',
  ...EDITABLE_FIELDS,
  'createdAt',
  'updatedAt',
  'state',
  'archivedAt'
];

export class QaStoreError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = 'QaStoreError';
    this.status = status;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanText(value, field) {
  const maxLength = FIELD_LIMITS[field];
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    value.length > maxLength ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  ) {
    throw new QaStoreError(`El campo ${field} no es válido.`, 400);
  }
  return value.trim();
}

function validateProject(project) {
  if (
    !isRecord(project) ||
    Object.keys(project).length !== PROJECT_KEYS.length ||
    Object.keys(project).some(key => !PROJECT_KEYS.includes(key)) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(project.id) ||
    !STATES.has(project.state) ||
    typeof project.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(project.createdAt)) ||
    typeof project.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(project.updatedAt)) ||
    !(
      project.archivedAt === null ||
      (
        typeof project.archivedAt === 'string' &&
        Number.isFinite(Date.parse(project.archivedAt))
      )
    )
  ) {
    throw new QaStoreError('Un proyecto almacenado no cumple el esquema.');
  }
  for (const field of EDITABLE_FIELDS) cleanText(project[field], field);
  if ((project.state === 'active') !== (project.archivedAt === null)) {
    throw new QaStoreError('El estado archivado del proyecto no es coherente.');
  }
  return project;
}

function getDefaultFilePath() {
  const dataDirectory = process.env.TESTPILOT_DATA_DIR ||
    (process.platform === 'win32' && process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'TestPilotAI')
      : join(homedir(), '.testpilot-ai'));
  return join(resolve(dataDirectory), 'qa-projects.json');
}

function sleep(milliseconds) {
  return new Promise(resolveSleep => setTimeout(resolveSleep, milliseconds));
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

export class QaWorkspaceStore {
  constructor({
    filePath = getDefaultFilePath(),
    now = () => new Date(),
    renameFile = rename
  } = {}) {
    this.filePath = resolve(filePath);
    this.lockPath = `${this.filePath}.lock`;
    this.now = now;
    this.renameFile = renameFile;
  }

  async acquireLock() {
    const startedAt = Date.now();
    while (Date.now() - startedAt < LOCK_WAIT_MS) {
      try {
        const handle = await open(this.lockPath, 'wx', 0o600);
        try {
          await handle.writeFile(JSON.stringify({ pid: process.pid }));
          await handle.sync();
          return handle;
        } catch {
          await handle.close();
          await rm(this.lockPath, { force: true });
          throw new QaStoreError('No se pudo inicializar el bloqueo QA.');
        }
      } catch (error) {
        if (error instanceof QaStoreError) throw error;
        if (error.code !== 'EEXIST') {
          throw new QaStoreError('No se pudo bloquear el almacenamiento QA.');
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
            throw new QaStoreError('No se pudo comprobar el bloqueo QA.');
          }
        }
        await sleep(25);
      }
    }
    throw new QaStoreError('El almacenamiento QA está ocupado.', 503);
  }

  async withLock(operation) {
    try {
      await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    } catch {
      throw new QaStoreError('No se pudo acceder al directorio de datos QA.');
    }
    const handle = await this.acquireLock();
    try {
      return await operation();
    } finally {
      await handle.close();
      await rm(this.lockPath, { force: true });
    }
  }

  async loadProjects() {
    let info;
    try {
      info = await stat(this.filePath);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw new QaStoreError('No se pudo acceder al almacenamiento QA.');
    }
    if (info.size > QA_PROJECT_MAX_FILE_BYTES) {
      throw new QaStoreError('El almacenamiento QA supera el límite permitido.');
    }
    let contents;
    try {
      contents = await readFile(this.filePath, 'utf8');
    } catch {
      throw new QaStoreError('No se pudo leer el almacenamiento QA.');
    }
    let data;
    try {
      data = JSON.parse(contents);
    } catch {
      throw new QaStoreError('El almacenamiento QA está corrupto; no se modificó.');
    }
    if (
      !isRecord(data) ||
      Object.keys(data).length !== 2 ||
      data.schemaVersion !== QA_SCHEMA_VERSION ||
      !Array.isArray(data.projects) ||
      data.projects.length > MAX_QA_PROJECTS
    ) {
      throw new QaStoreError('El esquema QA no es compatible; no se modificó.');
    }
    const ids = new Set();
    for (const project of data.projects) {
      validateProject(project);
      if (ids.has(project.id)) {
        throw new QaStoreError('El almacenamiento contiene proyectos duplicados.');
      }
      ids.add(project.id);
    }
    return data.projects;
  }

  async writeProjects(projects) {
    const contents = JSON.stringify({
      schemaVersion: QA_SCHEMA_VERSION,
      projects
    });
    if (Buffer.byteLength(contents, 'utf8') > QA_PROJECT_MAX_FILE_BYTES) {
      throw new QaStoreError('El almacenamiento QA alcanzó el límite permitido.');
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
      throw new QaStoreError('No se pudo escribir el almacenamiento QA.');
    } finally {
      await rm(temporaryPath, { force: true });
    }
  }

  async listProjects() {
    return this.withLock(async () =>
      (await this.loadProjects())
        .slice()
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    );
  }

  async getProject(id) {
    return this.withLock(async () =>
      (await this.loadProjects()).find(project => project.id === id) || null
    );
  }

  async createProject(input) {
    if (
      !isRecord(input) ||
      Object.keys(input).length !== EDITABLE_FIELDS.length ||
      Object.keys(input).some(key => !EDITABLE_FIELDS.includes(key))
    ) {
      throw new QaStoreError('Los campos del proyecto no son válidos.', 400);
    }
    const projectFields = Object.fromEntries(
      EDITABLE_FIELDS.map(field => [field, cleanText(input[field], field)])
    );
    return this.withLock(async () => {
      const projects = await this.loadProjects();
      if (projects.length >= MAX_QA_PROJECTS) {
        throw new QaStoreError('Alcanzaste el límite de proyectos locales.', 409);
      }
      const timestamp = this.now().toISOString();
      const project = validateProject({
        id: randomUUID(),
        ...projectFields,
        createdAt: timestamp,
        updatedAt: timestamp,
        state: 'active',
        archivedAt: null
      });
      await this.writeProjects([...projects, project]);
      return project;
    });
  }

  async updateProject(id, input) {
    if (
      !isRecord(input) ||
      Object.keys(input).length === 0 ||
      Object.keys(input).some(key => !EDITABLE_FIELDS.includes(key))
    ) {
      throw new QaStoreError('Los campos de actualización no son válidos.', 400);
    }
    const updates = Object.fromEntries(
      Object.entries(input).map(([field, value]) => [
        field,
        cleanText(value, field)
      ])
    );
    return this.withLock(async () => {
      const projects = await this.loadProjects();
      const index = projects.findIndex(project => project.id === id);
      if (index < 0) return null;
      if (projects[index].state === 'archived') {
        throw new QaStoreError('No se puede editar un proyecto archivado.', 409);
      }
      const updated = validateProject({
        ...projects[index],
        ...updates,
        updatedAt: this.now().toISOString()
      });
      projects[index] = updated;
      await this.writeProjects(projects);
      return updated;
    });
  }

  async archiveProject(id) {
    return this.withLock(async () => {
      const projects = await this.loadProjects();
      const index = projects.findIndex(project => project.id === id);
      if (index < 0) return null;
      if (projects[index].state === 'archived') return projects[index];
      const timestamp = this.now().toISOString();
      const archived = validateProject({
        ...projects[index],
        state: 'archived',
        archivedAt: timestamp,
        updatedAt: timestamp
      });
      projects[index] = archived;
      await this.writeProjects(projects);
      return archived;
    });
  }
}
