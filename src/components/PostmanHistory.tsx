import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Download,
  FileJson,
  FileSpreadsheet,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  BrainCircuit
} from 'lucide-react';
import {
  isFailureAnalysisReport,
  isHistoryPage,
  isHistoryRecord,
  type FailureAnalysisReport,
  type HistoryComparison,
  type HistoryPage,
  type HistoryRecord,
  type HistorySummary
} from '../historyContracts';
import {
  createExecutionCsvExport,
  createExecutionJsonExport
} from '../../shared/history-export.mjs';
import { escapeCsvCell } from '../../shared/csv.mjs';
import { compareExecutionRecords } from '../../shared/history-compare.mjs';

const PAGE_SIZE = 25;

function statusLabel(status: string) {
  return {
    passed: 'Aprobada',
    failed: 'Fallida',
    error: 'Error de ejecución',
    incomplete: 'Incompleta',
    inconclusive: 'No concluyente'
  }[status] || status;
}

function formatDate(value: string) {
  return new Date(value).toLocaleString();
}

async function requestJson<T>(
  url: string,
  init: RequestInit,
  isExpected: (value: unknown) => value is T
): Promise<T> {
  const response = await fetch(url, init);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('El backend devolvió una respuesta inválida.');
  }
  if (!response.ok) {
    const message = payload &&
      typeof payload === 'object' &&
      'error' in payload &&
      typeof payload.error === 'string'
        ? payload.error
        : 'No se pudo completar la operación.';
    throw new Error(message);
  }
  if (!isExpected(payload)) {
    throw new Error('Los datos recibidos no cumplen el esquema esperado.');
  }
  return payload;
}

function isDeleteResponse(
  value: unknown
): value is { deleted: true } {
  return value !== null &&
    typeof value === 'object' &&
    'deleted' in value &&
    value.deleted === true;
}

