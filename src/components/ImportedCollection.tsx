import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent
} from 'react';
import { Play } from 'lucide-react';
import PostmanRequestResults from './PostmanRequestResults';
import PostmanProjectLink from './PostmanProjectLink';
import SelectionChecklist from './SelectionChecklist';
import type {
  CollectionPreview,
  RunResult
} from '../postmanContracts';
import { isValidRunResult } from '../postmanContracts';

interface QaProjectOption {
  id: string;
  name: string;
  state: 'active' | 'archived';
}

interface QaCaseOption {
  id: string;
  key: string;
  title: string;
  status: 'draft' | 'active' | 'retired';
}

interface ApiAutomationOption {
  id: string;
  name: string;
  requests: Array<{
    name: string;
    url: string;
    testCaseIds: string[];
  }>;
  createdAt: string;
}

interface AutomationExecutionStatus {
  linked: boolean;
  evidenceSaved: boolean;
  message: string;
  apiRunId?: string;
  requestMappings: Array<{
    requestIndex: number;
    testCaseIds: string[];
  }>;
}

interface DefectDraftValues {
  title: string;
  description: string;
  reproductionSteps: string;
  expectedResult: string;
  observedResult: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  priority: 'low' | 'medium' | 'high' | 'critical';
  hypotheses: string[];
}

