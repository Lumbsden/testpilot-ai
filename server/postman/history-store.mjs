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
import { sanitizeReportText } from './sanitize.mjs';

export const HISTORY_SCHEMA_VERSION = 1;
export const MAX_HISTORY_RECORDS = 500;
export const MAX_HISTORY_FILE_BYTES = 33554432;
const MAX_RECORD_BYTES = 65536;
const LOCK_WAIT_MS = 5000;
const LOCK_STALE_MS = 30000;
const STATUSES = new Set([
  'passed',
  'failed',
  'error',
  'incomplete',
  'inconclusive'
]);
const REQUEST_STATUSES = new Set([
  'passed',
  'assertion-failed',
  'transport-error',
  'error'
]);
const ASSERTION_STATUSES = new Set([
  'passed',
  'failed',
  'skipped'
]);
const RECORD_KEYS = [
  'id',
  'schemaVersion',
  'collectionName',
  'executedAt',
  'status',
  'requests',
  'requestErrors',
  'assertions',
  'passed',
  'failed',
  'scriptErrors',
  'iterationErrors',
  'durationMs',
  'averageResponseMs',
  'successRate',
  'requestResults',
  'exitCode',
  'engine'
];
const REQUEST_KEYS = [
  'name',
  'method',
  'fingerprint',
  'status',
  'statusCode',
  'durationMs',
  'assertions',
  'errors'
];

export class HistoryStoreError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = 'HistoryStoreError';
    this.status = status;
  }
}

function isNonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function isOptionalDuration(value) {
  return value === null ||
    (Number.isFinite(value) && value >= 0);
}

