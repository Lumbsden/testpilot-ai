const FAILED_STATUSES = new Set([
  'assertion-failed',
  'transport-error',
  'error'
]);

function requestKey(request) {
  return [
    request.method,
    request.fingerprint,
    request.name
  ].join('\u0000');
}

function indexRequests(requests) {
  const indexed = new Map();
  for (const request of requests) {
    const key = requestKey(request);
    if (indexed.has(key)) return null;
    indexed.set(key, request);
  }
  return indexed;
}

function requestSummary(request) {
  return {
    name: request.name,
    method: request.method,
    status: request.status,
    statusCode: request.statusCode
  };
}

export function compareExecutionRecords(previous, current) {
  if (
    !previous ||
    !current ||
    previous.id === current.id
  ) {
    return {
      comparable: false,
      reason: 'Selecciona dos ejecuciones distintas.'
    };
  }
  if (previous.collectionName !== current.collectionName) {
    return {
      comparable: false,
      reason: 'Las ejecuciones pertenecen a colecciones distintas.'
    };
  }
  if (
    previous.requestResults.length !== previous.requests ||
    current.requestResults.length !== current.requests
  ) {
    return {
      comparable: false,
      reason: 'Algún reporte no incluye resultados individuales para todas sus solicitudes.'
    };
  }

  const previousRequests = indexRequests(previous.requestResults);
  const currentRequests = indexRequests(current.requestResults);
  if (!previousRequests || !currentRequests) {
    return {
      comparable: false,
      reason: 'Hay solicitudes duplicadas sin identidad individual inequívoca.'
    };
  }

  const sharedKeys = [...previousRequests.keys()]
    .filter(key => currentRequests.has(key));
  if (sharedKeys.length === 0) {
    return {
      comparable: false,
      reason: 'No hay solicitudes idénticas para comparar.'
    };
  }

  const added = [...currentRequests.entries()]
    .filter(([key]) => !previousRequests.has(key))
    .map(([, request]) => requestSummary(request));
  const removed = [...previousRequests.entries()]
    .filter(([key]) => !currentRequests.has(key))
    .map(([, request]) => requestSummary(request));
  const requestChanges = sharedKeys.map(key => ({
    name: currentRequests.get(key).name,
    method: currentRequests.get(key).method,
    previous: requestSummary(previousRequests.get(key)),
    current: requestSummary(currentRequests.get(key))
  }));
  const newFailures = requestChanges
    .filter(change =>
      change.previous.status === 'passed' &&
      FAILED_STATUSES.has(change.current.status)
    );
  const resolvedFailures = requestChanges
    .filter(change =>
      FAILED_STATUSES.has(change.previous.status) &&
      change.current.status === 'passed'
    );
  const sameRequestSet =
    added.length === 0 &&
    removed.length === 0 &&
    previousRequests.size === currentRequests.size;
  const durationDeltaMs = sameRequestSet
    ? current.durationMs - previous.durationMs
    : null;
  const responseTimeDeltaMs =
    sameRequestSet &&
    previous.averageResponseMs !== null &&
    current.averageResponseMs !== null
      ? current.averageResponseMs - previous.averageResponseMs
      : null;

  return {
    comparable: true,
    sameRequestSet,
    metrics: sameRequestSet
      ? {
          passedAssertionsDelta:
            current.passed - previous.passed,
          failedAssertionsDelta:
            current.failed - previous.failed,
          durationDeltaMs,
          averageResponseDeltaMs: responseTimeDeltaMs
        }
      : null,
    requestChanges,
    newFailures,
    resolvedFailures,
    added,
    removed,
    possibleRegressions: [
      ...newFailures.map(change =>
        `Nuevo fallo observado: ${change.name}.`
      ),
      ...(durationDeltaMs !== null && durationDeltaMs > 0
        ? [
            'La duración aumentó; dos ejecuciones no bastan para confirmar una regresión de rendimiento.'
          ]
        : [])
    ],
    limitations: [
      ...(sameRequestSet
        ? []
        : [
            'Las métricas agregadas no son comparables porque cambió el conjunto de solicitudes.'
          ]),
      ...(responseTimeDeltaMs !== null
        ? [
            'La diferencia de tiempo de respuesta describe dos mediciones aisladas y no confirma causalidad.'
          ]
        : [])
    ]
  };
}
