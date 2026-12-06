import {
  useRef,
  useState,
  type ChangeEvent
} from 'react';
import { Play } from 'lucide-react';
import PostmanRequestResults from './PostmanRequestResults';
import type {
  CollectionPreview,
  RunResult
} from '../postmanContracts';
import { isValidRunResult } from '../postmanContracts';

function isValidPreview(value: unknown): value is CollectionPreview {
  if (!value || typeof value !== 'object') return false;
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

export default function ImportedCollection() {
  const [selected, setSelected] = useState<{
    fileName: string;
    content: string;
    preview: CollectionPreview;
  } | null>(null);
  const [busy, setBusy] = useState<'validating' | 'running' | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<RunResult | null>(null);
  const lock = useRef(false);

  async function request(action: 'import' | 'execute', content: string): Promise<unknown> {
    const response = await fetch(`/api/postman/${action}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TestPilot-Action': `postman-${action}`
      },
      body: content,
      signal: AbortSignal.timeout(action === 'execute' ? 60000 : 10000)
    });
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

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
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
        throw new Error('Selecciona una colección JSON.');
      }
      if (file.size === 0 || file.size > 262144) {
        throw new Error('El archivo debe tener entre 1 byte y 256 KB.');
      }
      const buffer = await file.arrayBuffer();
      const content = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      const data = await request('import', content);
      if (!isValidPreview(data)) {
        throw new Error('La vista previa recibida no es válida.');
      }
      setSelected({ fileName: file.name, content, preview: data });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo importar la colección.');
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
      const data = await request('execute', selected.content);
      if (!isValidRunResult(data)) {
        throw new Error('El reporte de ejecución no es válido.');
      }
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo ejecutar la colección.');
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
    <article className="tp-panel" style={{ marginTop: 24 }} aria-busy={busy !== null}>
      <div className="tp-panel-heading">
        <div><h2>Importar colección Postman</h2><p>Formato JSON v2.1 · Máximo 256 KB</p></div>
      </div>
      <label htmlFor="postman-collection">Seleccionar colección</label>
      <input id="postman-collection" type="file" accept=".json,application/json"
        disabled={busy !== null} onChange={importFile} />
      {busy === 'validating' && <p role="status">Validando colección...</p>}
      {selected && (
        <>
          <h3 className="tp-section-title">Colección validada</h3>
          <p>{selected.fileName}</p>
          <p>Solicitudes autorizadas: {selected.preview.requestCount}</p>
          {selected.preview.requests.map((item, index) => (
            <div className="tp-endpoint" key={index}>
              <span className="tp-method">{item.method}</span>
              <code>{item.url}</code>
              <small>{item.name}</small>
            </div>
          ))}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 20 }}>
            <button type="button" className="tp-gold-button" disabled={busy !== null}
              onClick={executeCollection}>
              <Play size={17} />
              {busy === 'running' ? 'Ejecutando...' : 'Ejecutar colección'}
            </button>
            <button type="button" className="quiet" disabled={busy !== null}
              onClick={clearCollection}>Quitar colección</button>
          </div>
        </>
      )}
      {error && (
        <p className="console-error" role="alert" style={{ color: 'var(--tp-danger-text)' }}>{error}</p>
      )}
      {result && (
        <div className="tp-console" aria-live="polite" style={{ marginTop: 24 }}>
          <p className="console-gold">REPORTE DE COLECCIÓN</p>
          <p className={result.status === 'passed' ? 'console-success'
            : result.status === 'failed' || result.status === 'error' ? 'console-error' : 'console-muted'}>
            Estado: {result.status.toUpperCase()}
          </p>
          <p>Solicitudes: {result.requests}</p>
          <p>Assertions: {result.assertions}</p>
          <p className="console-success">Aprobadas: {result.passed}</p>
          <p className={result.failed > 0 ? 'console-error' : 'console-muted'}>Fallidas: {result.failed}</p>
          <p>Errores HTTP: {result.requestErrors}</p>
          <p>Errores de scripts: {result.scriptErrors}</p>
          <p>Errores de iteración: {result.iterationErrors}</p>
          <p>Tasa de éxito: {result.successRate === null ? 'No disponible' : `${result.successRate}%`}</p>
          <p>Duración: {result.durationMs} ms</p>
          <p>Respuesta promedio: {result.averageResponseMs === null ? 'No disponible' : `${result.averageResponseMs} ms`}</p>
          <p>Exit code: {result.exitCode}</p>
          {result.history?.saved === true && (
            <p className="console-success" role="status">
              Ejecución guardada en Historial y reportes.
            </p>
          )}
          {result.history?.saved === false && (
            <p className="console-error" role="alert">
              {result.history.message}
            </p>
          )}
          <PostmanRequestResults results={result.requestResults} />
        </div>
      )}
    </article>
  );
}
