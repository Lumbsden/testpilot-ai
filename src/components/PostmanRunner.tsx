
import {
  useRef,
  useState,
  type ChangeEvent
} from 'react';

import {
  Code,
  Play,
  ClipboardCheck,
  CheckCircle,
  XCircle,
  Zap,
  Terminal,
  ShieldCheck,
  LoaderCircle,
  Clock,
  Check,
  AlertTriangle
} from 'lucide-react';

type RunStatus =
  | 'passed'
  | 'failed'
  | 'error'
  | 'incomplete'
  | 'inconclusive';

interface RunResult {
  status: RunStatus;
  requests: number;
  requestErrors: number;
  assertions: number;
  passed: number;
  failed: number;
  scriptErrors: number;
  iterationErrors: number;
  durationMs: number;
  averageResponseMs: number | null;
  successRate: number | null;
  exitCode: number;
  engine: string;
}

function isValidResult(value: unknown): value is RunResult {

  if (!value || typeof value !== 'object') {
    return false;
  }

  const data = value as RunResult;

  return (
    data.engine === 'postman-cli' &&

    [
      'passed',
      'failed',
      'error',
      'incomplete',
      'inconclusive'
    ].includes(data.status) &&

    [
      data.requests,
      data.requestErrors,
      data.assertions,
      data.passed,
      data.failed,
      data.scriptErrors,
      data.iterationErrors,
      data.exitCode
    ].every(
      n => Number.isSafeInteger(n) && n >= 0
    ) &&

    data.passed + data.failed === data.assertions &&

    Number.isFinite(data.durationMs) &&
    data.durationMs >= 0 &&

    (
      data.averageResponseMs === null ||
      (
        Number.isFinite(data.averageResponseMs) &&
        data.averageResponseMs >= 0
      )
    ) &&

    (
      data.successRate === null ||
      (
        Number.isFinite(data.successRate) &&
        data.successRate >= 0 &&
        data.successRate <= 100
      )
    )
  );
}

interface ImportedRequest {
  name: string;
  method: string;
  url: string;
}

interface CollectionPreview {
  status: 'validated';
  name: string;
  requestCount: number;
  requests: ImportedRequest[];
}

function isValidPreview(
  value: unknown
): value is CollectionPreview {

  if (!value || typeof value !== 'object') {
    return false;
  }

  const data = value as CollectionPreview;

  return (
    data.status === 'validated' &&
    typeof data.name === 'string' &&
    Number.isSafeInteger(data.requestCount) &&
    data.requestCount >= 1 &&
    data.requestCount <= 20 &&
    Array.isArray(data.requests) &&
    data.requests.length === data.requestCount &&
    data.requests.every(item =>
      item &&
      typeof item.name === 'string' &&
      item.method === 'GET' &&
      typeof item.url === 'string'
    )
  );
}

