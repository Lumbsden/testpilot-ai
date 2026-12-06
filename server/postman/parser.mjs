import { createHash } from 'node:crypto';
import { parseAllDocuments, parseDocument } from 'yaml';
import { sanitizeReportText } from './sanitize.mjs';

const MAX_REPORT_BYTES = 1048576;
const ERROR_CODES = new Set([
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'EPIPE',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENETUNREACH',
  'ENOTFOUND',
  'ERR_SOCKET_CONNECTION_TIMEOUT'
]);

function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('Contador de ejecucion invalido.');
  }

  return value;
}

function duration(value) {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error('Duracion invalida.');
  }

  return value;
}

function optionalDuration(value) {
  return value === null || value === undefined
    ? null
    : duration(value);
}

function fingerprintTarget(target) {
  if (
    !target ||
    typeof target !== 'object' ||
    !['http', 'https'].includes(target.protocol) ||
    !Array.isArray(target.host) ||
    target.host.join('.') !== '127.0.0.1' ||
    typeof target.port !== 'string' ||
    !/^[0-9]{1,5}$/.test(target.port) ||
    Number(target.port) < 1 ||
    Number(target.port) > 65535 ||
    !Array.isArray(target.path) ||
    target.path.some(part =>
      typeof part !== 'string' ||
      part.length > 256 ||
      /[\u0000-\u0020?#]/.test(part)
    ) ||
    !Array.isArray(target.query) ||
    target.query.length > 0 ||
    !Array.isArray(target.variable) ||
    target.variable.length > 0
  ) {
    throw new Error('Destino individual no compatible.');
  }

  const normalized = [
    target.protocol,
    '127.0.0.1',
    Number(target.port),
    target.path
  ];

  return createHash('sha256')
    .update(JSON.stringify(normalized))
    .digest('hex');
}

function parseYamlDocument(content) {
  const document = parseDocument(content, {
    strict: true,
    uniqueKeys: true,
    merge: false
  });

  if (document.errors.length || document.warnings.length) {
    throw new Error('Documento invalido.');
  }

  return document.toJS({ maxAliasCount: 0 });
}

function parsePostmanExecutions(content) {
  if (
    typeof content !== 'string' ||
    !content.trim() ||
    Buffer.byteLength(content, 'utf8') > MAX_REPORT_BYTES
  ) {
    throw new Error('Reporte de ejecuciones invalido.');
  }

  let documents;

  try {
    documents = parseAllDocuments(content, {
      strict: true,
      uniqueKeys: true,
      merge: false
    }).map(document => {
      if (document.errors.length || document.warnings.length) {
        throw new Error('Documento invalido.');
      }

      return document.toJS({ maxAliasCount: 0 });
    });
  } catch {
    throw new Error('No se pudo interpretar el reporte de ejecuciones.');
  }

  const [header, ...executions] = documents;

  if (
    !header ||
    header.kind !== 'postman-cli-collection-run-executions' ||
    header.schemaVersion !== 1 ||
    typeof header.runId !== 'string' ||
    !header.runId ||
    executions.length > 100
  ) {
    throw new Error('Formato de ejecuciones no compatible.');
  }

  const requestResults = executions.map(execution => {
    const item = execution?.item;
    const request = execution?.request;
    const response = execution?.response;
    const tests = execution?.tests ?? [];
    const errors = execution?.errors ?? [];
    const name = item?.fullName || item?.name;

    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 240 ||
      /[\u0000-\u001f\u007f]/.test(name) ||
      !request ||
      request.method !== 'GET' ||
      !request.url ||
      (response !== null && (
        !response ||
        !Number.isSafeInteger(response.code) ||
        response.code < 100 ||
        response.code > 599 ||
        !Number.isFinite(response.responseTime) ||
        response.responseTime < 0
      )) ||
      !Array.isArray(tests) ||
      !Array.isArray(errors)
    ) {
      throw new Error('Ejecucion individual invalida.');
    }

    const assertions = tests.map(assertion => {
      if (
        typeof assertion?.name !== 'string' ||
        assertion.name.length > 240 ||
        !['passed', 'failed', 'skipped'].includes(assertion.status)
      ) {
        throw new Error('Assertion individual invalida.');
      }

      return {
        name: sanitizeReportText(assertion.name),
        status: assertion.status
      };
    });

    const safeErrors = errors.map(error => {
      if (!error || typeof error !== 'object') {
        throw new Error('Error individual invalido.');
      }

      return {
        code: ERROR_CODES.has(error.code) ? error.code : null
      };
    });

    const hasTransportError =
      response === null && safeErrors.length > 0;
    const hasExecutionError =
      response === null || safeErrors.length > 0;
    const hasAssertionFailure =
      assertions.some(assertion => assertion.status === 'failed');

    return {
      name: sanitizeReportText(name),
      method: request.method,
      fingerprint: fingerprintTarget(request.url),
      status: hasTransportError
        ? 'transport-error'
        : hasExecutionError
          ? 'error'
          : hasAssertionFailure
            ? 'assertion-failed'
            : 'passed',
      statusCode: response?.code ?? null,
      durationMs: response
        ? duration(response.responseTime)
        : null,
      assertions,
      errors: safeErrors
    };
  });

  return {
    runId: header.runId,
    requestResults
  };
}

