import { useEffect, useMemo, useState } from 'react';
import { Activity, FolderPlus, RefreshCw, ShieldCheck } from 'lucide-react';

interface ProjectSummary {
  id: string;
  name: string;
  state: 'active' | 'archived';
}

interface ProjectMetrics {
  projectId: string;
  requirements: number;
  approvedRequirements: number;
  activeCases: number;
  coveredRequirements: number;
  executedCases: number;
  pendingCases: number;
  passedCases: number;
  failedCases: number;
  blockedCases: number;
  openDefects: number;
  apiRunLinks: number;
}

interface ProjectOverviewData {
  project: ProjectSummary;
  metrics: ProjectMetrics;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isProjectSummary(value: unknown): value is ProjectSummary {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    (value.state === 'active' || value.state === 'archived');
}

function isProjectMetrics(value: unknown): value is ProjectMetrics {
  const numericFields = [
    'requirements',
    'approvedRequirements',
    'activeCases',
    'coveredRequirements',
    'executedCases',
    'pendingCases',
    'passedCases',
    'failedCases',
    'blockedCases',
    'openDefects',
    'apiRunLinks'
  ];
  return isRecord(value) &&
    typeof value.projectId === 'string' &&
    numericFields.every(field =>
      Number.isSafeInteger(value[field]) && Number(value[field]) >= 0
    );
}

async function requestJson(path: string, action: string): Promise<unknown> {
  const response = await fetch(path, {
    headers: { 'X-TestPilot-Action': action }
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
      : 'No se pudo cargar el Overview.');
  }
  return data;
}

export default function ProjectOverviewWorkspace({
  selectedProjectId,
  onOpenProject,
  onCreateProject
}: {
  selectedProjectId: string;
  onOpenProject: (projectId: string) => void;
  onCreateProject: () => void;
}) {
  const [data, setData] = useState<ProjectOverviewData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadOverview() {
    setLoading(true);
    setError('');
    try {
      const projectsResponse = await requestJson('/api/qa/projects', 'qa-project-read');
      if (
        !isRecord(projectsResponse) ||
        !Array.isArray(projectsResponse.projects) ||
        !projectsResponse.projects.every(isProjectSummary)
      ) {
        throw new Error('El servidor devolvió un listado de proyectos inválido.');
      }
      const projects = projectsResponse.projects;
      const overview = await Promise.all(projects.map(async project => {
        const dashboardResponse = await requestJson(
          `/api/qa/projects/${project.id}/dashboard`,
          'qa-domain-read'
        );
        if (!isProjectMetrics(dashboardResponse) ||
            dashboardResponse.projectId !== project.id) {
          throw new Error('El servidor devolvió indicadores de proyecto inválidos.');
        }
        return { project, metrics: dashboardResponse };
      }));
      setData(overview);
    } catch (loadError) {
      setError(loadError instanceof Error
        ? loadError.message
        : 'No se pudo cargar el Overview.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOverview();
  }, []);

  const totals = useMemo(() => data.reduce((result, item) => ({
    requirements: result.requirements + item.metrics.requirements,
    approvedRequirements: result.approvedRequirements + item.metrics.approvedRequirements,
    activeCases: result.activeCases + item.metrics.activeCases,
    executedCases: result.executedCases + item.metrics.executedCases,
    passedCases: result.passedCases + item.metrics.passedCases,
    failedCases: result.failedCases + item.metrics.failedCases,
    blockedCases: result.blockedCases + item.metrics.blockedCases,
    openDefects: result.openDefects + item.metrics.openDefects,
    apiRunLinks: result.apiRunLinks + item.metrics.apiRunLinks
  }), {
    requirements: 0,
    approvedRequirements: 0,
    activeCases: 0,
    executedCases: 0,
    passedCases: 0,
    failedCases: 0,
    blockedCases: 0,
    openDefects: 0,
    apiRunLinks: 0
  }), [data]);

  return (
    <section className="content tp-overview" aria-labelledby="overview-title">
      <div className="heading">
        <div>
          <div className="eyebrow"><span /> PORTAFOLIO QA LOCAL</div>
          <h1 id="overview-title">Overview</h1>
          <p>Indicadores calculados desde los registros locales de cada proyecto.</p>
        </div>
        <button type="button" className="qa-secondary-button" onClick={() => void loadOverview()} disabled={loading}>
          <RefreshCw size={15} /> Actualizar
        </button>
      </div>

      {error && <p className="qa-error" role="alert">{error}</p>}

      {loading ? (
        <div className="qa-empty" role="status">Cargando indicadores de proyectos…</div>
      ) : data.length === 0 ? (
        <div className="qa-empty tp-overview-empty">
          <FolderPlus size={30} />
          <h2>Aún no hay proyectos QA</h2>
          <p>Crea un proyecto para registrar requisitos, ejecuciones y defectos.</p>
          <button type="button" className="primary" onClick={onCreateProject}>
            Crear proyecto
          </button>
        </div>
      ) : (
        <>
          <div className="qa-project-stats tp-overview-stats" aria-label="Indicadores globales QA">
            <div><span>Proyectos</span><strong>{data.length}</strong></div>
            <div><span>Requisitos aprobados</span><strong>{totals.approvedRequirements}/{totals.requirements}</strong></div>
            <div><span>Casos ejecutados</span><strong>{totals.executedCases}/{totals.activeCases}</strong></div>
            <div><span>Casos aprobados</span><strong className="positive">{totals.passedCases}</strong></div>
            <div><span>Fallidos / bloqueados</span><strong className="negative">{totals.failedCases} / {totals.blockedCases}</strong></div>
            <div><span>Defectos abiertos</span><strong>{totals.openDefects}</strong></div>
            <div><span>Ejecuciones API vinculadas</span><strong>{totals.apiRunLinks}</strong></div>
          </div>

          <section className="tp-overview-projects" aria-labelledby="overview-projects-title">
            <div className="qa-domain-heading">
              <div>
                <h2 id="overview-projects-title"><Activity size={18} /> Proyectos y cobertura</h2>
                <p>Incluye proyectos activos y archivados; cada tarjeta consulta su dashboard de forma independiente.</p>
              </div>
            </div>
            <div className="tp-overview-project-list">
              {data.map(({ project, metrics }) => (
                <article className="tp-overview-project" key={project.id}>
                  <div className="tp-overview-project-title">
                    <div>
                      <span className={`qa-state ${project.state}`}>
                        {project.state === 'active' ? 'Activo' : 'Archivado'}
                      </span>
                      <h3>{project.name}</h3>
                    </div>
                    <ShieldCheck size={18} aria-hidden="true" />
                  </div>
                  <dl>
                    <div><dt>Requisitos</dt><dd>{metrics.requirements}</dd></div>
                    <div><dt>Casos activos</dt><dd>{metrics.activeCases}</dd></div>
                    <div><dt>Casos pendientes</dt><dd>{metrics.pendingCases}</dd></div>
                    <div><dt>Defectos abiertos</dt><dd>{metrics.openDefects}</dd></div>
                  </dl>
                  <button
                    type="button"
                    className={selectedProjectId === project.id ? 'primary' : 'qa-secondary-button'}
                    onClick={() => onOpenProject(project.id)}
                  >
                    {selectedProjectId === project.id ? 'Abrir proyecto activo' : 'Seleccionar proyecto'}
                  </button>
                </article>
              ))}
            </div>
          </section>
        </>
      )}
    </section>
  );
}