interface DefectDraftReview {
  requestIndex: number;
  draft: DefectDraftValues;
  testCaseIds: string[];
  requirementIds: string[];
  evidence: Array<{ id: string; fileName: string; mediaType: string; sha256: string }>;
  possibleDuplicates: Array<{ key: string; title: string; status: string }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isProject(value: unknown): value is QaProjectOption {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    ['active', 'archived'].includes(String(value.state));
}

function isCase(value: unknown): value is QaCaseOption {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.key === 'string' &&
    typeof value.title === 'string' &&
    ['draft', 'active', 'retired'].includes(String(value.status));
}

function isAutomation(value: unknown): value is ApiAutomationOption {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.createdAt === 'string' &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    Array.isArray(value.requests) &&
    value.requests.every(item =>
      isRecord(item) &&
      typeof item.name === 'string' &&
      typeof item.url === 'string' &&
      Array.isArray(item.testCaseIds) &&
      item.testCaseIds.every(id => typeof id === 'string')
    );
}

function isAutomationRunResult(
  value: unknown
): value is RunResult & {
  association: {
    saved: boolean;
    link?: {
      id: string;
      requestMappings: Array<{ requestIndex: number; testCaseIds: string[] }>;
    };
  };
  evidence: { saved: boolean; message?: string };
} {
  if (!isRecord(value)) return false;
  const association = value.association;
  const evidence = value.evidence;
  const link = isRecord(association) ? association.link : null;
  return isValidRunResult(value) &&
    isRecord(association) &&
    typeof association.saved === 'boolean' &&
    (
      association.saved === false ||
      (
        isRecord(link) &&
        typeof link.id === 'string' &&
        Array.isArray(link.requestMappings) &&
        link.requestMappings.every(mapping =>
          isRecord(mapping) &&
          Number.isSafeInteger(mapping.requestIndex) &&
          Array.isArray(mapping.testCaseIds) &&
          mapping.testCaseIds.every(id => typeof id === 'string')
        )
      )
    ) &&
    isRecord(evidence) &&
    typeof evidence.saved === 'boolean' &&
    (evidence.message === undefined || typeof evidence.message === 'string');
}

function isDefectDraftReview(value: unknown): value is DefectDraftReview {
  if (!isRecord(value)) return false;
  const draft = value.draft;
  return (
    Number.isSafeInteger(value.requestIndex) &&
    Array.isArray(value.testCaseIds) &&
    value.testCaseIds.every(id => typeof id === 'string') &&
    Array.isArray(value.requirementIds) &&
    value.requirementIds.every(id => typeof id === 'string') &&
    isRecord(draft) &&
    ['title', 'description', 'reproductionSteps', 'expectedResult', 'observedResult']
      .every(key => typeof draft[key] === 'string') &&
    ['low', 'medium', 'high', 'critical'].includes(String(draft.severity)) &&
    ['low', 'medium', 'high', 'critical'].includes(String(draft.priority)) &&
    Array.isArray(draft.hypotheses) &&
    draft.hypotheses.every(item => typeof item === 'string') &&
    Array.isArray(value.evidence) &&
    value.evidence.every(item =>
      isRecord(item) &&
      typeof item.id === 'string' &&
      typeof item.fileName === 'string' &&
      typeof item.mediaType === 'string' &&
      typeof item.sha256 === 'string'
    ) &&
    Array.isArray(value.possibleDuplicates) &&
    value.possibleDuplicates.every(item =>
      isRecord(item) &&
      typeof item.key === 'string' &&
      typeof item.title === 'string' &&
      typeof item.status === 'string'
    )
  );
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
    throw new Error(
      isRecord(data) && typeof data.error === 'string'
        ? data.error
        : 'No se pudo completar la configuración Postman.'
    );
  }
  return data;
}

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
  const [projects, setProjects] = useState<QaProjectOption[]>([]);
  const [projectId, setProjectId] = useState('');
  const [cases, setCases] = useState<QaCaseOption[]>([]);
  const [requestCaseIds, setRequestCaseIds] = useState<Record<string, string[]>>({});
  const [automations, setAutomations] = useState<ApiAutomationOption[]>([]);
  const [automationBusy, setAutomationBusy] = useState(false);
  const [automationError, setAutomationError] = useState('');
  const [automationNotice, setAutomationNotice] = useState('');
  const [automationExecution, setAutomationExecution] =
    useState<AutomationExecutionStatus | null>(null);
  const [defectDraftReview, setDefectDraftReview] = useState<DefectDraftReview | null>(null);
  const [defectDraftBusy, setDefectDraftBusy] = useState(false);
  const [defectDraftError, setDefectDraftError] = useState('');
  const [defectDraftNotice, setDefectDraftNotice] = useState('');
  const lock = useRef(false);

  useEffect(() => {
    let active = true;
    requestJson('/api/qa/projects', 'qa-project-read')
      .then(data => {
        if (!isRecord(data) || !Array.isArray(data.projects) || !data.projects.every(isProject)) {
          throw new Error('El listado de proyectos no cumple el esquema esperado.');
        }
        if (active) setProjects(data.projects.filter(project => project.state === 'active'));
      })
      .catch(loadError => {
        if (active) setAutomationError(loadError instanceof Error
          ? loadError.message
          : 'No se pudieron leer los proyectos locales.');
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setCases([]);
    setAutomations([]);
    setRequestCaseIds({});
    if (!projectId) return () => { active = false; };
    Promise.all([
      requestJson(`/api/qa/projects/${projectId}/cases`, 'qa-domain-read'),
      requestJson(`/api/qa/projects/${projectId}/api-automations`, 'qa-domain-read')
    ]).then(([caseData, automationData]) => {
      if (
        !isRecord(caseData) ||
        !Array.isArray(caseData.cases) ||
        !caseData.cases.every(isCase) ||
        !isRecord(automationData) ||
        !Array.isArray(automationData['api-automations']) ||
        !automationData['api-automations'].every(isAutomation)
      ) {
        throw new Error('Los datos de automatización Postman no cumplen el esquema esperado.');
      }
      if (active) {
        setCases(caseData.cases.filter(testCase => testCase.status === 'active'));
        setAutomations(automationData['api-automations']);
      }
    }).catch(loadError => {
      if (active) setAutomationError(loadError instanceof Error
        ? loadError.message
        : 'No se pudieron leer los casos o configuraciones Postman.');
    });
    return () => { active = false; };
  }, [projectId]);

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
    setRequestCaseIds({});
    setAutomationExecution(null);
    setAutomationNotice('');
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
      setRequestCaseIds({});
      setAutomationExecution(null);
      setAutomationNotice('');
      setAutomationError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo importar la colección.');
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  async function executeCollection() {
    if (!selected || lock.current || automationBusy) return;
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
      setAutomationExecution(null);
      setDefectDraftReview(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo ejecutar la colección.');
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  async function executeSavedAutomation(
    automationId: string,
    targetProjectId = projectId,
    allowBusy = false
  ) {
    if (!targetProjectId || lock.current || (automationBusy && !allowBusy)) return;
    lock.current = true;
    setAutomationBusy(true);
    setAutomationError('');
    setAutomationNotice('');
    setAutomationExecution(null);
    setDefectDraftReview(null);
    setResult(null);
    try {
      const value = await requestJson(
        `/api/qa/projects/${targetProjectId}/api-automations/${automationId}/execute`,
        'qa-api-automation-execute',
        'POST'
      );
      if (!isAutomationRunResult(value)) {
        throw new Error('El reporte de la automatización no cumple el esquema esperado.');
      }
      setResult(value);
      const linked = value.association.saved;
      const evidenceSaved = value.evidence.saved;
      const link = value.association.link;
      const evidenceMessage = typeof value.evidence.message === 'string'
        ? value.evidence.message
        : '';
      setAutomationExecution({
        linked,
        evidenceSaved,
        ...(linked && link ? {
          apiRunId: link.id,
          requestMappings: link.requestMappings
        } : { requestMappings: [] }),
        message: evidenceMessage || (linked
          ? evidenceSaved
            ? 'La ejecución, los resultados por solicitud y la evidencia PNG se vincularon al proyecto.'
            : 'La ejecución y los resultados se vincularon; la evidencia PNG no quedó guardada.'
          : 'La ejecución terminó, pero no se pudo vincular al proyecto.')
      });
    } catch (runError) {
      setAutomationError(runError instanceof Error
        ? runError.message
        : 'No se pudo ejecutar la automatización guardada.');
    } finally {
      lock.current = false;
      setAutomationBusy(false);
    }
  }

  async function saveAutomation(executeAfterSave: boolean) {
    if (!selected || !projectId || automationBusy || lock.current) return;
    const targetProjectId = projectId;
    const requests = selected.preview.requests.map((request, index) => ({
      name: request.name.replace(/^\d+\.\s/, ''),
      url: request.url,
      testCaseIds: requestCaseIds[String(index)] ?? []
    }));
    if (requests.some(request => request.testCaseIds.length === 0)) {
      setAutomationError('Asocia explícitamente al menos un caso a cada solicitud antes de guardar la automatización.');
      return;
    }
    lock.current = true;
    setAutomationBusy(true);
    setAutomationError('');
    setAutomationNotice('');
    try {
      const value = await requestJson(
        `/api/qa/projects/${targetProjectId}/api-automations`,
        'qa-api-automation-create',
        'POST',
        { name: selected.preview.name, requests }
      );
      const automation = isRecord(value) ? value.automation : null;
      if (!isAutomation(automation)) {
        throw new Error('La configuración Postman guardada no cumple el esquema esperado.');
      }
      setAutomations(current => [
        automation,
        ...current.filter(item => item.id !== automation.id)
      ]);
      setAutomationNotice('Colección autorizada y asociaciones por solicitud guardadas localmente.');
      if (executeAfterSave) {
        lock.current = false;
        await executeSavedAutomation(automation.id, targetProjectId, true);
      }
    } catch (saveError) {
      setAutomationError(saveError instanceof Error
        ? saveError.message
        : 'No se pudo guardar la configuración Postman.');
    } finally {
      lock.current = false;
      setAutomationBusy(false);
    }
  }

  async function prepareDefectDraft(requestIndex: number) {
    if (!projectId || !automationExecution?.apiRunId || defectDraftBusy) return;
    setDefectDraftBusy(true);
    setDefectDraftError('');
    setDefectDraftNotice('');
    setDefectDraftReview(null);
    try {
      const value = await requestJson(
        `/api/qa/projects/${projectId}/api-runs/${automationExecution.apiRunId}/defect-draft`,
        'qa-api-defect-draft',
        'POST',
        { requestIndex }
      );
      if (!isDefectDraftReview(value)) {
        throw new Error('El borrador de defecto no cumple el esquema esperado.');
      }
      setDefectDraftReview(value);
    } catch (draftError) {
      setDefectDraftError(draftError instanceof Error
        ? draftError.message
        : 'No se pudo preparar el borrador de defecto.');
    } finally {
      setDefectDraftBusy(false);
    }
  }

  async function saveReviewedDefect() {
    if (!projectId || !defectDraftReview || defectDraftBusy) return;
    setDefectDraftBusy(true);
    setDefectDraftError('');
    setDefectDraftNotice('');
    try {
      const response = await requestJson(
        `/api/qa/projects/${projectId}/defects`,
        'qa-defects-create',
        'POST',
        {
          title: defectDraftReview.draft.title,
          description: defectDraftReview.draft.description,
          reproductionSteps: defectDraftReview.draft.reproductionSteps,
          expectedResult: defectDraftReview.draft.expectedResult,
          observedResult: defectDraftReview.draft.observedResult,
          severity: defectDraftReview.draft.severity,
          priority: defectDraftReview.draft.priority,
          requirementIds: defectDraftReview.requirementIds,
          testCaseIds: defectDraftReview.testCaseIds
        }
      );
      if (!isRecord(response) || !isRecord(response.record) ||
          typeof response.record.key !== 'string') {
        throw new Error('La respuesta del registro de defecto no cumple el esquema esperado.');
      }
      setDefectDraftReview(null);
      setDefectDraftNotice(`${response.record.key}: defecto guardado tras revisión humana.`);
    } catch (saveError) {
      setDefectDraftError(saveError instanceof Error
        ? saveError.message
        : 'No se pudo guardar el defecto revisado.');
    } finally {
      setDefectDraftBusy(false);
    }
  }

  function clearCollection() {
    if (lock.current) return;
    setSelected(null);
    setResult(null);
    setError('');
    setRequestCaseIds({});
    setAutomationExecution(null);
    setDefectDraftReview(null);
    setAutomationNotice('');
  }

  return (
    <article className="tp-panel" style={{ marginTop: 24 }} aria-busy={busy !== null || automationBusy}>
      <div className="tp-panel-heading">
        <div><h2>Importar colección Postman</h2><p>Formato JSON v2.1 · Máximo 256 KB</p></div>
      </div>
      <label htmlFor="postman-collection">Seleccionar colección</label>
      <input id="postman-collection" type="file" accept=".json,application/json"
        disabled={busy !== null || automationBusy} onChange={importFile} />
      <label className="qa-automation-project">
        Proyecto para automatización
        <select
          value={projectId}
          disabled={automationBusy || busy !== null}
          onChange={event => {
            setProjectId(event.target.value);
            setAutomationError('');
            setAutomationNotice('');
            setAutomationExecution(null);
          }}
        >
          <option value="">Selecciona un proyecto activo</option>
          {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
      </label>
      {busy === 'validating' && <p role="status">Validando colección...</p>}
      {selected && (
        <>
          <h3 className="tp-section-title">Colección validada</h3>
          <p>{selected.fileName}</p>
          <p>Solicitudes autorizadas: {selected.preview.requestCount}</p>
          {selected.preview.requests.map((item, index) => (
            <section className="qa-automation-request" key={index}>
              <div className="tp-endpoint">
                <span className="tp-method">{item.method}</span>
                <code>{item.url}</code>
                <small>{item.name}</small>
              </div>
              <SelectionChecklist
                legend="Casos que verifica esta solicitud"
                options={cases.map(testCase => ({
                  value: testCase.id,
                  label: `${testCase.key} · ${testCase.title}`
                }))}
                selected={requestCaseIds[String(index)] ?? []}
                onChange={value => setRequestCaseIds(current => ({
                  ...current,
                  [String(index)]: value
                }))}
                disabled={!projectId || automationBusy}
                emptyMessage={projectId
                  ? 'El proyecto no tiene casos activos disponibles.'
                  : 'Selecciona un proyecto para consultar sus casos.'}
              />
            </section>
          ))}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 20 }}>
            <button type="button" className="tp-gold-button" disabled={busy !== null || automationBusy}
              onClick={executeCollection}>
              <Play size={17} />
              {busy === 'running' ? 'Ejecutando...' : 'Ejecutar colección'}
            </button>
            <button type="button" className="quiet" disabled={busy !== null || automationBusy}
              onClick={clearCollection}>Quitar colección</button>
            <button type="button" className="qa-secondary-button"
              disabled={!projectId || automationBusy || busy !== null}
              onClick={() => void saveAutomation(false)}>
              Guardar configuración reutilizable
            </button>
            <button type="button" className="qa-secondary-button"
              disabled={!projectId || automationBusy || busy !== null}
              onClick={() => void saveAutomation(true)}>
              Guardar y ejecutar
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="console-error" role="alert" style={{ color: 'var(--tp-danger-text)' }}>{error}</p>
      )}
      {automationError && <p className="qa-error" role="alert">{automationError}</p>}
      {automationNotice && <p className="qa-notice" role="status">{automationNotice}</p>}
      {defectDraftError && <p className="qa-error" role="alert">{defectDraftError}</p>}
      {defectDraftNotice && <p className="qa-notice" role="status">{defectDraftNotice}</p>}
      {projectId && automations.length > 0 && (
        <section className="qa-saved-automations" aria-labelledby="saved-automations-title">
          <h3 id="saved-automations-title">Suites API configuradas</h3>
          {automations.map(automation => (
            <article key={automation.id}>
              <div>
                <strong>{automation.name}</strong>
                <span>{automation.requests.length} solicitud(es) · {new Intl.DateTimeFormat('es', {
                  year: 'numeric',
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZoneName: 'short'
                }).format(new Date(automation.createdAt))}</span>
              </div>
              <button
                type="button"
                className="qa-secondary-button"
                disabled={automationBusy || busy !== null}
                onClick={() => void executeSavedAutomation(automation.id)}
              >
                <Play size={14} /> {automationBusy ? 'Ejecutando…' : 'Ejecutar y registrar resultados'}
              </button>
            </article>
          ))}
        </section>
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
          {automationExecution ? (
            <div className="qa-automation-followup">
              <p className={automationExecution.linked && automationExecution.evidenceSaved
                ? 'qa-notice'
                : 'qa-error'} role={automationExecution.linked && automationExecution.evidenceSaved
                ? 'status'
                : 'alert'}>
                {automationExecution.message}
              </p>
              {automationExecution.linked && result.requestResults.some(item =>
                ['assertion-failed', 'transport-error', 'error'].includes(item.status)
              ) && (
                <section className="qa-automation-failures" aria-labelledby="postman-failures-title">
                  <h3 id="postman-failures-title">Solicitudes fallidas vinculadas</h3>
                  {result.requestResults.map((item, requestIndex) => {
                    if (!['assertion-failed', 'transport-error', 'error'].includes(item.status)) {
                      return null;
                    }
                    const mapping = automationExecution.requestMappings.find(entry =>
                      entry.requestIndex === requestIndex
                    );
                    return (
                      <article key={`${requestIndex}-${item.fingerprint}`}>
                        <div>
                          <strong>{item.name}</strong>
                          <span>{item.status} · HTTP {item.statusCode ?? 'sin respuesta'} · {mapping
                            ? `Casos: ${mapping.testCaseIds.length}`
                            : 'Sin asociación explícita a un caso; no se puede preparar un defecto trazable.'}</span>
                        </div>
                        <button
                          type="button"
                          className="qa-secondary-button"
                          disabled={defectDraftBusy || !mapping}
                          onClick={() => void prepareDefectDraft(requestIndex)}
                        >
                          {defectDraftBusy ? 'Preparando borrador…' : 'Analizar con Ollama y revisar borrador'}
                        </button>
                      </article>
                    );
                  })}
                </section>
              )}
              {defectDraftReview && (
                <section className="qa-defect-draft-review" aria-labelledby="defect-draft-title">
                  <h3 id="defect-draft-title">Revisión humana del borrador</h3>
                  <p>La propuesta no se guardará hasta que confirmes. Los hechos proceden del reporte Postman y los casos asociados; las causas se muestran solo como hipótesis.</p>
                  {defectDraftReview.possibleDuplicates.length > 0 && (
                    <p className="qa-error" role="alert">
                      Revisa posibles duplicados ligados a los mismos casos: {defectDraftReview.possibleDuplicates
                        .map(item => `${item.key} · ${item.title}`)
                        .join('; ')}
                    </p>
                  )}
                  {defectDraftReview.evidence.length > 0 && (
                    <p className="qa-domain-note">
                      Evidencia local vinculada a esta ejecución API: {defectDraftReview.evidence
                        .map(item => `${item.fileName} · SHA-256 ${item.sha256}`)
                        .join('; ')}
                    </p>
                  )}
                  <label>Título<input value={defectDraftReview.draft.title} onChange={event =>
                    setDefectDraftReview(current => current && ({
                      ...current,
                      draft: { ...current.draft, title: event.target.value }
                    }))} /></label>
                  <label>Descripción basada en hechos<textarea value={defectDraftReview.draft.description} onChange={event =>
                    setDefectDraftReview(current => current && ({
                      ...current,
                      draft: { ...current.draft, description: event.target.value }
                    }))} /></label>
                  <label>Pasos de reproducción<textarea value={defectDraftReview.draft.reproductionSteps} onChange={event =>
                    setDefectDraftReview(current => current && ({
                      ...current,
                      draft: { ...current.draft, reproductionSteps: event.target.value }
                    }))} /></label>
                  <label>Resultado esperado<textarea value={defectDraftReview.draft.expectedResult} onChange={event =>
                    setDefectDraftReview(current => current && ({
                      ...current,
                      draft: { ...current.draft, expectedResult: event.target.value }
                    }))} /></label>
                  <label>Resultado observado<textarea value={defectDraftReview.draft.observedResult} onChange={event =>
                    setDefectDraftReview(current => current && ({
                      ...current,
                      draft: { ...current.draft, observedResult: event.target.value }
                    }))} /></label>
                  <div className="qa-defect-draft-priorities">
                    <label>Severidad<select value={defectDraftReview.draft.severity} onChange={event =>
                      setDefectDraftReview(current => current && ({
                        ...current,
                        draft: { ...current.draft, severity: event.target.value as DefectDraftValues['severity'] }
                      }))}>
                      {['low', 'medium', 'high', 'critical'].map(item => <option key={item} value={item}>{item}</option>)}
                    </select></label>
                    <label>Prioridad<select value={defectDraftReview.draft.priority} onChange={event =>
                      setDefectDraftReview(current => current && ({
                        ...current,
                        draft: { ...current.draft, priority: event.target.value as DefectDraftValues['priority'] }
                      }))}>
                      {['low', 'medium', 'high', 'critical'].map(item => <option key={item} value={item}>{item}</option>)}
                    </select></label>
                  </div>
                  <div className="qa-defect-hypotheses">
                    <strong>Hipótesis no verificadas</strong>
                    {defectDraftReview.draft.hypotheses.length
                      ? <ul>{defectDraftReview.draft.hypotheses.map((item, index) => <li key={index}>{item}</li>)}</ul>
                      : <p>No se generaron hipótesis.</p>}
                  </div>
                  <div className="qa-defect-draft-actions">
                    <button type="button" className="qa-secondary-button" disabled={defectDraftBusy}
                      onClick={() => setDefectDraftReview(null)}>Descartar borrador</button>
                    <button type="button" className="tp-gold-button" disabled={defectDraftBusy}
                      onClick={() => void saveReviewedDefect()}>Revisar y registrar defecto</button>
                  </div>
                </section>
              )}
            </div>
          ) : (
            <PostmanProjectLink
              key={result.history?.id ?? 'unsaved-run'}
              historyExecutionId={result.history?.id}
            />
          )}
        </div>
      )}
    </article>
  );
}
