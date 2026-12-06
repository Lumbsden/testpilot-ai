import { useEffect, useState, type FormEvent } from 'react';
import { Download, FileText, Printer, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';

type ReportState = 'draft' | 'in-review' | 'approved' | 'changes-requested' | 'rejected';

interface QaReportRecord {
  id: string;
  version: number;
  title: string;
  createdAt: string;
  createdBy: string;
  status: ReportState;
  submittedAt: string | null;
  snapshot: Record<string, unknown>;
  reviews: Array<Record<string, unknown>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isReport(value: unknown): value is QaReportRecord {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    Number.isSafeInteger(value.version) &&
    typeof value.title === 'string' &&
    typeof value.createdAt === 'string' &&
    typeof value.createdBy === 'string' &&
    ['draft', 'in-review', 'approved', 'changes-requested', 'rejected'].includes(String(value.status)) &&
    (value.submittedAt === null || typeof value.submittedAt === 'string') &&
    isRecord(value.snapshot) &&
    Array.isArray(value.reviews) &&
    value.reviews.every(isRecord);
}

async function requestJson(
  path: string,
  action: string,
  method = 'GET',
  body?: unknown
): Promise<unknown> {
  const response = await fetch(path, {
    method,
    headers: {
      'X-TestPilot-Action': action,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error('El servidor devolvió una respuesta inválida.');
  }
  if (!response.ok) {
    throw new Error(isRecord(data) && typeof data.error === 'string'
      ? data.error
      : 'No se pudo completar la operación del informe.');
  }
  return data;
}

function readReport(value: unknown): QaReportRecord {
  if (!isRecord(value) || !isReport(value.report)) {
    throw new Error('El informe recibido no cumple el esquema esperado.');
  }
  return value.report;
}

function arrayFrom(value: unknown, key: string): Array<Record<string, unknown>> {
  return isRecord(value) && Array.isArray(value[key])
    ? value[key].filter(isRecord)
    : [];
}

function display(value: unknown, fallback = 'No disponible') {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function metric(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'No disponible';
  return String(value);
}

function formatDate(value: unknown) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return 'No disponible';
  return new Intl.DateTimeFormat('es', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short'
  }).format(new Date(value));
}

const reportLabels: Record<string, string> = {
  draft: 'Borrador',
  'in-review': 'En revisión',
  approved: 'Aprobado',
  'changes-requested': 'Cambios solicitados',
  rejected: 'Rechazado',
  low: 'Baja',
  medium: 'Media',
  high: 'Alta',
  critical: 'Crítica',
  active: 'Activo',
  retired: 'Retirado',
  passed: 'Aprobado',
  failed: 'Fallido',
  blocked: 'Bloqueado',
  open: 'Abierto',
  'in-progress': 'En curso',
  fixed: 'Corregido',
  retest: 'Pendiente de retesting',
  closed: 'Cerrado',
  approve: 'Aprobado',
  reject: 'Rechazado',
  'request-changes': 'Cambios solicitados'
};

function label(value: unknown) {
  return typeof value === 'string' ? reportLabels[value] ?? value : 'No disponible';
}

function downloadName(report: QaReportRecord, extension: string) {
  const suffix = extension === 'md-package' ? 'markdown.zip' : extension;
  return `testpilot-qa-report-v${report.version}.${suffix}`;
}

export default function ProjectReportsWorkspace({
  projectId,
  archived
}: {
  projectId: string;
  archived: boolean;
}) {
  const [reports, setReports] = useState<QaReportRecord[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [selected, setSelected] = useState<QaReportRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [narrativeBusy, setNarrativeBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [createdBy, setCreatedBy] = useState('');
  const [exclusions, setExclusions] = useState('');
  const [conclusion, setConclusion] = useState('');
  const [recommendations, setRecommendations] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [decision, setDecision] = useState<'approve' | 'reject' | 'request-changes'>('approve');
  const [comments, setComments] = useState('');
  const [evidenceImages, setEvidenceImages] = useState<Record<string, string>>({});

  async function loadReports() {
    setLoading(true);
    setError('');
    try {
      const data = await requestJson(
        `/api/qa/projects/${projectId}/reports`,
        'qa-documents-read'
      );
      if (!isRecord(data) || !Array.isArray(data.reports) || !data.reports.every(isReport)) {
        throw new Error('La lista de informes no cumple el esquema esperado.');
      }
      const nextReports = data.reports;
      setReports(nextReports);
      setSelectedId(current =>
        nextReports.some(report => report.id === current)
          ? current
          : nextReports[0]?.id ?? ''
      );
    } catch (loadError) {
      setError(loadError instanceof Error
        ? loadError.message
        : 'No se pudieron leer los informes del proyecto.');
      setReports([]);
      setSelected(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadReports();
  }, [projectId]);

  useEffect(() => {
    let active = true;
    if (!selectedId) {
      setSelected(null);
      return () => { active = false; };
    }
    requestJson(
      `/api/qa/projects/${projectId}/reports/${selectedId}`,
      'qa-documents-read'
    ).then(value => {
      if (active) setSelected(readReport(value));
    }).catch(loadError => {
      if (active) setError(loadError instanceof Error
        ? loadError.message
        : 'No se pudo abrir el informe.');
    });
    return () => { active = false; };
  }, [projectId, selectedId]);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const value = await requestJson(
        `/api/qa/projects/${projectId}/reports`,
        'qa-report-create',
        'POST',
        {
          title,
          createdBy,
          exclusions: exclusions.split(/\r?\n/).map(item => item.trim()).filter(Boolean),
          conclusion,
          recommendations: recommendations.split(/\r?\n/).map(item => item.trim()).filter(Boolean)
        }
      );
      const report = readReport(value);
      setFormOpen(false);
      setTitle('');
      setCreatedBy('');
      setExclusions('');
      setConclusion('');
      setRecommendations('');
      setSelectedId(report.id);
      setSelected(report);
      setNotice(`Se generó la versión ${report.version} en estado borrador.`);
      await loadReports();
    } catch (generateError) {
      setError(generateError instanceof Error
        ? generateError.message
        : 'No se pudo generar el informe QA.');
    } finally {
      setSaving(false);
    }
  }

  async function proposeNarrative() {
    if (narrativeBusy || saving) return;
    setNarrativeBusy(true);
    setError('');
    setNotice('');
    try {
      const value = await requestJson(
        `/api/qa/projects/${projectId}/reports/narrative`,
        'qa-report-narrative',
        'POST'
      );
      if (
        !isRecord(value) ||
        typeof value.conclusion !== 'string' ||
        !Array.isArray(value.recommendations) ||
        !value.recommendations.every(item => typeof item === 'string') ||
        value.provider !== 'ollama' ||
        typeof value.model !== 'string'
      ) {
        throw new Error('La propuesta generada no cumple el esquema esperado.');
      }
      setConclusion(value.conclusion);
      setRecommendations(value.recommendations.join('\n'));
      setNotice(`Ollama propuso una narrativa con ${value.model}. Revísala y edítala antes de generar el snapshot.`);
    } catch (proposalError) {
      setError(proposalError instanceof Error
        ? proposalError.message
        : 'No se pudo proponer la narrativa QA.');
    } finally {
      setNarrativeBusy(false);
    }
  }

  async function submitForReview() {
    if (!selected || saving) return;
    setSaving(true);
    setError('');
    try {
      const value = await requestJson(
        `/api/qa/projects/${projectId}/reports/${selected.id}/submit`,
        'qa-report-submit',
        'POST'
      );
      const report = readReport(value);
      setSelected(report);
      setNotice('El informe se envió a revisión humana.');
      await loadReports();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'No se pudo enviar el informe.');
    } finally {
      setSaving(false);
    }
  }

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || saving) return;
    setSaving(true);
    setError('');
    try {
      const value = await requestJson(
        `/api/qa/projects/${projectId}/reports/${selected.id}/review`,
        'qa-report-review',
        'POST',
        { reviewer, decision, comments }
      );
      if (!isRecord(value) || !isReport(value.report)) {
        throw new Error('La revisión recibida no cumple el esquema esperado.');
      }
      setSelected(value.report);
      setReviewer('');
      setComments('');
      setNotice('La decisión humana quedó registrada en el historial del informe.');
      await loadReports();
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : 'No se pudo registrar la revisión.');
    } finally {
      setSaving(false);
    }
  }

  async function exportReport(format: 'json' | 'csv' | 'docx' | 'md' | 'md-package') {
    if (!selected) return;
    setError('');
    try {
      const response = await fetch(
        `/api/qa/projects/${projectId}/reports/${selected.id}/export/${format}`,
        { headers: { 'X-TestPilot-Action': 'qa-documents-read' } }
      );
      if (!response.ok) {
        let value: unknown;
        try {
          value = await response.json();
        } catch {
          value = null;
        }
        throw new Error(isRecord(value) && typeof value.error === 'string'
          ? value.error
          : 'No se pudo exportar el informe.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = downloadName(selected, format);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : 'No se pudo exportar el informe.');
    }
  }

  const snapshot = selected?.snapshot;
  const project = snapshot && isRecord(snapshot.project) ? snapshot.project : {};
  const summary = snapshot && isRecord(snapshot.summary) ? snapshot.summary : {};
  const requirements = snapshot ? arrayFrom(snapshot, 'requirements') : [];
  const testCases = snapshot ? arrayFrom(snapshot, 'testCases') : [];
  const apiRuns = snapshot ? arrayFrom(snapshot, 'apiRuns') : [];
  const defects = snapshot ? arrayFrom(snapshot, 'defects') : [];
  const evidences = snapshot ? arrayFrom(snapshot, 'evidences') : [];
  const reportExclusions = snapshot && Array.isArray(snapshot.exclusions) ? snapshot.exclusions : [];
  const limitations = snapshot && Array.isArray(snapshot.limitations) ? snapshot.limitations : [];
  const approval = snapshot && isRecord(snapshot.approval) ? snapshot.approval : {};

  useEffect(() => {
    let active = true;
    const objectUrls: string[] = [];
    const images = evidences.filter(item =>
      typeof item.id === 'string' &&
      ['image/png', 'image/jpeg'].includes(String(item.mediaType))
    );
    setEvidenceImages({});
    if (images.length === 0) return () => { active = false; };
    Promise.all(images.map(async evidence => {
      const response = await fetch(
        `/api/qa/projects/${projectId}/evidences/${evidence.id}`,
        { headers: { 'X-TestPilot-Action': 'qa-documents-read' } }
      );
      if (!response.ok) {
        throw new Error('No se pudieron cargar todas las evidencias del snapshot.');
      }
      const blob = await response.blob();
      if (blob.type !== evidence.mediaType) {
        throw new Error('Una evidencia no coincide con su tipo de contenido registrado.');
      }
      const bytes = await blob.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const sha256 = Array.from(new Uint8Array(digest), byte =>
        byte.toString(16).padStart(2, '0')
      ).join('');
      if (sha256 !== evidence.sha256) {
        throw new Error('Una evidencia no coincide con la huella SHA-256 del snapshot.');
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: String(evidence.mediaType) }));
      objectUrls.push(url);
      return { id: evidence.id, url };
    })).then(entries => {
      if (active) {
        setEvidenceImages(Object.fromEntries(entries.map(entry => [entry.id, entry.url])));
      }
    }).catch(loadError => {
      if (active) setError(loadError instanceof Error
        ? loadError.message
        : 'No se pudieron cargar las evidencias del snapshot.');
    });
    return () => {
      active = false;
      objectUrls.forEach(url => URL.revokeObjectURL(url));
    };
  }, [projectId, selectedId, selected?.snapshot]);

  return (
    <section className="qa-domain-content qa-reports-workspace" aria-labelledby="qa-reports-title">
      <div className="qa-domain-heading qa-report-controls">
        <div>
          <h3 id="qa-reports-title"><FileText size={18} /> Informes técnicos QA</h3>
          <p>Snapshots inmutables por versión; exportables a JSON, CSV, Markdown, DOCX y PDF mediante imprimir/guardar desde el navegador.</p>
        </div>
        <div>
          <button type="button" className="qa-secondary-button" onClick={() => void loadReports()}>
            <RefreshCw size={14} /> Actualizar
          </button>
          {!archived && <button type="button" className="primary" onClick={() => setFormOpen(current => !current)}>Generar informe integral QA</button>}
        </div>
      </div>

      {error && <p className="qa-error" role="alert">{error}</p>}
      {notice && <p className="qa-notice" role="status">{notice}</p>}

      {formOpen && !archived && (
        <form className="qa-report-generation-form" onSubmit={event => void generate(event)}>
          <h4>Preparar snapshot técnico</h4>
          <label>Título del informe<input required maxLength={200} value={title} onChange={event => setTitle(event.target.value)} /></label>
          <label>Elaborado por<input required maxLength={120} value={createdBy} onChange={event => setCreatedBy(event.target.value)} /></label>
          <label>Exclusiones del alcance <span>Una por línea; deja vacío si no hay exclusiones</span><textarea value={exclusions} onChange={event => setExclusions(event.target.value)} /></label>
          <label>Conclusión QA<textarea required maxLength={5000} value={conclusion} onChange={event => setConclusion(event.target.value)} /></label>
          <label>Recomendaciones <span>Una por línea; propuestas sujetas a revisión</span><textarea value={recommendations} onChange={event => setRecommendations(event.target.value)} /></label>
          <button type="button" className="qa-secondary-button" disabled={saving || narrativeBusy} onClick={() => void proposeNarrative()}>
            <Sparkles size={14} /> {narrativeBusy ? 'Consultando Ollama local…' : 'Proponer conclusión y recomendaciones con IA'}
          </button>
          <button type="submit" className="primary" disabled={saving}>{saving ? 'Generando…' : 'Generar snapshot de informe'}</button>
        </form>
      )}

      {loading ? (
        <div className="qa-empty" role="status">Cargando versiones de informes…</div>
      ) : reports.length === 0 ? (
        <div className="qa-empty"><FileText size={28} /><h4>Aún no hay informes</h4><p>Genera un snapshot cuando el proyecto tenga datos para documentar.</p></div>
      ) : (
        <>
          <div className="qa-report-version-list" role="list" aria-label="Versiones del informe">
            {reports.map(report => (
              <button
                type="button"
                key={report.id}
                className={selectedId === report.id ? 'selected' : ''}
                aria-pressed={selectedId === report.id}
                onClick={() => setSelectedId(report.id)}
              >
                <span>Versión {report.version}</span>
                <strong>{report.title}</strong>
                <small>{report.status} · {formatDate(report.createdAt)}</small>
              </button>
            ))}
          </div>

          {selected && snapshot && (
            <>
              <div className="qa-report-actions">
                <button type="button" className="qa-secondary-button" onClick={() => void exportReport('json')}><Download size={14} /> JSON</button>
                <button type="button" className="qa-secondary-button" onClick={() => void exportReport('csv')}><Download size={14} /> CSV</button>
                <button type="button" className="qa-secondary-button" onClick={() => void exportReport('md')}><Download size={14} /> Markdown</button>
                <button type="button" className="qa-secondary-button" onClick={() => void exportReport('md-package')}><Download size={14} /> Markdown + evidencias (ZIP)</button>
                <button type="button" className="qa-secondary-button" onClick={() => void exportReport('docx')}><Download size={14} /> DOCX</button>
                <button type="button" className="qa-secondary-button" onClick={() => window.print()}><Printer size={14} /> Imprimir / Guardar PDF</button>
                {!archived && ['draft', 'changes-requested'].includes(selected.status) && (
                  <button type="button" className="qa-secondary-button" disabled={saving} onClick={() => void submitForReview()}>
                    <ShieldCheck size={14} /> Enviar a revisión humana
                  </button>
                )}
              </div>

              {selected.status === 'in-review' && !archived && (
                <form className="qa-report-review-form" onSubmit={event => void review(event)}>
                  <h4>Decisión del revisor humano</h4>
                  <label>Revisor<input required maxLength={120} value={reviewer} onChange={event => setReviewer(event.target.value)} /></label>
                  <label>Decisión<select value={decision} onChange={event => setDecision(event.target.value as typeof decision)}><option value="approve">Aprobar</option><option value="request-changes">Solicitar cambios</option><option value="reject">Rechazar</option></select></label>
                  <label>Comentarios<textarea maxLength={5000} value={comments} onChange={event => setComments(event.target.value)} /></label>
                  <button type="submit" className="primary" disabled={saving}>{saving ? 'Guardando…' : 'Registrar decisión humana'}</button>
                </form>
              )}

              <article className="qa-report-print" aria-label="Vista del informe técnico">
                <header className="qa-report-cover">
                  <span className="qa-report-kicker">TESTPILOT AI · INFORME TÉCNICO QA</span>
                  <h1>{selected.title}</h1>
                  <p>{display(project.name)} · Versión documental {selected.version}</p>
                  <p>Generado: {formatDate(snapshot.generatedAt)} · Elaborado por: {display(snapshot.generatedBy)}</p>
                  <span className={`qa-state ${selected.status}`}>Estado documental: {label(selected.status)}</span>
                </header>

                <section>
                  <h2>Identificación del proyecto</h2>
                  <dl className="qa-report-project">
                    <div><dt>Organización</dt><dd>{display(project.organization)}</dd></div>
                    <div><dt>Ambiente</dt><dd>{display(project.environment)}</dd></div>
                    <div><dt>Versión de software</dt><dd>{display(project.softwareVersion)}</dd></div>
                    <div><dt>Ciclo</dt><dd>{display(project.cycle)}</dd></div>
                    <div><dt>Responsable QA</dt><dd>{display(project.qaLead)}</dd></div>
                  </dl>
                </section>

                <section>
                  <h2>Resumen ejecutivo</h2>
                  <div className="qa-report-summary">
                    <p><strong>Requisitos:</strong> {metric(summary.requirements)}; aprobados {metric(summary.approvedRequirements)}.</p>
                    <p><strong>Casos activos:</strong> {metric(summary.activeCases)}; ejecutados {metric(summary.executedCases)}; pendientes {metric(summary.pendingCases)}.</p>
                    <p><strong>Resultados manuales:</strong> {metric(summary.passedCases)} aprobados, {metric(summary.failedCases)} fallidos, {metric(summary.blockedCases)} bloqueados.</p>
                    <p><strong>Tasa manual:</strong> {summary.manualSuccessRate === null ? 'No disponible' : `${metric(summary.manualSuccessRate)}%`}.</p>
                    <p><strong>Defectos:</strong> {metric(summary.defects)}; abiertos {metric(summary.openDefects)}.</p>
                    <p><strong>Ejecuciones Postman disponibles:</strong> {metric(summary.postmanRuns)}.</p>
                  </div>
                </section>

                <section>
                  <h2>Requisitos y criterios de aceptación</h2>
                  {requirements.map((requirement, index) => (
                    <article className="qa-report-entry" key={`${String(requirement.key)}-${index}`}>
                      <h3>{display(requirement.key)} · {display(requirement.title)}</h3>
                      <p>{display(requirement.description)}</p>
                      <p>Prioridad: {label(requirement.priority)} · Estado: {label(requirement.status)}</p>
                      <ul>{Array.isArray(requirement.acceptanceCriteria) && requirement.acceptanceCriteria.map((criterion, criterionIndex) => <li key={criterionIndex}>{display(criterion)}</li>)}</ul>
                    </article>
                  ))}
                  {requirements.length === 0 && <p>No hay requisitos registrados.</p>}
                </section>

                <section>
                  <h2>Casos manuales y retesting</h2>
                  {testCases.map((testCase, index) => {
                    const executions = Array.isArray(testCase.executions)
                      ? testCase.executions.filter(isRecord)
                      : [];
                    return (
                      <article className="qa-report-entry" key={`${String(testCase.key)}-${index}`}>
                        <h3>{display(testCase.key)} · {display(testCase.title)}</h3>
                        <p>Estado: {label(testCase.status)} · Prioridad: {label(testCase.priority)} · Tipo: {label(testCase.kind)}</p>
                        <p>Precondiciones: {display(testCase.preconditions, 'No especificadas')}</p>
                        <ol>{Array.isArray(testCase.steps) && testCase.steps.map((item, stepIndex) => <li key={stepIndex}>{display(item)}</li>)}</ol>
                        <p>Requisitos asociados: {Array.isArray(testCase.requirementKeys) ? testCase.requirementKeys.map(item => display(item)).join(', ') || 'Sin vincular' : 'No disponible en este snapshot'}</p>
                        <p>Resultado esperado: {display(testCase.expected)}</p>
                        {executions.length > 0 ? (
                          <ul>{executions.map((run, runIndex) => (
                            <li key={runIndex}>
                              {label(run.outcome)} · {display(run.executedBy)} · {formatDate(run.executedAt)} · Observado: {display(run.actualResult, 'No registrado')}
                              {isRecord(run.retestOf) ? ` · Retesting de ${label(run.retestOf.outcome)} (${formatDate(run.retestOf.executedAt)})` : typeof run.retestOfRunId === 'string' ? ' · Retesting vinculado' : ''}
                              {typeof run.notes === 'string' && run.notes ? ` · ${run.notes}` : ''}
                            </li>
                          ))}</ul>
                        ) : <p>Ejecuciones: No disponible.</p>}
                      </article>
                    );
                  })}
                  {testCases.length === 0 && <p>No hay casos manuales registrados.</p>}
                </section>

                <section>
                  <h2>Resultados Postman</h2>
                  {apiRuns.map((apiRun, index) => {
                    const result = isRecord(apiRun.result) ? apiRun.result : null;
                    const requests = result ? arrayFrom(result, 'requestResults') : [];
                    const requestMappings = arrayFrom(apiRun, 'requestMappings');
                    return (
                      <article className="qa-report-entry" key={index}>
                        <h3>{display(result?.collectionName, 'Ejecución no disponible en el historial')}</h3>
                        {result ? (
                          <>
                            <p>Estado: {label(result.status)} · Fecha: {formatDate(result.executedAt)}</p>
                            <p>Solicitudes: {metric(result.requests)} · Assertions: {metric(result.assertions)} · Aprobadas: {metric(result.passed)} · Fallidas: {metric(result.failed)} · Duración total: {metric(result.durationMs)} ms.</p>
                            <p>Tiempo promedio de respuesta: {result.averageResponseMs === null ? 'No disponible' : `${metric(result.averageResponseMs)} ms`}.</p>
                            {requests.map((request, requestIndex) => {
                              const mapping = requestMappings.find(item =>
                                item.requestIndex === requestIndex
                              );
                              const linkedCases = mapping
                                ? arrayFrom(mapping, 'linkedTestCases')
                                : [];
                              return (
                                <div className="qa-report-request" key={requestIndex}>
                                  <strong>{display(request.method)} {display(request.name)}</strong>
                                  <span>{label(request.status)} · HTTP {metric(request.statusCode)} · {request.durationMs === null ? 'Duración no disponible' : `${metric(request.durationMs)} ms`}</span>
                                  <small>Casos asociados explícitamente: {linkedCases.map(item => `${display(item.key)} · ${display(item.title)}`).join(', ') || 'Sin asociación'}</small>
                                  {arrayFrom(request, 'assertions').map((assertion, assertionIndex) => <small key={assertionIndex}>Assertion: {display(assertion.name)} · {label(assertion.status)}</small>)}
                                  {arrayFrom(request, 'errors').map((errorItem, errorIndex) => <small key={errorIndex}>Error: {display(errorItem.code, 'Código no disponible')}</small>)}
                                </div>
                              );
                            })}
                          </>
                        ) : <p>Las métricas no se incluyen porque la ejecución ya no está disponible.</p>}
                        <small>Casos vinculados: {Array.isArray(apiRun.linkedTestCases)
                          ? apiRun.linkedTestCases.filter(isRecord).map(item => display(item.key)).join(', ') || 'No disponible'
                          : 'No disponible'}.</small>
                      </article>
                    );
                  })}
                  {apiRuns.length === 0 && <p>No hay ejecuciones Postman vinculadas.</p>}
                </section>

                <section>
                  <h2>Defectos</h2>
                  {defects.map((defect, index) => (
                    <article className="qa-report-entry" key={`${String(defect.key)}-${index}`}>
                      <h3>{display(defect.key)} · {display(defect.title)}</h3>
                      <p><strong>Resumen:</strong> {display(defect.description)}</p>
                      <p><strong>Pasos de reproducción:</strong> {display(defect.reproductionSteps, 'No registrados.')}</p>
                      <p><strong>Resultado esperado:</strong> {display(defect.expectedResult, 'No registrado.')}</p>
                      <p><strong>Resultado observado:</strong> {display(defect.observedResult, 'No registrado.')}</p>
                      <p>Estado: {label(defect.status)} · Severidad: {label(defect.severity)} · Prioridad: {label(defect.priority)}</p>
                      <p>Requisitos: {Array.isArray(defect.requirementKeys) ? defect.requirementKeys.map(item => display(item)).join(', ') || 'Sin vincular' : 'No disponible'} · Casos: {Array.isArray(defect.testCaseKeys) ? defect.testCaseKeys.map(item => display(item)).join(', ') || 'Sin vincular' : 'No disponible'}</p>
                    </article>
                  ))}
                  {defects.length === 0 && <p>No hay defectos registrados.</p>}
                </section>

                <section>
                  <h2>Evidencias</h2>
                  {evidences.map((evidence, index) => (
                    <article className="qa-report-evidence" key={`${String(evidence.sha256)}-${index}`}>
                      <p>
                        {display(evidence.fileName)} · {display(evidence.mediaType)} · {metric(evidence.sizeBytes)} bytes · SHA-256 {display(evidence.sha256)} · Vinculada a {display(evidence.linkedEntityLabel, display(evidence.linkedEntityType))} · {formatDate(evidence.uploadedAt)}
                      </p>
                      {typeof evidence.id === 'string' && evidenceImages[evidence.id] && (
                        <img
                          src={evidenceImages[evidence.id]}
                          alt={`Evidencia ${display(evidence.fileName)}`}
                        />
                      )}
                    </article>
                  ))}
                  {evidences.length === 0 && <p>No se adjuntaron evidencias al momento de generar este snapshot.</p>}
                </section>

                <section>
                  <h2>Matriz de trazabilidad</h2>
                  {requirements.length > 0 && testCases.some(testCase => Array.isArray(testCase.requirementKeys)) ? (
                    <div className="qa-trace-table-wrap">
                      <table className="qa-trace-table">
                        <thead><tr><th>Requisito</th><th>Casos vinculados</th><th>Defectos vinculados</th></tr></thead>
                        <tbody>{requirements.map((requirement, index) => {
                          const key = display(requirement.key);
                          const linkedCases = testCases
                            .filter(testCase => Array.isArray(testCase.requirementKeys) && testCase.requirementKeys.includes(key))
                            .map(testCase => `${display(testCase.key)} · ${display(testCase.title)}`);
                          const linkedDefects = defects
                            .filter(defect => Array.isArray(defect.requirementKeys) && defect.requirementKeys.includes(key))
                            .map(defect => `${display(defect.key)} · ${label(defect.status)}`);
                          return (
                            <tr key={index}>
                              <td><strong>{key}</strong><span>{display(requirement.title)}</span></td>
                              <td>{linkedCases.join('; ') || 'Sin casos vinculados'}</td>
                              <td>{linkedDefects.join('; ') || 'Sin defectos vinculados'}</td>
                            </tr>
                          );
                        })}</tbody>
                      </table>
                    </div>
                  ) : <p>No hay información de trazabilidad en este snapshot.</p>}
                </section>

                <section>
                  <h2>Exclusiones</h2>
                  {reportExclusions.length
                    ? <ul>{reportExclusions.map((item, index) => <li key={index}>{display(item)}</li>)}</ul>
                    : <p>No se declararon exclusiones.</p>}
                </section>

                <section>
                  <h2>Limitaciones</h2>
                  <ul>{limitations.map((item, index) => <li key={index}>{display(item)}</li>)}</ul>
                </section>

                <section>
                  <h2>Conclusión</h2>
                  <p>{display(snapshot.conclusion)}</p>
                  <h3>Recomendaciones</h3>
                  {Array.isArray(snapshot.recommendations) && snapshot.recommendations.length > 0
                    ? <ul>{snapshot.recommendations.map((item, index) => <li key={index}>{display(item)}</li>)}</ul>
                    : <p>No se registraron recomendaciones.</p>}
                </section>

                <section>
                  <h2>Revisión y aprobación humana</h2>
                  <p>Estado: {label(selected.status)}. La generación no equivale a aprobación. {selected.submittedAt ? `Enviado a revisión: ${formatDate(selected.submittedAt)}.` : 'No se ha enviado a revisión.'}</p>
                  {selected.reviews.length
                    ? <ul>{selected.reviews.map((item, index) => <li key={index}>{label(item.decision)} · {display(item.reviewer)} · {formatDate(item.decidedAt)} · {display(item.comments, 'Sin comentarios')}</li>)}</ul>
                    : <p>No hay decisiones humanas registradas.</p>}
                </section>

                <footer className="qa-report-footer">
                  TestPilot AI · Informe local · Snapshot {selected.id} · Versión {selected.version} · <strong>LUMBSDEN</strong>
                </footer>
              </article>
            </>
          )}
        </>
      )}
    </section>
  );
}
