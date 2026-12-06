import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Archive, FolderPlus, Pencil, ShieldCheck } from 'lucide-react';
import ProjectQaModules, { type QaSection } from './ProjectQaModules';

interface QaProject {
  id: string;
  name: string;
  organization: string;
  description: string;
  qaLead: string;
  environment: string;
  softwareVersion: string;
  cycle: string;
  createdAt: string;
  updatedAt: string;
  state: 'active' | 'archived';
  archivedAt: string | null;
}

type ProjectFields = Pick<
  QaProject,
  'name' | 'organization' | 'description' | 'qaLead' |
  'environment' | 'softwareVersion' | 'cycle'
>;

const fieldLabels: Array<[keyof ProjectFields, string, string]> = [
  ['name', 'Nombre del proyecto', 'Ej.: Plataforma de reservas'],
  ['organization', 'Organización', 'Ej.: Equipo QA interno'],
  ['qaLead', 'Responsable QA', 'Nombre o rol local'],
  ['environment', 'Ambiente', 'Ej.: Local, QA, staging'],
  ['softwareVersion', 'Versión del software', 'Ej.: 1.0.0'],
  ['cycle', 'Sprint o ciclo', 'Ej.: Sprint 4'],
  ['description', 'Descripción', 'Objetivo y alcance general']
];

const blankProject: ProjectFields = {
  name: '',
  organization: '',
  description: '',
  qaLead: '',
  environment: '',
  softwareVersion: '',
  cycle: ''
};

function isProject(value: unknown): value is QaProject {
  if (!value || typeof value !== 'object') return false;
  const project = value as Record<string, unknown>;
  return typeof project.id === 'string' &&
    typeof project.name === 'string' &&
    typeof project.organization === 'string' &&
    typeof project.description === 'string' &&
    typeof project.qaLead === 'string' &&
    typeof project.environment === 'string' &&
    typeof project.softwareVersion === 'string' &&
    typeof project.cycle === 'string' &&
    typeof project.createdAt === 'string' &&
    typeof project.updatedAt === 'string' &&
    ['active', 'archived'].includes(String(project.state)) &&
    (project.archivedAt === null || typeof project.archivedAt === 'string');
}

