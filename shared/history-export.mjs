function executionLimitations(record) {
  const limitations = [];
  if (record.averageResponseMs === null) {
    limitations.push('El tiempo promedio de respuesta no está disponible.');
  }
  if (record.successRate === null) {
    limitations.push('La tasa de éxito no está disponible.');
  }
  if (record.requestResults.some(request =>
    request.durationMs === null
  )) {
    limitations.push(
      'Algunas solicitudes no recibieron respuesta HTTP; su duración individual no está disponible.'
    );
  }
  if (record.requestResults.length < record.requests) {
    limitations.push(
      `${record.requests - record.requestResults.length} resultados individuales no estaban disponibles en el reporte de origen.`
    );
  }
  limitations.push(
    'No se almacenan cuerpos HTTP, headers ni la colección original.'
  );
  return limitations;
}

function publicRequestResult(request) {
  return {
    name: request.name,
    method: request.method,
    status: request.status,
    statusCode: request.statusCode,
    durationMs: request.durationMs,
    assertions: request.assertions,
    errors: request.errors
  };
}

export function createExecutionJsonExport(
  record,
  generatedAt = new Date().toISOString()
) {
  return {
    schemaVersion: 1,
    generatedAt,
    execution: {
      id: record.id,
      collectionName: record.collectionName,
      executedAt: record.executedAt,
      status: record.status,
      executiveSummary:
        `La colección terminó como ${record.status} con ${record.requests} solicitudes, ` +
        `${record.passed} assertions aprobadas y ${record.failed} fallidas.`,
      summary: {
        requests: record.requests,
        requestErrors: record.requestErrors,
        assertions: record.assertions,
        passed: record.passed,
        failed: record.failed,
        scriptErrors: record.scriptErrors,
        iterationErrors: record.iterationErrors,
        durationMs: record.durationMs,
        averageResponseMs: record.averageResponseMs,
        successRate: record.successRate,
        exitCode: record.exitCode,
        engine: record.engine
      },
      requestResults: record.requestResults.map(publicRequestResult),
      limitations: executionLimitations(record)
    }
  };
}

export function createExecutionCsvExport(
  record,
  generatedAt,
  escapeCsvCell
) {
  if (typeof escapeCsvCell !== 'function') {
    throw new Error('Se requiere el escapado seguro de celdas CSV.');
  }

  const headers = [
    'Execution ID',
    'Generated at',
    'Collection',
    'Executed at',
    'Overall status',
    'Executive summary',
    'Requests',
    'Request errors',
    'Assertions',
    'Passed assertions',
    'Failed assertions',
    'Script errors',
    'Iteration errors',
    'Duration ms',
    'Average response ms',
    'Success rate %',
    'Exit code',
    'Engine',
    'Request name',
    'Method',
    'Request status',
    'HTTP status',
    'Response duration ms',
    'Assertions detail',
    'Errors',
    'Limitations'
  ];
  const limitations = executionLimitations(record).join(' | ');
  const requests = record.requestResults.length > 0
    ? record.requestResults
    : [null];
  const rows = requests.map(request => [
    record.id,
    generatedAt,
    record.collectionName,
    record.executedAt,
    record.status,
    `La colección terminó como ${record.status} con ${record.requests} solicitudes, ${record.passed} assertions aprobadas y ${record.failed} fallidas.`,
    record.requests,
    record.requestErrors,
    record.assertions,
    record.passed,
    record.failed,
    record.scriptErrors,
    record.iterationErrors,
    record.durationMs,
    record.averageResponseMs,
    record.successRate,
    record.exitCode,
    record.engine,
    request?.name ?? '',
    request?.method ?? '',
    request?.status ?? '',
    request?.statusCode ?? '',
    request?.durationMs ?? '',
    request?.assertions
      .map(assertion => `${assertion.status}: ${assertion.name}`)
      .join(' | ') ?? '',
    request?.errors
      .map(error => error.code || 'Error de solicitud')
      .join(' | ') ?? '',
    limitations
  ]);
  return '\uFEFF' +
    [headers, ...rows]
      .map(row => row.map(escapeCsvCell).join(','))
      .join('\r\n');
}
