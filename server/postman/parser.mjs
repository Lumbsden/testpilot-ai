
import { parseDocument } from 'yaml';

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

export function parsePostmanSummary(content) {
  if (
    typeof content !== 'string' ||
    !content.trim() ||
    Buffer.byteLength(content, 'utf8') > 1048576
  ) {
    throw new Error('Reporte YAML invalido.');
  }

  let report;

  try {
    const document = parseDocument(content, {
      strict: true,
      uniqueKeys: true,
      merge: false
    });

    if (document.errors.length || document.warnings.length) {
      throw new Error('Documento invalido.');
    }

    report = document.toJS({
      maxAliasCount: 0
    });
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

  if (report.state !== 'completed') {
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
    averageResponseMs: duration(
      stats?.timeStats?.responseAverage
    ),
    successRate: assertions > 0
      ? Math.round(
          ((assertions - failed) / assertions) * 10000
        ) / 100
      : null
  };
}