export function parsePostmanSummary(
  content,
  executionsContent
) {
  if (
    typeof content !== 'string' ||
    !content.trim() ||
    Buffer.byteLength(content, 'utf8') > MAX_REPORT_BYTES
  ) {
    throw new Error('Reporte YAML invalido.');
  }

  let report;

  try {
    report = parseYamlDocument(content);
  } catch {
    throw new Error('No se pudo interpretar el YAML.');
  }

  if (
    report?.kind !== 'postman-cli-collection-run-summary' ||
    report.schemaVersion !== 1
  ) {
    throw new Error('Formato de reporte no compatible.');
  }

  const stats = report.stats;

  const requests = count(
    stats?.executedRequests?.executed
  );

  const requestErrors = count(
    stats?.executedRequests?.errors
  );

  const assertions = count(
    stats?.tests?.executed
  );

  const failed = count(
    stats?.tests?.failed
  );

  const scriptErrors =
    count(stats?.prerequestScripts?.errors) +
    count(stats?.postresponseScripts?.errors);

  const iterationErrors = count(
    stats?.iterations?.errors
  );

  if (
    failed > assertions ||
    requestErrors > requests ||
    !Array.isArray(report.failures)
  ) {
    throw new Error('Estadisticas inconsistentes.');
  }

  let status = 'inconclusive';

  if (!['completed', 'failed'].includes(report.state)) {
    status = 'incomplete';
  } else if (
    requestErrors > 0 ||
    scriptErrors > 0 ||
    iterationErrors > 0
  ) {
    status = 'error';
  } else if (failed > 0) {
    status = 'failed';
  } else if (report.failures.length > 0) {
    status = 'error';
  } else if (assertions > 0 && requests > 0) {
    status = 'passed';
  }

  let requestResults = [];

  if (executionsContent !== undefined) {
    const executionReport = parsePostmanExecutions(
      executionsContent
    );

    if (
      typeof report.runId !== 'string' ||
      executionReport.runId !== report.runId
    ) {
      throw new Error('Los reportes pertenecen a ejecuciones distintas.');
    }

    requestResults = executionReport.requestResults;

    if (requestResults.length !== requests) {
      throw new Error(
        'El detalle individual no coincide con el resumen.'
      );
    }
  }

  return {
    status,
    requests,
    requestErrors,
    assertions,
    passed: assertions - failed,
    failed,
    scriptErrors,
    iterationErrors,
    durationMs: duration(report.meta?.durationMs),
    averageResponseMs: optionalDuration(
      stats?.timeStats?.responseAverage
    ),
    successRate: assertions > 0
      ? Math.round(
          ((assertions - failed) / assertions) * 10000
        ) / 100
      : null,
    requestResults
  };
}