async function requestJson(
  path: string,
  action: string,
  method = 'GET',
  body?: ProjectFields
): Promise<unknown> {
  const response = await fetch(path, {
    method,
    headers: {
      'x-testpilot-action': action,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error('El servidor devolvió una respuesta inválida.');
  }
  if (!response.ok) {
    const message = data && typeof data === 'object' &&
      'error' in data && typeof data.error === 'string'
      ? data.error
      : 'No se pudo completar la operación del proyecto.';
    throw new Error(message);
  }
  return data;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('es', {
    dateStyle: 'medium'
  }).format(new Date(value));
}

export default function ProjectsWorkspace({
  selectedProjectId,
  onSelectProject,
  selectedSection,
  onSectionChange,
  createRequest
}: {
  selectedProjectId: string;
  onSelectProject: (projectId: string) => void;
  selectedSection: QaSection;
  onSectionChange: (section: QaSection) => void;
  createRequest: number;
}) {
  const [projects, setProjects] = useState<QaProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [fields, setFields] = useState<ProjectFields>(blankProject);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const selectedProjectIdRef = useRef(selectedProjectId);

  useEffect(() => {
    selectedProjectIdRef.current = selectedProjectId;
  }, [selectedProjectId]);

  function selectProject(projectId: string) {
    selectedProjectIdRef.current = projectId;
    onSelectProject(projectId);
  }

  const selectedProject = useMemo(
    () => projects.find(project => project.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );
  const activeCount = projects.filter(project => project.state === 'active').length;
  const archivedCount = projects.length - activeCount;

  async function loadProjects() {
    setLoading(true);
    setError('');
    try {
      const data = await requestJson('/api/qa/projects', 'qa-project-read');
      if (!data || typeof data !== 'object' || !('projects' in data) ||
          !Array.isArray(data.projects) || !data.projects.every(isProject)) {
        throw new Error('El servidor devolvió un listado de proyectos inválido.');
      }
      const nextProjects = data.projects;
      setProjects(nextProjects);
      selectProject(
        nextProjects.some(project =>
          project.id === selectedProjectIdRef.current && project.state === 'active'
        )
          ? selectedProjectIdRef.current
          : nextProjects.find(project => project.state === 'active')?.id ?? ''
      );
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'No se pudieron leer los proyectos.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadProjects();
  }, []);

  useEffect(() => {
    if (createRequest > 0) openCreate();
  }, [createRequest]);

  function openCreate() {
    setEditingId('');
    setFields(blankProject);
    setDialogOpen(true);
  }

  function openEdit(project: QaProject) {
    setEditingId(project.id);
    setFields({
      name: project.name,
      organization: project.organization,
      description: project.description,
      qaLead: project.qaLead,
      environment: project.environment,
      softwareVersion: project.softwareVersion,
      cycle: project.cycle
    });
    setDialogOpen(true);
  }

  async function saveProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const data = await requestJson(
        editingId ? `/api/qa/projects/${editingId}` : '/api/qa/projects',
        editingId ? 'qa-project-update' : 'qa-project-create',
        editingId ? 'PATCH' : 'POST',
        fields
      );
      if (!data || typeof data !== 'object' || !('project' in data)) {
        throw new Error('El servidor devolvió un proyecto inválido.');
      }
      const saved = data.project;
      if (!isProject(saved)) {
        throw new Error('El servidor devolvió un proyecto inválido.');
      }
      setProjects(current => editingId
        ? current.map(project => project.id === saved.id ? saved : project)
        : [saved, ...current]);
      selectProject(saved.id);
      setDialogOpen(false);
      setNotice(editingId ? 'Proyecto actualizado.' : 'Proyecto creado localmente.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'No se pudo guardar el proyecto.');
    } finally {
      setSaving(false);
    }
  }

  async function archiveSelected() {
    if (!selectedProject || selectedProject.state !== 'active') return;
    if (!window.confirm(`¿Archivar «${selectedProject.name}»? El proyecto se conservará y no se eliminarán datos.`)) {
      return;
    }
    setError('');
    try {
      const data = await requestJson(
        `/api/qa/projects/${selectedProject.id}/archive`,
        'qa-project-archive',
        'POST'
      );
      if (!data || typeof data !== 'object' || !('project' in data)) {
        throw new Error('El servidor devolvió un proyecto inválido.');
      }
      const archived = data.project;
      if (!isProject(archived)) {
        throw new Error('El servidor devolvió un proyecto inválido.');
      }
      setProjects(current => current.map(project =>
        project.id === archived.id ? archived : project
      ));
      selectProject(projects.find(project =>
        project.id !== selectedProject.id && project.state === 'active'
      )?.id ?? '');
      setNotice('Proyecto archivado. Sus datos se conservaron.');
    } catch (archiveError) {
      setError(archiveError instanceof Error ? archiveError.message : 'No se pudo archivar el proyecto.');
    }
  }

  return (
    <section className="content qa-projects" aria-labelledby="projects-title">
      <div className="heading">
        <div>
          <div className="eyebrow"><span /> GESTIÓN LOCAL</div>
          <h1 id="projects-title">Proyectos QA</h1>
          <p>Organiza ciclos de validación sin eliminar información al archivar.</p>
        </div>
        <button className="primary" type="button" onClick={openCreate}>
          <FolderPlus size={16} /> Crear proyecto
        </button>
      </div>

      <div className="qa-project-stats" aria-label="Resumen de proyectos">
        <div><span>Proyectos activos</span><strong>{activeCount}</strong></div>
        <div><span>Archivados</span><strong>{archivedCount}</strong></div>
        <div><span>Almacenamiento</span><strong>Local</strong></div>
      </div>

      {error && <p className="qa-error" role="alert">{error}</p>}
      {notice && <p className="qa-notice" role="status">{notice}</p>}

      {loading ? (
        <div className="qa-empty" role="status">Cargando proyectos locales…</div>
      ) : projects.length === 0 ? (
        <div className="qa-empty">
          <FolderPlus size={30} />
          <h2>Aún no hay proyectos</h2>
          <p>Crea un proyecto para preparar un espacio de QA local.</p>
          <button type="button" onClick={openCreate}>Crear el primer proyecto</button>
        </div>
      ) : (
        <div className="qa-project-layout">
          <section className="qa-project-list" aria-label="Listado de proyectos">
            {projects.map(project => (
              <button
                type="button"
                key={project.id}
                className={`qa-project-option ${project.id === selectedProjectId ? 'selected' : ''}`}
                aria-pressed={project.id === selectedProjectId}
                onClick={() => selectProject(project.id)}
              >
                <span className="qa-project-state">
                  {project.state === 'active' ? 'Activo' : 'Archivado'}
                </span>
                <strong>{project.name}</strong>
                <small>{project.organization} · {project.cycle}</small>
              </button>
            ))}
          </section>

          {selectedProject ? (
            <section className="panel qa-project-detail" aria-labelledby="project-detail-title">
              <div className="qa-project-detail-head">
                <div>
                  <span className="eyebrow">{selectedProject.state === 'active' ? 'PROYECTO ACTIVO' : 'PROYECTO ARCHIVADO'}</span>
                  <h2 id="project-detail-title">{selectedProject.name}</h2>
                </div>
                <span className="local-badge"><ShieldCheck size={14} /> Datos locales</span>
              </div>
              <p>{selectedProject.description}</p>
              <dl className="qa-project-metadata">
                <div><dt>Organización</dt><dd>{selectedProject.organization}</dd></div>
                <div><dt>Responsable QA</dt><dd>{selectedProject.qaLead}</dd></div>
                <div><dt>Ambiente</dt><dd>{selectedProject.environment}</dd></div>
                <div><dt>Versión</dt><dd>{selectedProject.softwareVersion}</dd></div>
                <div><dt>Ciclo</dt><dd>{selectedProject.cycle}</dd></div>
                <div><dt>Creado</dt><dd>{formatDate(selectedProject.createdAt)}</dd></div>
              </dl>
              {selectedProject.state === 'active' && (
                <div className="qa-project-actions">
                  <button type="button" onClick={() => openEdit(selectedProject)}>
                    <Pencil size={15} /> Editar metadatos
                  </button>
                  <button type="button" onClick={() => void archiveSelected()}>
                    <Archive size={15} /> Archivar
                  </button>
                </div>
              )}
              <ProjectQaModules
                projectId={selectedProject.id}
                archived={selectedProject.state === 'archived'}
                section={selectedSection}
                onSectionChange={onSectionChange}
              />
            </section>
          ) : (
            <section className="panel qa-project-detail qa-project-unselected" aria-live="polite">
              <span className="eyebrow">ESPACIO DE PROYECTO</span>
              <h2>Selecciona un proyecto para continuar</h2>
              <p>Los requisitos, defectos y evidencias se mantienen aislados dentro de cada proyecto.</p>
              <button className="primary" type="button" onClick={openCreate}>
                <FolderPlus size={16} /> Crear proyecto
              </button>
            </section>
          )}
        </div>
      )}

      <p className="qa-storage-note">
        El archivo local se mantiene fuera de la carpeta de instalación; no hay borrado automático de proyectos.
      </p>

      {dialogOpen && (
        <div className="overlay">
          <section
            className="modal qa-project-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="project-form-title"
          >
            <div className="modal-head">
              <h2 id="project-form-title">{editingId ? 'Editar proyecto' : 'Crear proyecto QA'}</h2>
              <button type="button" aria-label="Cerrar formulario" onClick={() => setDialogOpen(false)}>×</button>
            </div>
            <form onSubmit={event => void saveProject(event)}>
              {fieldLabels.map(([field, label, placeholder]) => (
                <label key={field}>
                  {label}
                  {field === 'description' ? (
                    <textarea
                      required
                      maxLength={2000}
                      value={fields[field]}
                      placeholder={placeholder}
                      onChange={event => setFields(current => ({
                        ...current,
                        [field]: event.target.value
                      }))}
                    />
                  ) : (
                    <input
                      required
                      maxLength={field === 'name' || field === 'organization' || field === 'qaLead' ? 120 : field === 'environment' ? 100 : 80}
                      value={fields[field]}
                      placeholder={placeholder}
                      onChange={event => setFields(current => ({
                        ...current,
                        [field]: event.target.value
                      }))}
                    />
                  )}
                </label>
              ))}
              {error && <p className="qa-error" role="alert">{error}</p>}
              <div className="modal-actions">
                <button type="button" disabled={saving} onClick={() => setDialogOpen(false)}>Cancelar</button>
                <button className="primary" type="submit" disabled={saving}>
                  {saving ? 'Guardando…' : 'Guardar proyecto'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}