function validText(value, maxLength) {
  return typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= maxLength &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

export function validateHistoryRecord(record) {
  if (
    !record ||
    typeof record !== 'object' ||
    Array.isArray(record) ||
    Object.keys(record).length !== RECORD_KEYS.length ||
    Object.keys(record).some(key => !RECORD_KEYS.includes(key)) ||
    record.schemaVersion !== HISTORY_SCHEMA_VERSION ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(record.id) ||
    !validText(record.collectionName, 120) ||
    typeof record.executedAt !== 'string' ||
    !Number.isFinite(Date.parse(record.executedAt)) ||
    !STATUSES.has(record.status) ||
    !isNonNegativeInteger(record.requests) ||
    !isNonNegativeInteger(record.requestErrors) ||
    !isNonNegativeInteger(record.assertions) ||
    !isNonNegativeInteger(record.passed) ||
    !isNonNegativeInteger(record.failed) ||
    !isNonNegativeInteger(record.scriptErrors) ||
    !isNonNegativeInteger(record.iterationErrors) ||
    !Number.isFinite(record.durationMs) ||
    record.durationMs < 0 ||
    !isOptionalDuration(record.averageResponseMs) ||
    !(
      record.successRate === null ||
      (
        Number.isFinite(record.successRate) &&
        record.successRate >= 0 &&
        record.successRate <= 100
      )
    ) ||
    record.passed + record.failed !== record.assertions ||
    record.requestErrors > record.requests ||
    !Array.isArray(record.requestResults) ||
    record.requestResults.length > record.requests ||
    record.requestResults.length > 100 ||
    !isNonNegativeInteger(record.exitCode) ||
    record.engine !== 'postman-cli'
  ) {
    throw new HistoryStoreError(
      'El registro de historial no cumple el esquema.'
    );
  }

  for (const result of record.requestResults) {
    if (
      !result ||
      typeof result !== 'object' ||
      Array.isArray(result) ||
      Object.keys(result).length !== REQUEST_KEYS.length ||
      Object.keys(result).some(key => !REQUEST_KEYS.includes(key)) ||
      !validText(result.name, 240) ||
      result.method !== 'GET' ||
      !/^[a-f0-9]{64}$/.test(result.fingerprint) ||
      !REQUEST_STATUSES.has(result.status) ||
      !(
        result.statusCode === null ||
        (
          isNonNegativeInteger(result.statusCode) &&
          result.statusCode >= 100 &&
          result.statusCode <= 599
        )
      ) ||
      !isOptionalDuration(result.durationMs) ||
      !Array.isArray(result.assertions) ||
      result.assertions.length > 100 ||
      !Array.isArray(result.errors) ||
      result.errors.length > 20
    ) {
      throw new HistoryStoreError(
        'Un resultado individual del historial no cumple el esquema.'
      );
    }

    for (const assertion of result.assertions) {
      if (
        !assertion ||
        Object.keys(assertion).length !== 2 ||
        !validText(assertion.name, 240) ||
        !ASSERTION_STATUSES.has(assertion.status)
      ) {
        throw new HistoryStoreError(
          'Una assertion del historial no cumple el esquema.'
        );
      }
    }

    for (const error of result.errors) {
      if (
        !error ||
        Object.keys(error).length !== 1 ||
        !(
          error.code === null ||
          (
            typeof error.code === 'string' &&
            /^[A-Z0-9_]{1,48}$/.test(error.code)
          )
        )
      ) {
        throw new HistoryStoreError(
          'Un error del historial no cumple el esquema.'
        );
      }
    }
  }

  const serializedSize = Buffer.byteLength(
    JSON.stringify(record),
    'utf8'
  );
  if (serializedSize > MAX_RECORD_BYTES) {
    throw new HistoryStoreError(
      'El registro supera el límite de almacenamiento.'
    );
  }

  return record;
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

function sanitizeStoredRecord(record) {
  return {
    ...record,
    collectionName: sanitizeReportText(record.collectionName, 120),
    requestResults: record.requestResults.map(request => ({
      ...request,
      name: sanitizeReportText(request.name),
      assertions: request.assertions.map(assertion => ({
        ...assertion,
        name: sanitizeReportText(assertion.name)
      }))
    }))
  };
}

function wait(milliseconds) {
  return new Promise(resolveWait =>
    setTimeout(resolveWait, milliseconds)
  );
}

export function getDefaultHistoryPath() {
  const directory = process.env.TESTPILOT_DATA_DIR
    ? resolve(process.env.TESTPILOT_DATA_DIR)
    : process.platform === 'win32' && process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'TestPilotAI')
      : join(homedir(), '.testpilot-ai');
  return join(directory, 'postman-history.json');
}

function getLegacyHistoryPath() {
  if (
    process.env.TESTPILOT_DATA_DIR ||
    process.platform !== 'win32' ||
    !process.env.LOCALAPPDATA
  ) {
    return null;
  }
  return join(homedir(), '.testpilot-ai', 'postman-history.json');
}

export class PostmanHistoryStore {
  constructor(options = {}) {
    const filePath = options.filePath || getDefaultHistoryPath();
    const maxRecords = options.maxRecords ?? MAX_HISTORY_RECORDS;
    const renameFile = options.renameFile || rename;
    const now = options.now || (() => new Date());
    if (!Number.isSafeInteger(maxRecords) || maxRecords < 1) {
      throw new Error('maxRecords debe ser un entero positivo.');
    }
    this.filePath = resolve(filePath);
    this.lockPath = `${this.filePath}.lock`;
    this.maxRecords = maxRecords;
    this.renameFile = renameFile;
    this.now = now;
    const usesDefaultPath =
      this.filePath === resolve(getDefaultHistoryPath());
    const legacyPath = options.legacyFilePath === undefined
      ? usesDefaultPath
        ? getLegacyHistoryPath()
        : null
      : options.legacyFilePath;
    this.legacyFilePath = legacyPath &&
      resolve(legacyPath) !== this.filePath
      ? resolve(legacyPath)
      : null;
  }

  async acquireLock() {
    const startedAt = Date.now();

    while (Date.now() - startedAt < LOCK_WAIT_MS) {
      try {
        const handle = await open(this.lockPath, 'wx', 0o600);
        try {
          await handle.writeFile(JSON.stringify({
            pid: process.pid,
            createdAt: Date.now()
          }));
          await handle.sync();
          return handle;
        } catch (error) {
          await handle.close();
          await rm(this.lockPath, { force: true });
          throw error;
        }
      } catch (error) {
        if (error.code !== 'EEXIST') {
          throw new HistoryStoreError(
            'No se pudo adquirir el bloqueo del historial.'
          );
        }

        await this.removeStaleLock();
        await wait(25);
      }
    }

    throw new HistoryStoreError(
      'El historial está ocupado por otra operación.'
    );
  }

  async removeStaleLock() {
    try {
      const [contents, info] = await Promise.all([
        readFile(this.lockPath, 'utf8'),
        stat(this.lockPath)
      ]);
      if (Date.now() - info.mtimeMs < LOCK_STALE_MS) return;

      let lock;
      try {
        lock = JSON.parse(contents);
      } catch {
        lock = null;
      }

      if (!lock || !isProcessAlive(lock.pid)) {
        await rm(this.lockPath, { force: true });
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw new HistoryStoreError(
          'No se pudo comprobar el bloqueo del historial.'
        );
      }
    }
  }

  async withLock(operation) {
    try {
      await mkdir(dirname(this.filePath), {
        recursive: true,
        mode: 0o700
      });
    } catch {
      throw new HistoryStoreError(
        'No se pudo acceder al directorio del historial.'
      );
    }

    const handle = await this.acquireLock();
    try {
      return await operation();
    } finally {
      await handle.close();
      await rm(this.lockPath, { force: true });
    }
  }

  async loadRecords() {
    let info;
    try {
      info = await stat(this.filePath);
    } catch (error) {
      if (error.code === 'ENOENT') {
        return this.loadLegacyRecords();
      }
      throw new HistoryStoreError(
        'No se pudo leer el archivo de historial.'
      );
    }

    if (info.size > MAX_HISTORY_FILE_BYTES) {
      throw new HistoryStoreError(
        'El archivo de historial supera el límite permitido.'
      );
    }

    let contents;
    try {
      contents = await readFile(this.filePath, 'utf8');
    } catch {
      throw new HistoryStoreError(
        'No se pudo leer el archivo de historial.'
      );
    }

    return this.parseRecords(contents);
  }

  async loadLegacyRecords() {
    if (!this.legacyFilePath) return [];
    let info;
    try {
      info = await stat(this.legacyFilePath);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw new HistoryStoreError('No se pudo leer el historial anterior.');
    }
    if (info.size > MAX_HISTORY_FILE_BYTES) {
      throw new HistoryStoreError(
        'El historial anterior supera el límite permitido.'
      );
    }
    let contents;
    try {
      contents = await readFile(this.legacyFilePath, 'utf8');
    } catch {
      throw new HistoryStoreError('No se pudo leer el historial anterior.');
    }
    const records = this.parseRecords(contents);
    await this.writeRecords(records);
    return records;
  }

  parseRecords(contents) {
    let data;
    try {
      data = JSON.parse(contents);
    } catch {
      throw new HistoryStoreError(
        'El archivo de historial está corrupto; no se modificó.'
      );
    }
    if (
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      data.schemaVersion !== HISTORY_SCHEMA_VERSION ||
      !Array.isArray(data.records) ||
      data.records.length > this.maxRecords
    ) {
      throw new HistoryStoreError(
        'El esquema del historial no es compatible; no se modificó.'
      );
    }

    const seenIds = new Set();
    const records = [];
    for (const record of data.records) {
      validateHistoryRecord(record);
      if (seenIds.has(record.id)) {
        throw new HistoryStoreError(
          'El historial contiene identificadores duplicados.'
        );
      }
      seenIds.add(record.id);
      records.push(sanitizeStoredRecord(record));
    }

    return records;
  }

  async writeRecords(records) {
    const contents = JSON.stringify({
      schemaVersion: HISTORY_SCHEMA_VERSION,
      records
    });

    if (
      Buffer.byteLength(contents, 'utf8') >
      MAX_HISTORY_FILE_BYTES
    ) {
      throw new HistoryStoreError(
        'El historial alcanzó el límite de almacenamiento.'
      );
    }

    const temporaryPath =
      `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;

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
      throw new HistoryStoreError(
        'No se pudo escribir el historial; la ejecución se conserva.'
      );
    } finally {
      try {
        await rm(temporaryPath, { force: true });
      } catch {
        throw new HistoryStoreError(
          'No se pudo limpiar el archivo temporal del historial.'
        );
      }
    }
  }

  async saveExecution(collectionName, result) {
    const now = this.now();
    const record = validateHistoryRecord({
      id: randomUUID(),
      schemaVersion: HISTORY_SCHEMA_VERSION,
      collectionName: sanitizeReportText(collectionName, 120),
      executedAt: now.toISOString(),
      status: result?.status,
      requests: result?.requests,
      requestErrors: result?.requestErrors,
      assertions: result?.assertions,
      passed: result?.passed,
      failed: result?.failed,
      scriptErrors: result?.scriptErrors,
      iterationErrors: result?.iterationErrors,
      durationMs: result?.durationMs,
      averageResponseMs: result?.averageResponseMs,
      successRate: result?.successRate,
      requestResults: result?.requestResults?.map(request => ({
        ...request,
        name: sanitizeReportText(request.name),
        assertions: request.assertions.map(assertion => ({
          ...assertion,
          name: sanitizeReportText(assertion.name)
        }))
      })),
      exitCode: result?.exitCode,
      engine: result?.engine
    });

    return this.withLock(async () => {
      const records = await this.loadRecords();
      if (records.length >= this.maxRecords) {
        throw new HistoryStoreError(
          'El historial está lleno; elimina registros manualmente para guardar más.'
        );
      }
      records.push(record);
      await this.writeRecords(records);
      return record;
    });
  }

  async listExecutions({
    limit = 25,
    offset = 0,
    status,
    collection,
    from,
    to
  } = {}) {
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 50 ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > this.maxRecords
    ) {
      throw new HistoryStoreError(
        'Los límites de paginación no son válidos.',
        400
      );
    }
    if (status !== undefined && !STATUSES.has(status)) {
      throw new HistoryStoreError(
        'El estado solicitado no es válido.',
        400
      );
    }
    if (collection !== undefined && !validText(collection, 120)) {
      throw new HistoryStoreError(
        'El filtro de colección no es válido.',
        400
      );
    }
    const fromTime = from === undefined
      ? null
      : Date.parse(from);
    const toTime = to === undefined
      ? null
      : Date.parse(to);
    if (
      (from !== undefined && !Number.isFinite(fromTime)) ||
      (to !== undefined && !Number.isFinite(toTime)) ||
      (fromTime !== null && toTime !== null && fromTime > toTime)
    ) {
      throw new HistoryStoreError(
        'El rango de fechas no es válido.',
        400
      );
    }

    return this.withLock(async () => {
      const records = await this.loadRecords();
      const matching = records
        .filter(record =>
          (status === undefined || record.status === status) &&
          (
            collection === undefined ||
            record.collectionName.toLocaleLowerCase()
              .includes(collection.toLocaleLowerCase())
          ) &&
          (
            fromTime === null ||
            Date.parse(record.executedAt) >= fromTime
          ) &&
          (
            toTime === null ||
            Date.parse(record.executedAt) <= toTime
          )
        )
        .sort((left, right) =>
          right.executedAt.localeCompare(left.executedAt) ||
          right.id.localeCompare(left.id)
        );

      return {
        items: matching.slice(offset, offset + limit),
        total: matching.length,
        limit,
        offset
      };
    });
  }

  async getExecution(id) {
    if (typeof id !== 'string') return null;
    return this.withLock(async () => {
      const records = await this.loadRecords();
      return records.find(record => record.id === id) ?? null;
    });
  }

  async deleteExecution(id) {
    if (typeof id !== 'string') return false;
    return this.withLock(async () => {
      const records = await this.loadRecords();
      const remaining = records.filter(record => record.id !== id);
      if (remaining.length === records.length) return false;
      await this.writeRecords(remaining);
      return true;
    });
  }
}
