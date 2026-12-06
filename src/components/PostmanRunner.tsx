import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle,
  ClipboardCheck,
  Clock,
  Code,
  LoaderCircle,
  Play,
  ShieldCheck,
  Terminal,
  XCircle,
  Zap
} from 'lucide-react';
import ImportedCollection from './ImportedCollection';
import PostmanRequestResults from './PostmanRequestResults';
import PostmanProjectLink from './PostmanProjectLink';
import type { RunResult } from '../postmanContracts';
import { isValidRunResult } from '../postmanContracts';

function PostmanRunner() {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState('');
  const executionLock = useRef(false);

  async function runCollection() {
    if (executionLock.current) return;
    executionLock.current = true;
    setRunning(true);
    setResult(null);
    setError('');
    try {
      const response = await fetch('/api/postman/run', {
        method: 'POST',
        headers: { 'X-TestPilot-Action': 'postman-demo' },
        signal: AbortSignal.timeout(60000)
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(typeof data?.error === 'string'
          ? data.error
          : 'No se pudo ejecutar la prueba.');
      }
      if (!isValidRunResult(data)) {
        throw new Error('El reporte recibido no es válido.');
      }
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado de ejecución.');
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
    { label: 'Assertions', value: result?.assertions ?? '—', Icon: ClipboardCheck, color: 'gold' },
    { label: 'Tasa de éxito', value: result?.successRate != null ? `${result.successRate}%` : '—', Icon: CheckCircle, color: 'green' },
    { label: 'Fallos', value: result?.failed ?? '—', Icon: XCircle, color: 'red' },
    { label: 'Tiempo de respuesta', value: result?.averageResponseMs != null ? `${result.averageResponseMs} ms` : '—', Icon: Zap, color: 'gold' }
  ];

  const assertions = [
    'Validación del código HTTP',
    'Disponibilidad del backend',
    'Validación del proveedor de IA'
  ];

  const status = error ? 'error' : result?.status ?? '';

  return (
    <section className="tp-api" aria-busy={running}>
      <div className="tp-hero">
        <div className="tp-eyebrow">QUALITY ENGINEERING / API VALIDATION</div>
        <div className="tp-hero-heading">
          <div className="tp-hero-icon"><Code size={32} /></div>
          <div><h1>API Testing Center</h1><p>Precisión. Inteligencia. Calidad.</p></div>
        </div>
      </div>

      <div className="tp-metrics">
        {metrics.map(({ label, value, Icon, color }) => (
          <article className={`tp-metric ${color}`} key={label}>
            <Icon size={28} />
            <div><span>{label}</span><strong>{value}</strong></div>
          </article>
        ))}
      </div>

      <div className="tp-execution-grid">
        <article className="tp-panel">
          <div className="tp-panel-heading">
            <div><h2>Ejecución de API</h2><p>Validación local del servicio</p></div>
            <button type="button" className="tp-gold-button" disabled={running} onClick={runCollection}>
              {running ? <LoaderCircle size={17} /> : <Play size={17} />}
              {running ? 'Ejecutando...' : 'Ejecutar prueba'}
            </button>
          </div>
          <div className="tp-endpoint">
            <span className="tp-method">GET</span>
            <code>/api/health</code>
            <span className={`tp-result-tag ${status}`} role="status">
              {running ? 'RUNNING' : error ? 'ERROR' : result ? result.status.toUpperCase() : 'PENDING'}
            </span>
          </div>
          <h3 className="tp-section-title">Assertions</h3>
          {assertions.map(label => (
            <div className={`tp-assertion ${allPassed ? 'passed' : ''}`} key={label}>
              <span className={`tp-check ${allPassed ? 'passed' : ''}`}>
                {allPassed ? <Check size={16} /> : <Clock size={14} />}
              </span>
              <span>{label}</span>
              <small>{running ? 'RUNNING' : allPassed ? 'PASSED' : result ? 'SIN DETALLE' : 'PENDING'}</small>
            </div>
          ))}
          {result && result.failed > 0 && (
            <div className="tp-assertion failed" role="status">
              <span className="tp-check failed"><XCircle size={16} /></span>
              <span>{result.failed} assertion(s) fallida(s)</span>
              <small>FAILED</small>
            </div>
          )}
          {error && (
            <div className="tp-assertion failed" role="alert">
              <AlertTriangle size={20} /><span>{error}</span>
            </div>
          )}
          <div className="tp-security-note">
            <ShieldCheck size={18} />Modo demo · Endpoint local autorizado
          </div>
        </article>

        <article className="tp-panel">
          <div className="tp-console-heading"><Terminal size={22} /><h2>Execution Console</h2></div>
          <div className="tp-console" aria-live="polite">
            <p className="console-gold">TestPilot AI / Postman CLI</p>
            <p className="console-muted">GET /api/health</p>
            {!running && !result && !error && <p className="console-muted">&gt; Esperando ejecución...</p>}
            {running && <p className="console-gold">&gt; Solicitud enviada al backend...</p>}
            {result && (
              <>
                <p className="console-gold">&gt; Reporte recibido</p>
                <p>Estado: {result.status.toUpperCase()}</p>
                <p>Motor: {result.engine}</p>
                <p>Requests: {result.requests}</p>
                <p className="console-success">[PASS] {result.passed} assertions</p>
                <p className={result.failed > 0 ? 'console-error' : 'console-muted'}>[FAILED] {result.failed} assertions</p>
                <p>Request errors: {result.requestErrors}</p>
                <p>Script errors: {result.scriptErrors}</p>
                <p>Iteration errors: {result.iterationErrors}</p>
                <p>Duration: {result.durationMs} ms</p>
                <p>Exit code: {result.exitCode}</p>
                <PostmanRequestResults results={result.requestResults} />
                <PostmanProjectLink historyExecutionId={result.history?.id} />
              </>
            )}
            {error && <p className="console-error">[ERROR] {error}</p>}
            {result?.history?.saved === true && (
              <p className="console-success" role="status">
                Ejecución guardada en Historial y reportes.
              </p>
            )}
            {result?.history?.saved === false && (
              <p className="console-error" role="alert">
                [HISTORY] {result.history.message}
              </p>
            )}
          </div>
        </article>
      </div>

      <ImportedCollection />

      <footer className="tp-api-footer">
        <ShieldCheck size={18} />Local Workspace<span>Ollama · Postman CLI</span>
      </footer>
    </section>
  );
}

export default PostmanRunner;
