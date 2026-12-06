import { useEffect, useState } from 'react';
import { Link2 } from 'lucide-react';
import SelectionChecklist from './SelectionChecklist';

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

interface RunRequestOption {
  name: string;
  fingerprint: string;
  status: string;
  statusCode: number | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isProjectOption(value: unknown): value is QaProjectOption {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    ['active', 'archived'].includes(String(value.state));
}

function isCaseOption(value: unknown): value is QaCaseOption {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.key === 'string' &&
    typeof value.title === 'string' &&
    ['draft', 'active', 'retired'].includes(String(value.status));
}

function isRunRequestOption(value: unknown): value is RunRequestOption {
  return isRecord(value) &&
    typeof value.name === 'string' &&
    value.method === 'GET' &&
    typeof value.fingerprint === 'string' &&
    /^[a-f0-9]{64}$/.test(value.fingerprint) &&
    typeof value.status === 'string' &&
    (value.statusCode === null || Number.isSafeInteger(value.statusCode));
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
        : 'No se pudo vincular la ejecución.'
    );
  }
  return data;
}

export default function PostmanProjectLink({
  historyExecutionId
}: {
  historyExecutionId?: string;
}) {
  const [projects, setProjects] = useState<QaProjectOption[]>([]);
  const [cases, setCases] = useState<QaCaseOption[]>([]);
  const [projectId, setProjectId] = useState('');
  const [runRequests, setRunRequests] = useState<RunRequestOption[]>([]);
  const [requestCaseIds, setRequestCaseIds] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [runLabel, setRunLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [linked, setLinked] = useState(false);

  useEffect(() => {
    let active = true;
    if (!historyExecutionId) {
      setLoading(false);
      return () => { active = false; };
    }
    requestJson(
      `/api/postman/history/${historyExecutionId}`,
      'postman-history-read'
    ).then(data => {
      if (!isRecord(data) ||
          typeof data.collectionName !== 'string' ||
          typeof data.executedAt !== 'string' ||
          !Number.isFinite(Date.parse(data.executedAt)) ||
          !Array.isArray(data.requestResults) ||
          !data.requestResults.every(isRunRequestOption)) {
        throw new Error('Los datos de la ejecución Postman no cumplen el esquema esperado.');
      }
      if (active) {
        const date = new Intl.DateTimeFormat('es', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          timeZoneName: 'short'
        }).format(new Date(data.executedAt));
        setRunLabel(`${data.collectionName} · ${date}`);
        setRunRequests(data.requestResults);
      }
    }).catch(loadError => {
      if (active) {
        setRunLabel('Ejecución Postman local (nombre no disponible)');
        setError(loadError instanceof Error
          ? loadError.message
          : 'No se pudo leer el nombre de la ejecución Postman.');
      }
    });
    requestJson('/api/qa/projects', 'qa-project-read')
      .then(data => {
        if (
          !isRecord(data) ||
          !Array.isArray(data.projects) ||
          !data.projects.every(isProjectOption)
        ) {
          throw new Error('El listado de proyectos no cumple el esquema esperado.');
        }
        if (active) {
          setProjects(data.projects
            .filter(item => item.state === 'active'));
        }
      })
      .catch(loadError => {
        if (active) {
          setError(loadError instanceof Error
            ? loadError.message
            : 'No se pudieron leer los proyectos.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [historyExecutionId]);

  useEffect(() => {
    let active = true;
    setCases([]);
    setRequestCaseIds({});
    setError('');
    if (!projectId) return () => { active = false; };
    requestJson(`/api/qa/projects/${projectId}/cases`, 'qa-domain-read')
      .then(data => {
        if (
          !isRecord(data) ||
          !Array.isArray(data.cases) ||
          !data.cases.every(isCaseOption)
        ) {
          throw new Error('Los casos del proyecto no cumplen el esquema esperado.');
        }
        if (active) {
          setCases(data.cases
            .filter(item => item.status === 'active'));
        }
      })
      .catch(loadError => {
        if (active) {
          setError(loadError instanceof Error
            ? loadError.message
            : 'No se pudieron leer los casos.');
        }
      });
    return () => { active = false; };
  }, [projectId]);

  async function linkRun() {
    const requestMappings = runRequests.flatMap((item, index) => {
      const testCaseIds = requestCaseIds[String(index)] ?? [];
      return testCaseIds.length > 0
        ? [{ requestIndex: index, fingerprint: item.fingerprint, testCaseIds }]
        : [];
    });
    const testCaseIds = [...new Set(requestMappings.flatMap(item => item.testCaseIds))];
    if (!historyExecutionId || !projectId || requestMappings.length === 0 || saving || linked) return;
    setSaving(true);
    setError('');
    try {
      await requestJson(
        `/api/qa/projects/${projectId}/api-runs`,
        'qa-api-run-link',
        'POST',
        { historyExecutionId, testCaseIds, requestMappings }
      );
      setLinked(true);
    } catch (linkError) {
      setError(linkError instanceof Error
        ? linkError.message
        : 'No se pudo vincular la ejecución.');
    } finally {
      setSaving(false);
    }
  }

  if (!historyExecutionId) return null;

  return (
    <section className="qa-postman-link" aria-labelledby="postman-link-title">
      <h4 id="postman-link-title"><Link2 size={15} /> Asociar ejecución a proyecto</h4>
      {runLabel && <p className="qa-postman-run-name"><strong>Ejecución:</strong> {runLabel}</p>}
      {loading ? (
        <p role="status">Cargando proyectos locales…</p>
      ) : projects.length === 0 ? (
        <p>No hay proyectos activos disponibles para asociar esta ejecución.</p>
      ) : (
        <div className="qa-postman-link-fields">
          <label>
            Proyecto
            <select
              value={projectId}
              onChange={event => {
                setProjectId(event.target.value);
                setError('');
              }}
            >
              <option value="">Selecciona un proyecto</option>
              {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </label>
          {runRequests.length === 0 ? (
            <p>No hay resultados individuales de solicitudes disponibles para asociar.</p>
          ) : runRequests.map((item, index) => (
            <article className="qa-postman-request-mapping" key={`${index}-${item.fingerprint}`}>
              <p>
                <strong>{index + 1}. {item.name}</strong>
                <span>{item.status} · HTTP {item.statusCode ?? 'sin respuesta'}</span>
              </p>
              <SelectionChecklist
                legend="Casos que esta solicitud verifica"
                options={cases.map(testCase => ({
                  value: testCase.id,
                  label: `${testCase.key} · ${testCase.title}`
                }))}
                selected={requestCaseIds[String(index)] ?? []}
                onChange={value => setRequestCaseIds(current => ({
                  ...current,
                  [String(index)]: value
                }))}
                disabled={!projectId || linked}
                emptyMessage={projectId
                  ? 'El proyecto no tiene casos activos disponibles.'
                  : 'Selecciona un proyecto para consultar sus casos.'}
              />
            </article>
          ))}
          <button
            type="button"
            className="qa-secondary-button"
            disabled={!projectId || !runRequests.some((_, index) =>
              (requestCaseIds[String(index)] ?? []).length > 0
            ) || saving || linked}
            onClick={() => void linkRun()}
          >
            <Link2 size={14} /> {saving ? 'Vinculando…' : linked ? 'Resultados vinculados' : 'Vincular resultados seleccionados'}
          </button>
        </div>
      )}
      {error && <p className="qa-error" role="alert">{error}</p>}
      {linked && <p className="qa-notice" role="status">Cada resultado se vinculó únicamente a los casos seleccionados para esa solicitud.</p>}
    </section>
  );
}
