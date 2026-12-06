import type { RequestResult } from '../postmanContracts';

const STATUS_LABELS = {
  passed: 'Correcta',
  'assertion-failed': 'Assertions fallidas',
  'transport-error': 'Error de transporte',
  error: 'Error de ejecución'
} as const;

export default function PostmanRequestResults({
  results
}: {
  results: RequestResult[];
}) {
  return (
    <div>
      <h3 className="tp-section-title">Resultados individuales</h3>
      {results.length === 0 && (
        <p className="console-muted">
          El reporte no contiene resultados individuales.
        </p>
      )}
      {results.map((request, index) => (
        <div className="tp-endpoint" key={`${request.name}-${index}`}>
          <span className="tp-method">{request.method}</span>
          <strong>{request.name}</strong>
          <span
            className={`tp-result-tag ${request.status}`}
            role="status"
          >
            {STATUS_LABELS[request.status]}
          </span>
          <div>
            <p>
              Estado: {request.statusCode === null
                ? 'Sin respuesta HTTP'
                : `HTTP ${request.statusCode}`}
            </p>
            <p>
              Duración: {request.durationMs === null
                ? 'No disponible'
                : `${request.durationMs} ms`}
            </p>
            {request.assertions.map((assertion, assertionIndex) => (
              <p key={`${assertion.name}-${assertionIndex}`}>
                Assertion {assertion.status}: {assertion.name}
              </p>
            ))}
            {request.errors.map((error, errorIndex) => (
              <p className="console-error" key={errorIndex}>
                Error de solicitud{error.code ? ` (${error.code})` : ''}
              </p>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