function downloadFile(filename: string, contents: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface PostmanHistoryProps {
  aiStatus: 'checking' | 'ready' | 'missing' | 'offline';
}

export default function PostmanHistory({
  aiStatus
}: PostmanHistoryProps) {
  const [page, setPage] = useState<HistoryPage>({
    items: [],
    total: 0,
    limit: PAGE_SIZE,
    offset: 0
  });
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState('');
  const [collection, setCollection] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [selectedId, setSelectedId] = useState('');
  const [record, setRecord] = useState<HistoryRecord | null>(null);
  const [printGeneratedAt, setPrintGeneratedAt] = useState('');
  const [detailLoading, setDetailLoading] = useState(false);
  const [analysis, setAnalysis] =
    useState<FailureAnalysisReport | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState('');
  const [comparison, setComparison] =
    useState<HistoryComparison | null>(null);
  const [comparisonLoading, setComparisonLoading] = useState(false);
  const [comparisonError, setComparisonError] = useState('');
  const [previousId, setPreviousId] = useState('');
  const [currentId, setCurrentId] = useState('');
  const detailRequestId = useRef(0);
  const analysisRequestId = useRef(0);
  const analysisController = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({
      limit: String(PAGE_SIZE),
      offset: String(offset)
    });
    if (status) query.set('status', status);
    if (collection.trim()) query.set('collection', collection.trim());
    if (fromDate) {
      query.set(
        'from',
        new Date(`${fromDate}T00:00:00.000`).toISOString()
      );
    }
    if (toDate) {
      query.set(
        'to',
        new Date(`${toDate}T23:59:59.999`).toISOString()
      );
    }

    setLoading(true);
    setError('');
    void requestJson(
      `/api/postman/history?${query}`,
      {
        headers: {
          'X-TestPilot-Action': 'postman-history-read'
        },
        signal: controller.signal
      },
      isHistoryPage
    ).then(result => {
      setPage(result);
    }).catch(loadError => {
      if (!controller.signal.aborted) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'No se pudo cargar el historial.'
        );
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [
    collection,
    fromDate,
    offset,
    refreshVersion,
    status,
    toDate
  ]);

  async function loadRecord(id: string) {
    const requestId = ++detailRequestId.current;
    analysisRequestId.current += 1;
    analysisController.current?.abort();
    analysisController.current = null;
    setSelectedId(id);
    setRecord(null);
    setAnalysis(null);
    setAnalysisLoading(false);
    setAnalysisError('');
    setComparison(null);
    setDetailLoading(true);
    try {
      const result = await requestJson(
        `/api/postman/history/${encodeURIComponent(id)}`,
        {
          headers: {
            'X-TestPilot-Action': 'postman-history-read'
          }
        },
        isHistoryRecord
      );
      if (detailRequestId.current === requestId) setRecord(result);
    } catch (loadError) {
      if (detailRequestId.current === requestId) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'No se pudo cargar el detalle.'
        );
      }
    } finally {
      if (detailRequestId.current === requestId) {
        setDetailLoading(false);
      }
    }
  }

  async function analyzeFailure() {
    if (!record || analysisLoading || aiStatus !== 'ready') return;
    const requestId = ++analysisRequestId.current;
    const controller = new AbortController();
    analysisController.current = controller;
    setAnalysisLoading(true);
    setAnalysisError('');
    try {
      const result = await requestJson(
        `/api/postman/history/${encodeURIComponent(record.id)}/analyze`,
        {
          method: 'POST',
          headers: {
            'X-TestPilot-Action': 'postman-history-analyze'
          },
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(125000)
          ])
        },
        isFailureAnalysisReport
      );
      if (analysisRequestId.current === requestId) setAnalysis(result);
    } catch (analysisFailure) {
      if (
        analysisRequestId.current === requestId &&
        !controller.signal.aborted
      ) {
        setAnalysisError(
          analysisFailure instanceof Error
            ? analysisFailure.message
            : 'Ollama no pudo analizar esta ejecución.'
        );
      }
    } finally {
      if (analysisRequestId.current === requestId) {
        setAnalysisLoading(false);
        analysisController.current = null;
      }
    }
  }

  async function deleteRecord(item: HistorySummary) {
    if (
      !window.confirm(
        `¿Eliminar la ejecución "${item.collectionName}" del ${formatDate(item.executedAt)}? Esta acción no se puede deshacer.`
      )
    ) return;
    try {
      await requestJson(
        `/api/postman/history/${encodeURIComponent(item.id)}`,
        {
          method: 'DELETE',
          headers: {
            'X-TestPilot-Action': 'postman-history-delete'
          }
        },
        isDeleteResponse
      );
      if (selectedId === item.id) {
        detailRequestId.current += 1;
        analysisRequestId.current += 1;
        analysisController.current?.abort();
        analysisController.current = null;
        setSelectedId('');
        setRecord(null);
        setAnalysis(null);
        setDetailLoading(false);
        setAnalysisLoading(false);
      }
      setRefreshVersion(value => value + 1);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : 'No se pudo eliminar la ejecución.'
      );
    }
  }

  async function compareSelected() {
    if (!previousId || !currentId) {
      setComparisonError('Selecciona dos ejecuciones.');
      return;
    }
    setComparisonLoading(true);
    setComparisonError('');
    setComparison(null);
    try {
      const [previous, current] = await Promise.all([
        requestJson(
          `/api/postman/history/${encodeURIComponent(previousId)}`,
          { headers: { 'X-TestPilot-Action': 'postman-history-read' } },
          isHistoryRecord
        ),
        requestJson(
          `/api/postman/history/${encodeURIComponent(currentId)}`,
          { headers: { 'X-TestPilot-Action': 'postman-history-read' } },
          isHistoryRecord
        )
      ]);
      setComparison(compareExecutionRecords(previous, current));
    } catch (compareError) {
      setComparisonError(
        compareError instanceof Error
          ? compareError.message
          : 'No se pudieron comparar las ejecuciones.'
      );
    } finally {
      setComparisonLoading(false);
    }
  }

  function exportJson() {
    if (!record) return;
    const data = createExecutionJsonExport(record);
    downloadFile(
      `testpilot-${record.id}.json`,
      JSON.stringify(data, null, 2),
      'application/json;charset=utf-8'
    );
  }

  function exportCsv() {
    if (!record) return;
    const csv = createExecutionCsvExport(
      record,
      new Date().toISOString(),
      escapeCsvCell
    );
    downloadFile(
      `testpilot-${record.id}.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  }

  function printReport() {
    setPrintGeneratedAt(new Date().toLocaleString());
    window.requestAnimationFrame(() => window.print());
  }

  const pageCount = Math.max(1, Math.ceil(page.total / PAGE_SIZE));
  const currentPage = Math.floor(offset / PAGE_SIZE) + 1;

  return (
    <section className="tp-history" aria-busy={loading || detailLoading}>
      <header className="history-heading">
        <div>
          <div className="tp-eyebrow">QUALITY ENGINEERING / EXECUTION ARCHIVE</div>
          <h1>Historial de ejecuciones</h1>
          <p>Reportes locales de Postman, guardados en este dispositivo.</p>
        </div>
        <button
          type="button"
          onClick={() => setRefreshVersion(value => value + 1)}
          disabled={loading}
        >
          <RefreshCw size={16} /> Actualizar
        </button>
      </header>

      <section className="history-panel" aria-labelledby="history-filters-title">
        <h2 id="history-filters-title"><Search size={17} /> Filtrar ejecuciones</h2>
        <div className="history-filters">
          <label>
            Colección
            <input
              value={collection}
              maxLength={120}
              onChange={event => {
                setCollection(event.target.value);
                setOffset(0);
              }}
              placeholder="Nombre de colección"
            />
          </label>
          <label>
            Estado
            <select
              value={status}
              onChange={event => {
                setStatus(event.target.value);
                setOffset(0);
              }}
            >
              <option value="">Todos</option>
              <option value="passed">Aprobadas</option>
              <option value="failed">Fallidas</option>
              <option value="error">Error de ejecución</option>
              <option value="incomplete">Incompletas</option>
              <option value="inconclusive">No concluyentes</option>
            </select>
          </label>
          <label>
            Desde
            <input
              type="date"
              value={fromDate}
              onChange={event => {
                setFromDate(event.target.value);
                setOffset(0);
              }}
            />
          </label>
          <label>
            Hasta
            <input
              type="date"
              value={toDate}
              onChange={event => {
                setToDate(event.target.value);
                setOffset(0);
              }}
            />
          </label>
        </div>
      </section>

      {error && (
        <p className="history-error" role="alert">
          <AlertTriangle size={17} /> {error}
          <button type="button" onClick={() => setError('')}>Cerrar</button>
        </p>
      )}

      <div className="history-columns">
        <section className="history-panel" aria-labelledby="history-list-title">
          <div className="history-list-heading">
            <h2 id="history-list-title">Ejecuciones <span>{page.total}</span></h2>
            <span>Conservación manual · máximo 500 registros</span>
          </div>
          {loading ? (
            <p className="history-state" role="status">Cargando historial…</p>
          ) : page.items.length === 0 ? (
            <div className="history-state">
              <FileSpreadsheet size={28} />
              <h3>No hay ejecuciones guardadas</h3>
              <p>Ejecuta una colección desde API Testing para crear el primer reporte.</p>
            </div>
          ) : (
            <ul className="history-list">
              {page.items.map(item => (
                <li
                  key={item.id}
                  className={selectedId === item.id ? 'selected' : ''}
                >
                  <button
                    className="history-run-select"
                    type="button"
                    aria-current={selectedId === item.id ? 'true' : undefined}
                    onClick={() => void loadRecord(item.id)}
                  >
                    <span className={`history-status ${item.status}`}>
                      {statusLabel(item.status)}
                    </span>
                    <strong>{item.collectionName}</strong>
                    <small>{formatDate(item.executedAt)}</small>
                    <span className="history-list-metrics">
                      {item.requests} solicitudes · {item.passed}/{item.assertions} assertions · {item.durationMs} ms
                    </span>
                  </button>
                  <button
                    className="history-delete"
                    type="button"
                    aria-label={`Eliminar ejecución ${item.collectionName}`}
                    onClick={() => void deleteRecord(item)}
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="history-pagination">
            <button
              type="button"
              disabled={loading || offset === 0}
              onClick={() => setOffset(value => Math.max(0, value - PAGE_SIZE))}
            >
              <ArrowUp size={15} /> Anterior
            </button>
            <span>Página {currentPage} de {pageCount}</span>
            <button
              type="button"
              disabled={loading || offset + PAGE_SIZE >= page.total}
              onClick={() => setOffset(value => value + PAGE_SIZE)}
            >
              Siguiente <ArrowDown size={15} />
            </button>
          </div>
        </section>

        <section className="history-panel history-compare" aria-labelledby="compare-title">
          <h2 id="compare-title">Comparar ejecuciones</h2>
          <p>Las solicitudes se emparejan por colección, método y destino local.</p>
          <div className="history-compare-controls">
            <label>
              Ejecución anterior
              <select disabled={comparisonLoading} value={previousId} onChange={event => setPreviousId(event.target.value)}>
                <option value="">Selecciona…</option>
                {page.items.map(item => (
                  <option value={item.id} key={item.id}>
                    {item.collectionName} · {formatDate(item.executedAt)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Ejecución actual
              <select disabled={comparisonLoading} value={currentId} onChange={event => setCurrentId(event.target.value)}>
                <option value="">Selecciona…</option>
                {page.items.map(item => (
                  <option value={item.id} key={item.id}>
                    {item.collectionName} · {formatDate(item.executedAt)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={comparisonLoading}
              onClick={() => void compareSelected()}
            >
              {comparisonLoading ? 'Comparando…' : 'Comparar'}
            </button>
          </div>
          {comparisonError && <p className="history-error" role="alert">{comparisonError}</p>}
          {comparison && (
            <div className="history-comparison" aria-live="polite">
              {!comparison.comparable ? (
                <p>{comparison.reason}</p>
              ) : (
                <>
                  {comparison.metrics && (
                    <dl className="history-metrics">
                      <div><dt>Variación assertions aprobadas</dt><dd>{comparison.metrics.passedAssertionsDelta > 0 ? '+' : ''}{comparison.metrics.passedAssertionsDelta}</dd></div>
                      <div><dt>Variación assertions fallidas</dt><dd>{comparison.metrics.failedAssertionsDelta > 0 ? '+' : ''}{comparison.metrics.failedAssertionsDelta}</dd></div>
                      <div><dt>Variación duración total</dt><dd>{comparison.metrics.durationDeltaMs === null ? 'No disponible' : `${comparison.metrics.durationDeltaMs > 0 ? '+' : ''}${comparison.metrics.durationDeltaMs} ms`}</dd></div>
                      <div><dt>Variación promedio de respuesta</dt><dd>{comparison.metrics.averageResponseDeltaMs === null ? 'No disponible' : `${comparison.metrics.averageResponseDeltaMs > 0 ? '+' : ''}${comparison.metrics.averageResponseDeltaMs} ms`}</dd></div>
                    </dl>
                  )}
                  {!!comparison.newFailures?.length && <h3>Nuevos fallos</h3>}
                  {comparison.newFailures?.map((change, index) => <p key={`new-${index}`}>{change.method} · {change.name}</p>)}
                  {!!comparison.resolvedFailures?.length && <h3>Fallos resueltos</h3>}
                  {comparison.resolvedFailures?.map((change, index) => <p key={`resolved-${index}`}>{change.method} · {change.name}</p>)}
                  {!!comparison.added?.length && <h3>Solicitudes nuevas</h3>}
                  {comparison.added?.map((request, index) => <p key={`added-${index}`}>{request.method} · {request.name}</p>)}
                  {!!comparison.removed?.length && <h3>Solicitudes eliminadas</h3>}
                  {comparison.removed?.map((request, index) => <p key={`removed-${index}`}>{request.method} · {request.name}</p>)}
                  {comparison.possibleRegressions?.map((item, index) => <p className="comparison-caution" key={`caution-${index}`}>{item}</p>)}
                  {comparison.limitations?.map((item, index) => <p className="comparison-limit" key={`limit-${index}`}>{item}</p>)}
                </>
              )}
            </div>
          )}
        </section>
      </div>

      {detailLoading && (
        <p className="history-state" role="status">Cargando detalle…</p>
      )}
      {record && (
        <section className="history-panel history-report" aria-labelledby="report-title">
          <div className="history-report-heading">
            <div>
              <span className={`history-status ${record.status}`}>
                {statusLabel(record.status)}
              </span>
              <h2 id="report-title">{record.collectionName}</h2>
              <p>{formatDate(record.executedAt)} · ID {record.id}</p>
            </div>
            <div className="history-export-actions">
              <button type="button" onClick={exportJson}><FileJson size={15} /> JSON</button>
              <button type="button" onClick={exportCsv}><Download size={15} /> CSV</button>
              <button type="button" onClick={printReport}><Printer size={15} /> Imprimir / Guardar PDF</button>
            </div>
          </div>
          <p className="history-generated-at">
            Fecha de generación: {printGeneratedAt || 'Se registra al imprimir o exportar.'}
          </p>
          <h3>Resumen ejecutivo</h3>
          <p>
            La colección terminó como {statusLabel(record.status).toLowerCase()} con {record.requests} solicitudes, {record.passed} assertions aprobadas y {record.failed} fallidas.
          </p>
          <div className="history-metrics">
            <div><dt>Solicitudes</dt><dd>{record.requests}</dd></div>
            <div><dt>Assertions aprobadas</dt><dd>{record.passed}</dd></div>
            <div><dt>Assertions fallidas</dt><dd>{record.failed}</dd></div>
            <div><dt>Errores de transporte</dt><dd>{record.requestErrors}</dd></div>
            <div><dt>Duración total</dt><dd>{record.durationMs} ms</dd></div>
            <div><dt>Promedio de respuesta</dt><dd>{record.averageResponseMs === null ? 'No disponible' : `${record.averageResponseMs} ms`}</dd></div>
            <div><dt>Tasa de éxito</dt><dd>{record.successRate === null ? 'No disponible' : `${record.successRate}%`}</dd></div>
            <div><dt>Código de salida</dt><dd>{record.exitCode}</dd></div>
            <div><dt>Motor</dt><dd>{record.engine}</dd></div>
            <div><dt>Esquema de historial</dt><dd>v{record.schemaVersion}</dd></div>
          </div>
          <h3>Resultados individuales</h3>
          {record.requestResults.length ? (
            <div className="history-request-list">
              {record.requestResults.map((request, index) => (
                <article className="history-request" key={`${request.fingerprint}-${index}`}>
                  <div className="history-request-heading">
                    <strong>{request.name}</strong>
                    <span>{request.method} · {request.status}</span>
                  </div>
                  <dl>
                    <div><dt>Estado HTTP</dt><dd>{request.statusCode ?? 'Sin respuesta'}</dd></div>
                    <div><dt>Duración</dt><dd>{request.durationMs === null ? 'No disponible' : `${request.durationMs} ms`}</dd></div>
                  </dl>
                  {request.assertions.length > 0 && (
                    <ul className="history-assertions">
                      {request.assertions.map((assertion, assertionIndex) => (
                        <li key={`${assertion.name}-${assertionIndex}`} className={assertion.status}>
                          <span>{assertion.status === 'passed' ? 'Aprobada' : assertion.status === 'failed' ? 'Fallida' : 'Omitida'}</span>
                          {assertion.name}
                        </li>
                      ))}
                    </ul>
                  )}
                  {request.errors.map((executionError, errorIndex) => (
                    <p className="history-error-detail" key={`${executionError.code}-${errorIndex}`}>
                      {executionError.code || 'Error de ejecución; detalle técnico no disponible.'}
                    </p>
                  ))}
                </article>
              ))}
            </div>
          ) : <p>No hay resultados individuales disponibles.</p>}

          <p className="history-limitations">
            El historial no conserva cuerpos HTTP, headers ni la colección original. Las duraciones individuales no disponibles se muestran como tales.
          </p>
          {record.requestResults.length < record.requests && (
            <p className="history-limitations">
              {record.requests - record.requestResults.length} resultados individuales no estaban disponibles en el reporte de origen.
            </p>
          )}
          <section className="history-ai" aria-labelledby="failure-analysis-title">
            <div className="history-ai-heading">
              <div><h3 id="failure-analysis-title"><BrainCircuit size={17} /> Análisis inteligente</h3><p>Solo se inicia cuando solicitas el análisis.</p></div>
              <button
                type="button"
                disabled={aiStatus !== 'ready' || analysisLoading}
                onClick={() => void analyzeFailure()}
              >
                {analysisLoading ? 'Analizando con Ollama…' : 'Analizar con Ollama'}
              </button>
            </div>
            {aiStatus === 'checking' && <p role="status">Comprobando disponibilidad de Ollama local…</p>}
            {aiStatus === 'missing' && <p role="status">Ollama no está configurado; los resultados y reportes siguen disponibles.</p>}
            {aiStatus === 'offline' && <p role="status">Ollama no está disponible; los resultados y reportes siguen disponibles.</p>}
            {analysisError && <p className="history-error" role="alert">{analysisError}</p>}
            {analysis && (
              <div className="history-analysis">
                <p className="analysis-disclaimer">{analysis.disclaimer} · Modelo local: {analysis.model}</p>
                <h4>Hechos confirmados por el reporte</h4>
                <ol>{analysis.confirmedFacts.map((fact, index) => <li key={index}><b>F{index}</b> {fact}</li>)}</ol>
                <h4>Resumen del incidente</h4>
                <p>{analysis.analysis.incidentSummary}</p>
                <h4>Posibles causas raíz · hipótesis de IA</h4>
                {analysis.analysis.possibleRootCauses.length ? analysis.analysis.possibleRootCauses.map((cause, index) => (
                  <article className="history-hypothesis" key={index}>
                    <p>{cause.hypothesis}</p>
                    <span>Confianza cualitativa: {cause.confidence}</span>
                    <small>Evidencia asociada: {cause.evidenceFactIndices.map(factIndex => `F${factIndex}`).join(', ')}</small>
                  </article>
                )) : <p>El modelo no propuso causas raíz.</p>}
                <h4>Recomendaciones de diagnóstico</h4>
                <ul>{analysis.analysis.diagnosticRecommendations.map((item, index) => <li key={index}>{item}</li>)}</ul>
                <h4>Acciones correctivas sugeridas</h4>
                <ul>{analysis.analysis.correctiveActions.map((item, index) => <li key={index}>{item}</li>)}</ul>
                <h4>Pruebas adicionales sugeridas</h4>
                <ul>{analysis.analysis.additionalTests.map((item, index) => <li key={index}><strong>{item.title}</strong> — {item.rationale}</li>)}</ul>
                <h4>Limitaciones del análisis</h4>
                <ul>{analysis.analysis.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul>
              </div>
            )}
          </section>
        </section>
      )}
    </section>
  );
}