function ImportedCollection() {

  const [selected, setSelected] = useState<{
    fileName: string;
    content: string;
    preview: CollectionPreview;
  } | null>(null);

  const [busy, setBusy] = useState<
    'validating' | 'running' | null
  >(null);

  const [error, setError] = useState('');

  const [result, setResult] =
    useState<RunResult | null>(null);

  const lock = useRef(false);

  async function request(
    action: 'import' | 'execute',
    content: string
  ): Promise<unknown> {

    const response = await fetch(
      `/api/postman/${action}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TestPilot-Action': `postman-${action}`
        },
        body: content,
        signal: AbortSignal.timeout(
          action === 'execute' ? 60000 : 10000
        )
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        typeof data?.error === 'string'
          ? data.error
          : 'No se pudo completar la solicitud.'
      );
    }

    return data;
  }

  async function importFile(
    event: ChangeEvent<HTMLInputElement>
  ) {

    const file = event.currentTarget.files?.[0];

    event.currentTarget.value = '';

    if (!file || lock.current) return;

    lock.current = true;

    setSelected(null);
    setResult(null);
    setError('');
    setBusy('validating');

    try {

      if (!file.name.toLowerCase().endsWith('.json')) {
        throw new Error(
          'Selecciona una colección JSON.'
        );
      }

      if (file.size === 0 || file.size > 262144) {
        throw new Error(
          'El archivo debe tener entre 1 byte y 256 KB.'
        );
      }

      const buffer = await file.arrayBuffer();

      const content = new TextDecoder(
        'utf-8',
        { fatal: true }
      ).decode(buffer);

      const data = await request('import', content);

      if (!isValidPreview(data)) {
        throw new Error(
          'La vista previa recibida no es válida.'
        );
      }

      setSelected({
        fileName: file.name,
        content,
        preview: data
      });

    } catch (err) {

      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo importar la colección.'
      );

    } finally {

      lock.current = false;
      setBusy(null);

    }
  }

  async function executeCollection() {

    if (!selected || lock.current) return;

    lock.current = true;

    setBusy('running');
    setError('');
    setResult(null);

    try {

      const data = await request(
        'execute',
        selected.content
      );

      if (!isValidResult(data)) {
        throw new Error(
          'El reporte de ejecución no es válido.'
        );
      }

      setResult(data);

    } catch (err) {

      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo ejecutar la colección.'
      );

    } finally {

      lock.current = false;
      setBusy(null);

    }
  }

  function clearCollection() {

    if (lock.current) return;

    setSelected(null);
    setResult(null);
    setError('');

  }

  return (

    <article
      className="tp-panel"
      style={{ marginTop: 24 }}
      aria-busy={busy !== null}
    >

      <div className="tp-panel-heading">

        <div>

          <h2>Importar colección Postman</h2>

          <p>
            Formato JSON v2.1 · Máximo 256 KB
          </p>

        </div>

      </div>

      <label htmlFor="postman-collection">
        Seleccionar colección
      </label>

      <input
        id="postman-collection"
        type="file"
        accept=".json,application/json"
        disabled={busy !== null}
        onChange={importFile}
      />

      {busy === 'validating' && (
        <p role="status">
          Validando colección...
        </p>
      )}

      {selected && (

        <>

          <h3 className="tp-section-title">
            Colección validada
          </h3>

          <p>{selected.fileName}</p>

          <p>
            Solicitudes autorizadas:
            {' '}
            {selected.preview.requestCount}
          </p>

          {selected.preview.requests.map(
            (item, index) => (

              <div
                className="tp-endpoint"
                key={index}
              >

                <span className="tp-method">
                  {item.method}
                </span>

                <code>{item.url}</code>

                <small>{item.name}</small>

              </div>

            )
          )}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 12,
              marginTop: 20
            }}
          >

            <button
              type="button"
              className="tp-gold-button"
              disabled={busy !== null}
              onClick={executeCollection}
            >

              <Play size={17} />

              {busy === 'running'
                ? 'Ejecutando...'
                : 'Ejecutar colección'}

            </button>

            <button
              type="button"
              className="quiet"
              disabled={busy !== null}
              onClick={clearCollection}
            >
              Quitar colección
            </button>

          </div>

        </>

      )}

      {error && (

        <p
          className="console-error"
          role="alert"
          style={{
            color: 'var(--tp-danger-text)'
          }}
        >
          {error}
        </p>

      )}

      {result && (

        <div
          className="tp-console"
          aria-live="polite"
          style={{ marginTop: 24 }}
        >

          <p className="console-gold">
            REPORTE DE COLECCIÓN
          </p>

          <p className={
            result.status === 'passed'
              ? 'console-success'
              : result.status === 'failed' ||
                result.status === 'error'
                ? 'console-error'
                : 'console-muted'
          }>
            Estado: {result.status.toUpperCase()}
          </p>

          <p>Solicitudes: {result.requests}</p>

          <p>Assertions: {result.assertions}</p>

          <p className="console-success">
            Aprobadas: {result.passed}
          </p>

          <p className={
            result.failed > 0
              ? 'console-error'
              : 'console-muted'
          }>
            Fallidas: {result.failed}
          </p>

          <p>
            Errores HTTP: {result.requestErrors}
          </p>

          <p>
            Errores de scripts: {result.scriptErrors}
          </p>

          <p>
            Errores de iteración: {result.iterationErrors}
          </p>

          <p>
            Tasa de éxito: {
              result.successRate === null
                ? 'No disponible'
                : `${result.successRate}%`
            }
          </p>

          <p>
            Duración: {result.durationMs} ms
          </p>

          <p>
            Respuesta promedio: {
              result.averageResponseMs === null
                ? 'No disponible'
                : `${result.averageResponseMs} ms`
            }
          </p>

          <p>Exit code: {result.exitCode}</p>

        </div>

      )}

    </article>

  );
}

function PostmanRunner() {

  const [running, setRunning] = useState(false);

  const [result, setResult] =
    useState<RunResult | null>(null);

  const [error, setError] = useState('');

  const executionLock = useRef(false);

  async function runCollection() {

    if (executionLock.current) return;

    executionLock.current = true;

    setRunning(true);
    setResult(null);
    setError('');

    try {

      const response = await fetch(
        '/api/postman/run',
        {
          method: 'POST',
          headers: {
            'X-TestPilot-Action': 'postman-demo'
          },
          signal: AbortSignal.timeout(60000)
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof data?.error === 'string'
            ? data.error
            : 'No se pudo ejecutar la prueba.'
        );
      }

      if (!isValidResult(data)) {
        throw new Error(
          'El reporte recibido no es válido.'
        );
      }

      setResult(data);

    } catch (err) {

      setError(
        err instanceof Error
          ? err.message
          : 'Error inesperado de ejecución.'
      );

    } finally {

      executionLock.current = false;
      setRunning(false);

    }
  }

  const allPassed =
    result?.status === 'passed' &&
    result.assertions === 3 &&
    result.passed === 3 &&
    result.failed === 0 &&
    result.exitCode === 0 &&
    result.requestErrors === 0 &&
    result.scriptErrors === 0 &&
    result.iterationErrors === 0;

  const metrics = [
    {
      label: 'Assertions',
      value: result?.assertions ?? '—',
      Icon: ClipboardCheck,
      color: 'gold'
    },
    {
      label: 'Tasa de éxito',
      value: result?.successRate != null
        ? `${result.successRate}%`
        : '—',
      Icon: CheckCircle,
      color: 'green'
    },
    {
      label: 'Fallos',
      value: result?.failed ?? '—',
      Icon: XCircle,
      color: 'red'
    },
    {
      label: 'Tiempo de respuesta',
      value: result?.averageResponseMs != null
        ? `${result.averageResponseMs} ms`
        : '—',
      Icon: Zap,
      color: 'gold'
    }
  ];

  const assertions = [
    'Validación del código HTTP',
    'Disponibilidad del backend',
    'Validación del proveedor de IA'
  ];

  const status = error
    ? 'error'
    : result?.status ?? '';

  return (

    <section
      className="tp-api"
      aria-busy={running}
    >

      {/* HEADER */}

      <div className="tp-hero">

        <div className="tp-eyebrow">
          QUALITY ENGINEERING / API VALIDATION
        </div>

        <div className="tp-hero-heading">

          <div className="tp-hero-icon">
            <Code size={32} />
          </div>

          <div>
            <h1>API Testing Center</h1>

            <p>
              Precisión. Inteligencia. Calidad.
            </p>
          </div>

        </div>

      </div>

      {/* METRICS */}

      <div className="tp-metrics">

        {metrics.map(
          ({ label, value, Icon, color }) => (

            <article
              className={`tp-metric ${color}`}
              key={label}
            >

              <Icon size={28} />

              <div>

                <span>{label}</span>

                <strong>{value}</strong>

              </div>

            </article>

          )
        )}

      </div>

      {/* EXECUTION WORKSPACE */}

      <div className="tp-execution-grid">

        <article className="tp-panel">

          <div className="tp-panel-heading">

            <div>
              <h2>Ejecución de API</h2>

              <p>
                Validación local del servicio
              </p>
            </div>

            <button
              type="button"
              className="tp-gold-button"
              disabled={running}
              onClick={runCollection}
            >

              {running
                ? <LoaderCircle size={17} />
                : <Play size={17} />
              }

              {running
                ? 'Ejecutando...'
                : 'Ejecutar prueba'
              }

            </button>

          </div>

          <div className="tp-endpoint">

            <span className="tp-method">
              GET
            </span>

            <code>/api/health</code>

            <span
              className={`tp-result-tag ${status}`}
              role="status"
            >

              {running
                ? 'RUNNING'
                : error
                  ? 'ERROR'
                  : result
                    ? result.status.toUpperCase()
                    : 'PENDING'
              }

            </span>

          </div>

          <h3 className="tp-section-title">
            Assertions
          </h3>

          {assertions.map(label => (

            <div
              className={
                `tp-assertion ${allPassed ? 'passed' : ''}`
              }
              key={label}
            >

              <span
                className={
                  `tp-check ${allPassed ? 'passed' : ''}`
                }
              >

                {allPassed
                  ? <Check size={16} />
                  : <Clock size={14} />
                }

              </span>

              <span>{label}</span>

              <small>

                {running
                  ? 'RUNNING'
                  : allPassed
                    ? 'PASSED'
                    : result
                      ? 'SIN DETALLE'
                      : 'PENDING'
                }

              </small>

            </div>

          ))}

          {result && result.failed > 0 && (

            <div
              className="tp-assertion failed"
              role="status"
            >

              <span className="tp-check failed">
                <XCircle size={16} />
              </span>

              <span>
                {result.failed} assertion(s) fallida(s)
              </span>

              <small>FAILED</small>

            </div>

          )}

          {error && (

            <div
              className="tp-assertion failed"
              role="alert"
            >

              <AlertTriangle size={20} />

              <span>{error}</span>

            </div>

          )}

          <div className="tp-security-note">

            <ShieldCheck size={18} />

            Modo demo · Endpoint local autorizado

          </div>

        </article>

        {/* EXECUTION CONSOLE */}

        <article className="tp-panel">

          <div className="tp-console-heading">

            <Terminal size={22} />

            <h2>Execution Console</h2>

          </div>

          <div
            className="tp-console"
            aria-live="polite"
          >

            <p className="console-gold">
              TestPilot AI / Postman CLI
            </p>

            <p className="console-muted">
              GET /api/health
            </p>

            {!running && !result && !error && (

              <p className="console-muted">
                &gt; Esperando ejecución...
              </p>

            )}

            {running && (

              <p className="console-gold">
                &gt; Solicitud enviada al backend...
              </p>

            )}

            {result && (

              <>

                <p className="console-gold">
                  &gt; Reporte recibido
                </p>

                <p>
                  Estado: {result.status.toUpperCase()}
                </p>

                <p>
                  Motor: {result.engine}
                </p>

                <p>
                  Requests: {result.requests}
                </p>

                <p className="console-success">
                  [PASS] {result.passed} assertions
                </p>

                <p className={
                  result.failed > 0
                    ? 'console-error'
                    : 'console-muted'
                }>
                  [FAILED] {result.failed} assertions
                </p>

                <p>
                  Request errors: {result.requestErrors}
                </p>

                <p>
                  Script errors: {result.scriptErrors}
                </p>

                <p>
                  Iteration errors: {result.iterationErrors}
                </p>

                <p>
                  Duration: {result.durationMs} ms
                </p>

                <p>
                  Exit code: {result.exitCode}
                </p>

              </>

            )}

            {error && (

              <p className="console-error">
                [ERROR] {error}
              </p>

            )}

          </div>

        </article>

      </div>

      {/* FOOTER */}

      <ImportedCollection />

      <footer className="tp-api-footer">

        <ShieldCheck size={18} />

        Local Workspace

        <span>
          Ollama · Postman CLI
        </span>

      </footer>

    </section>

  );
}

export default PostmanRunner;
