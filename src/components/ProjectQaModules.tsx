import { GenerationProfiles, useGenerationProfile } from './GenerationProfiles';
import { findGenerationProfile, type GenerationProfileId } from '../../shared/generation-profiles.mjs';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Bug,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  Link2,
  Plus,
  RefreshCw,
  Sparkles,
  X
} from 'lucide-react';
import { generateTestPlan, type GenerationProgress } from '../generation.mjs';
import type { Coverage, TestCase as GeneratedTestCase } from '../plan';
import ProjectEvidenceWorkspace from './ProjectEvidenceWorkspace';
import ProjectReportsWorkspace from './ProjectReportsWorkspace';
import SelectionChecklist from './SelectionChecklist';

type Priority = 'low' | 'medium' | 'high' | 'critical';
export type QaSection = 'overview' | 'requirements' | 'cases' | 'defects' | 'traceability' | 'evidences' | 'reports';
type Modal = 'requirement' | 'case' | 'execution' | 'defect' | null;

interface Requirement {
  id: string;
  key: string;
  title: string;
  description: string;
  priority: Priority;
  status: 'draft' | 'approved' | 'retired';
  acceptanceCriteria: string[];
  createdAt: string;
  updatedAt: string;
}

interface TestCase {
  id: string;
  key: string;
  title: string;
  preconditions: string;
  steps: string[];
  expected: string;
  priority: Priority;
  kind: string;
  requirementIds: string[];
  status: 'draft' | 'active' | 'retired';
  createdAt: string;
  updatedAt: string;
}

interface ManualExecution {
  id: string;
  testCaseId: string;
  outcome: 'passed' | 'failed' | 'blocked';
  actualResult: string;
  notes: string;
  executedBy: string;
  executedAt: string;
  retestOfRunId: string | null;
}

interface Defect {
  id: string;
  key: string;
  title: string;
  description: string;
  reproductionSteps?: string;
  expectedResult?: string;
  observedResult?: string;
  severity: Priority;
  priority: Priority;
  status: 'open' | 'in-progress' | 'fixed' | 'retest' | 'closed' | 'rejected';
  requirementIds: string[];
  testCaseIds: string[];
  createdAt: string;
  updatedAt: string;
}

interface Dashboard {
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

interface TraceRow {
  requirement: Requirement;
  testCases: TestCase[];
  defects: Defect[];
}

interface DomainData {
  requirements: Requirement[];
  testCases: TestCase[];
  manualExecutions: ManualExecution[];
  defects: Defect[];
  traceability: TraceRow[];
  unlinkedCases: TestCase[];
  dashboard: Dashboard;
}

interface FormValues {
  title: string;
  description: string;
  reproductionSteps: string;
  expectedResult: string;
  observedResult: string;
  priority: Priority;
  acceptanceCriteria: string;
  requirementIds: string[];
  preconditions: string;
  steps: string;
  expected: string;
  kind: string;
  requirementStatus: Requirement['status'];
  caseStatus: TestCase['status'];
  severity: Priority;
  testCaseIds: string[];
  defectStatus: Defect['status'];
  outcome: ManualExecution['outcome'];
  actualResult: string;
  notes: string;
  executedBy: string;
  retestOfRunId: string;
}

const emptyForm: FormValues = {
  title: '',
  description: '',
  reproductionSteps: '',
  expectedResult: '',
  observedResult: '',
  priority: 'medium',
  acceptanceCriteria: '',
  requirementIds: [],
  preconditions: '',
  steps: '',
  expected: '',
  kind: 'positive',
  requirementStatus: 'draft',
  caseStatus: 'active',
  severity: 'medium',
  testCaseIds: [],
  defectStatus: 'open',
  outcome: 'passed',
  actualResult: '',
  notes: '',
  executedBy: '',
  retestOfRunId: ''
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

function isPriority(value: unknown): value is Priority {
  return ['low', 'medium', 'high', 'critical'].includes(String(value));
}

function isRequirement(value: unknown): value is Requirement {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.key === 'string' &&
    typeof value.title === 'string' &&
    typeof value.description === 'string' &&
    isPriority(value.priority) &&
    ['draft', 'approved', 'retired'].includes(String(value.status)) &&
    isStringArray(value.acceptanceCriteria) &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string';
}

function isTestCase(value: unknown): value is TestCase {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.key === 'string' &&
    typeof value.title === 'string' &&
    typeof value.preconditions === 'string' &&
    isStringArray(value.steps) &&
    typeof value.expected === 'string' &&
    isPriority(value.priority) &&
    typeof value.kind === 'string' &&
    isStringArray(value.requirementIds) &&
    ['draft', 'active', 'retired'].includes(String(value.status)) &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string';
}

function isManualExecution(value: unknown): value is ManualExecution {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.testCaseId === 'string' &&
    ['passed', 'failed', 'blocked'].includes(String(value.outcome)) &&
    typeof value.actualResult === 'string' &&
    typeof value.notes === 'string' &&
    typeof value.executedBy === 'string' &&
    typeof value.executedAt === 'string' &&
    (value.retestOfRunId === null || typeof value.retestOfRunId === 'string');
}

function isDefect(value: unknown): value is Defect {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.key === 'string' &&
    typeof value.title === 'string' &&
    typeof value.description === 'string' &&
    (value.reproductionSteps === undefined || typeof value.reproductionSteps === 'string') &&
    (value.expectedResult === undefined || typeof value.expectedResult === 'string') &&
    (value.observedResult === undefined || typeof value.observedResult === 'string') &&
    isPriority(value.severity) &&
    isPriority(value.priority) &&
    ['open', 'in-progress', 'fixed', 'retest', 'closed', 'rejected'].includes(String(value.status)) &&
    isStringArray(value.requirementIds) &&
    isStringArray(value.testCaseIds) &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string';
}

function isDashboard(value: unknown): value is Dashboard {
  return isRecord(value) &&
    [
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
    ].every(key => Number.isSafeInteger(value[key]) && Number(value[key]) >= 0);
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
        : 'No se pudo completar la operación QA.'
    );
  }
  return data;
}

function listFrom<T>(
  value: unknown,
  key: string,
  guard: (item: unknown) => item is T
): T[] {
  if (!isRecord(value) || !Array.isArray(value[key]) || !value[key].every(guard)) {
    throw new Error('El servidor devolvió registros QA con un formato inválido.');
  }
  return value[key];
}

function lines(value: string) {
  return value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('es', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short'
  }).format(new Date(value));
}

const priorityLabels: Record<Priority, string> = {
  low: 'Baja',
  medium: 'Media',
  high: 'Alta',
  critical: 'Crítica'
};

const stateLabels: Record<string, string> = {
  draft: 'Borrador',
  approved: 'Aprobado',
  retired: 'Retirado',
  active: 'Activo',
  passed: 'Aprobado',
  failed: 'Fallido',
  blocked: 'Bloqueado',
  open: 'Abierto',
  'in-progress': 'En curso',
  fixed: 'Corregido',
  retest: 'Pendiente de retesting',
  closed: 'Cerrado',
  rejected: 'Rechazado'
};

const kindLabels: Record<string, string> = {
  positive: 'Positivo',
  negative: 'Negativo',
  boundary: 'Límite',
  security: 'Seguridad',
  regression: 'Regresión'
};

function stateLabel(value: string) {
  return stateLabels[value] ?? value;
}

const sectionLabels: Array<[QaSection, string]> = [
  ['overview', 'Resumen'],
  ['requirements', 'Requisitos'],
  ['cases', 'Casos manuales'],
  ['defects', 'Defectos'],
  ['traceability', 'Trazabilidad'],
  ['evidences', 'Evidencias'],
  ['reports', 'Informes QA']
];

export default function ProjectQaModules({
  projectId,
  archived,
  section,
  onSectionChange
}: {
  projectId: string;
  archived: boolean;
  section: QaSection;
  onSectionChange: (section: QaSection) => void;
}) {
  const [data, setData] = useState<DomainData>({
    requirements: [],
    testCases: [],
    manualExecutions: [],
    defects: [],
    traceability: [],
    unlinkedCases: [],
    dashboard: {
      requirements: 0,
      approvedRequirements: 0,
      activeCases: 0,
      coveredRequirements: 0,
      executedCases: 0,
      pendingCases: 0,
      passedCases: 0,
      failedCases: 0,
      blockedCases: 0,
      openDefects: 0,
      apiRunLinks: 0
    }
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState<Modal>(null);
  const [editingId, setEditingId] = useState('');
  const [executionCaseId, setExecutionCaseId] = useState('');
  const [form, setForm] = useState<FormValues>(emptyForm);
  const profileState = useGenerationProfile(section === 'requirements' && !archived);
  const [generatingRequirementId, setGeneratingRequirementId] = useState('');
  const [generatedDraft, setGeneratedDraft] = useState<{
    requirement: Requirement;
    cases: GeneratedTestCase[];
    assumptions: string[];
    clarifications: string[];
    model: string;
    profile?: GenerationProfileId;
    coverage?: Coverage;
  } | null>(null);
  const [selectedGeneratedIds, setSelectedGeneratedIds] = useState<string[]>([]);
  const [generatedError, setGeneratedError] = useState('');
  const [generationProgress, setGenerationProgress] = useState<GenerationProgress | null>(null);
  const [generationElapsed, setGenerationElapsed] = useState(0);
  const generationController = useRef<AbortController | null>(null);
  const loadGeneration = useRef(0);

  async function loadDomain(targetProjectId = projectId) {
    const generation = ++loadGeneration.current;
    setLoading(true);
    setError('');
    try {
      const root = `/api/qa/projects/${targetProjectId}`;
      const requirementsData = await requestJson(`${root}/requirements`, 'qa-domain-read');
      const casesData = await requestJson(`${root}/cases`, 'qa-domain-read');
      const runsData = await requestJson(`${root}/manual-executions`, 'qa-domain-read');
      const defectsData = await requestJson(`${root}/defects`, 'qa-domain-read');
      const traceData = await requestJson(`${root}/traceability`, 'qa-domain-read');
      const dashboardData = await requestJson(`${root}/dashboard`, 'qa-domain-read');
      const requirements = listFrom(requirementsData, 'requirements', isRequirement);
      const testCases = listFrom(casesData, 'cases', isTestCase);
      const manualExecutions = listFrom(runsData, 'manualExecutions', isManualExecution);
      const defects = listFrom(defectsData, 'defects', isDefect);
      if (
        !isRecord(traceData) ||
        !Array.isArray(traceData.requirements) ||
        !traceData.requirements.every(item =>
          isRecord(item) &&
          isRequirement(item.requirement) &&
          Array.isArray(item.testCases) &&
          item.testCases.every(isTestCase) &&
          Array.isArray(item.defects) &&
          item.defects.every(isDefect)
        ) ||
        !Array.isArray(traceData.unlinkedCases) ||
        !traceData.unlinkedCases.every(isTestCase) ||
        !isDashboard(dashboardData)
      ) {
        throw new Error('El servidor devolvió métricas o trazabilidad inválidas.');
      }
      if (generation !== loadGeneration.current) return;
      setData({
        requirements,
        testCases,
        manualExecutions,
        defects,
        traceability: traceData.requirements.map(item => ({
          requirement: item.requirement as Requirement,
          testCases: item.testCases as TestCase[],
          defects: item.defects as Defect[]
        })),
        unlinkedCases: traceData.unlinkedCases,
        dashboard: dashboardData
      });
    } catch (loadError) {
      if (generation !== loadGeneration.current) return;
      setData({
        requirements: [],
        testCases: [],
        manualExecutions: [],
        defects: [],
        traceability: [],
        unlinkedCases: [],
        dashboard: {
          requirements: 0,
          approvedRequirements: 0,
          activeCases: 0,
          coveredRequirements: 0,
          executedCases: 0,
          pendingCases: 0,
          passedCases: 0,
          failedCases: 0,
          blockedCases: 0,
          openDefects: 0,
          apiRunLinks: 0
        }
      });
      setError(loadError instanceof Error
        ? loadError.message
        : 'No se pudieron leer los datos QA del proyecto.');
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }

  useEffect(() => {
    void loadDomain(projectId);
  }, [projectId, section]);

  function setField<Key extends keyof FormValues>(key: Key, value: FormValues[Key]) {
    setForm(current => ({ ...current, [key]: value }));
  }

  function openCreate(target: Exclude<Modal, null>, caseId = '') {
    setEditingId('');
    setExecutionCaseId(caseId);
    setForm({
      ...emptyForm,
      requirementIds: [],
      executedBy: 'QA',
      retestOfRunId: target === 'execution'
        ? latestExecution(caseId)?.id ?? ''
        : ''
    });
    setModal(target);
    setError('');
  }

  function openEdit(target: 'requirement' | 'case' | 'defect', id: string) {
    const record = target === 'requirement'
      ? data.requirements.find(item => item.id === id)
      : target === 'case'
        ? data.testCases.find(item => item.id === id)
        : data.defects.find(item => item.id === id);
    if (!record) return;
    setEditingId(id);
    setForm({
      ...emptyForm,
      title: record.title,
      description: 'description' in record ? record.description : '',
      reproductionSteps: 'reproductionSteps' in record ? record.reproductionSteps ?? '' : '',
      expectedResult: 'expectedResult' in record ? record.expectedResult ?? '' : '',
      observedResult: 'observedResult' in record ? record.observedResult ?? '' : '',
      priority: record.priority,
      acceptanceCriteria: 'acceptanceCriteria' in record ? record.acceptanceCriteria.join('\n') : '',
      requirementIds: 'requirementIds' in record ? record.requirementIds : [],
      preconditions: 'preconditions' in record ? record.preconditions : '',
      steps: 'steps' in record ? record.steps.join('\n') : '',
      expected: 'expected' in record ? record.expected : '',
      kind: 'kind' in record ? record.kind : 'positive',
      requirementStatus: 'acceptanceCriteria' in record ? record.status : 'draft',
      caseStatus: 'steps' in record ? record.status : 'active',
      severity: 'severity' in record ? record.severity : 'medium',
      testCaseIds: 'testCaseIds' in record ? record.testCaseIds : [],
      defectStatus: 'severity' in record ? record.status : 'open'
    });
    setModal(target);
    setError('');
  }

  async function saveRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modal || saving) return;
    setSaving(true);
    setError('');
    try {
      const root = `/api/qa/projects/${projectId}`;
      let path = root;
      let action = '';
      let body: Record<string, unknown>;
      let method = editingId ? 'PATCH' : 'POST';

      if (modal === 'requirement') {
        path += `/requirements${editingId ? `/${editingId}` : ''}`;
        action = editingId ? 'qa-domain-update' : 'qa-requirements-create';
        body = {
          title: form.title,
          description: form.description,
          priority: form.priority,
          acceptanceCriteria: lines(form.acceptanceCriteria),
          ...(editingId ? { status: form.requirementStatus } : {})
        };
      } else if (modal === 'case') {
        path += `/cases${editingId ? `/${editingId}` : ''}`;
        action = editingId ? 'qa-domain-update' : 'qa-cases-create';
        body = {
          title: form.title,
          preconditions: form.preconditions,
          steps: lines(form.steps),
          expected: form.expected,
          priority: form.priority,
          kind: form.kind,
          requirementIds: form.requirementIds,
          ...(editingId ? { status: form.caseStatus } : {})
        };
      } else if (modal === 'defect') {
        path += `/defects${editingId ? `/${editingId}` : ''}`;
        action = editingId ? 'qa-domain-update' : 'qa-defects-create';
        body = {
          title: form.title,
          description: form.description,
          reproductionSteps: form.reproductionSteps,
          expectedResult: form.expectedResult,
          observedResult: form.observedResult,
          severity: form.severity,
          priority: form.priority,
          requirementIds: form.requirementIds,
          testCaseIds: form.testCaseIds,
          ...(editingId ? { status: form.defectStatus } : {})
        };
      } else {
        path += `/cases/${executionCaseId}/executions`;
        action = 'qa-manual-execution-create';
        method = 'POST';
        body = {
          outcome: form.outcome,
          actualResult: form.actualResult,
          notes: form.notes,
          executedBy: form.executedBy,
          retestOfRunId: form.retestOfRunId || null
        };
      }

      await requestJson(path, action, method, body);
      setModal(null);
      setNotice(editingId ? 'Registro QA actualizado.' : 'Registro QA guardado.');
      await loadDomain(projectId);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'No se pudo guardar el registro QA.');
    } finally {
      setSaving(false);
    }
  }

  async function updateDefectStatus(defect: Defect, status: Defect['status']) {
    setError('');
    try {
      await requestJson(
        `/api/qa/projects/${projectId}/defects/${defect.id}`,
        'qa-domain-update',
        'PATCH',
        { status }
      );
      await loadDomain(projectId);
      setNotice(`${defect.key}: estado actualizado.`);
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'No se pudo actualizar el defecto.');
    }
  }

  useEffect(() => {
    if (!generatingRequirementId) return;
    const started = Date.now();
    setGenerationElapsed(0);
    const interval = window.setInterval(() =>
      setGenerationElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(interval);
  }, [generatingRequirementId]);

  useEffect(() => () => generationController.current?.abort(), []);

  async function generateCasesForRequirement(requirement: Requirement) {
    if (generatingRequirementId || archived || !profileState.ready) return;
    const controller = new AbortController();
    generationController.current = controller;
    setGenerationProgress({ phase: 'generating', completedBatches: 0, totalBatches: 0, casesGenerated: 0 });
    setGeneratingRequirementId(requirement.id);
    setGeneratedError('');
    setError('');
    try {
      const source = [
        `Título: ${requirement.title}`,
        `Descripción: ${requirement.description}`,
        'Criterios de aceptación:',
        ...requirement.acceptanceCriteria.map((criterion, index) =>
          `${index + 1}. ${criterion}`
        )
      ].join('\n');
      const generated = await generateTestPlan(source, {
        profile: profileState.profile,
        signal: controller.signal,
        onProgress: setGenerationProgress
      });
      setGeneratedDraft({
        requirement,
        cases: generated.cases,
        assumptions: generated.assumptions,
        clarifications: generated.clarifications,
        model: generated.model,
        profile: generated.profile,
        coverage: generated.coverage
      });
      setSelectedGeneratedIds(generated.cases.map(item => item.id));
    } catch (generationFailure) {
      setGeneratedError(generationFailure instanceof Error
        ? generationFailure.message
        : 'No se pudieron generar casos con Ollama.');
    } finally {
      generationController.current = null;
      setGeneratingRequirementId('');
    }
  }

  async function saveGeneratedCases() {
    if (!generatedDraft || selectedGeneratedIds.length === 0 || saving) return;
    setSaving(true);
    setGeneratedError('');
    const root = `/api/qa/projects/${projectId}/cases`;
    const selectedCases = generatedDraft.cases.filter(item =>
      selectedGeneratedIds.includes(item.id)
    );
    const existingTitles = new Set(data.testCases.map(item =>
      item.title.trim().toLocaleLowerCase()
    ));
    let created = 0;
    let skipped = 0;
    const failures: string[] = [];
    try {
      for (const testCase of selectedCases) {
        const normalizedTitle = testCase.title.trim().toLocaleLowerCase();
        if (existingTitles.has(normalizedTitle)) {
          skipped += 1;
          continue;
        }
        try {
          await requestJson(root, 'qa-cases-create', 'POST', {
            title: testCase.title,
            preconditions: '',
            steps: lines(testCase.steps),
            expected: testCase.expected,
            priority: ({
              Alta: 'high',
              Media: 'medium',
              Baja: 'low'
            } as const)[testCase.priority as 'Alta' | 'Media' | 'Baja'],
            kind: ({
              Positivo: 'positive',
              Negativo: 'negative',
              Borde: 'boundary',
              Seguridad: 'security'
            } as const)[testCase.kind as 'Positivo' | 'Negativo' | 'Borde' | 'Seguridad'],
            requirementIds: [generatedDraft.requirement.id]
          });
          existingTitles.add(normalizedTitle);
          created += 1;
        } catch (saveFailure) {
          failures.push(`${testCase.title}: ${saveFailure instanceof Error
            ? saveFailure.message
            : 'No se pudo guardar.'}`);
        }
      }
      await loadDomain(projectId);
      if (failures.length > 0) {
        setGeneratedError(
          `${created} caso(s) guardado(s), ${skipped} duplicado(s) omitido(s). ` +
          `Errores: ${failures.join(' · ')}`
        );
      } else {
        setNotice(
          `${created} caso(s) asociado(s) a ${generatedDraft.requirement.key}; ` +
          `${skipped} duplicado(s) omitido(s).`
        );
        setGeneratedDraft(null);
        setSelectedGeneratedIds([]);
      }
    } catch (saveFailure) {
      setGeneratedError(saveFailure instanceof Error
        ? saveFailure.message
        : 'No se pudieron actualizar los casos del proyecto.');
    } finally {
      setSaving(false);
    }
  }

  function latestExecution(testCaseId: string) {
    return data.manualExecutions
      .filter(item => item.testCaseId === testCaseId)
      .sort((left, right) => right.executedAt.localeCompare(left.executedAt))[0];
  }

  const caseTitle = (id: string) => {
    const item = data.testCases.find(candidate => candidate.id === id);
    return item ? `${item.key} · ${item.title}` : 'Caso no disponible';
  };
  const requirementTitle = (id: string) => {
    const item = data.requirements.find(candidate => candidate.id === id);
    return item ? `${item.key} · ${item.title}` : 'Requisito no disponible';
  };

  return (
    <section className="qa-domain-modules" aria-label="Gestión QA del proyecto">
      <nav className="qa-domain-tabs" aria-label="Módulos QA del proyecto">
        {sectionLabels.map(([value, label]) => (
          <button
            type="button"
            key={value}
            className={section === value ? 'selected' : ''}
            aria-current={section === value ? 'page' : undefined}
            onClick={() => onSectionChange(value)}
          >
            {label}
          </button>
        ))}
      </nav>

      {error && <p className="qa-error" role="alert">{error}</p>}
      {notice && <p className="qa-notice" role="status">{notice}</p>}

      {loading ? (
        <div className="qa-empty" role="status">Cargando datos QA del proyecto…</div>
      ) : (
        <>
          {section === 'overview' && (
            <section className="qa-domain-content" aria-labelledby="qa-dashboard-title">
              <div className="qa-domain-heading">
                <div>
                  <h3 id="qa-dashboard-title"><BarChart3 size={18} /> Indicadores QA del proyecto</h3>
                  <p>Valores calculados a partir de requisitos, casos y ejecuciones manuales guardados.</p>
                </div>
                <button type="button" className="qa-secondary-button" onClick={() => void loadDomain()}>
                  <RefreshCw size={15} /> Actualizar
                </button>
              </div>
              <div className="qa-domain-metrics">
                <div><span>Requisitos aprobados</span><strong>{data.dashboard.approvedRequirements}/{data.dashboard.requirements}</strong></div>
                <div><span>Requisitos con cobertura</span><strong>{data.dashboard.coveredRequirements}/{data.dashboard.requirements}</strong></div>
                <div><span>Casos activos ejecutados</span><strong>{data.dashboard.executedCases}/{data.dashboard.activeCases}</strong></div>
                <div><span>Último resultado aprobado</span><strong className="positive">{data.dashboard.passedCases}</strong></div>
                <div><span>Casos fallidos / bloqueados</span><strong className="negative">{data.dashboard.failedCases} / {data.dashboard.blockedCases}</strong></div>
                <div><span>Defectos abiertos</span><strong>{data.dashboard.openDefects}</strong></div>
                <div><span>Ejecuciones API vinculadas</span><strong>{data.dashboard.apiRunLinks}</strong></div>
              </div>
              <p className="qa-domain-note">
                {data.dashboard.pendingCases} caso(s) activo(s) aún sin ejecución. La cobertura cuenta requisitos enlazados a casos activos; no representa aprobación funcional.
              </p>
            </section>
          )}

          {section === 'requirements' && (
            <section className="qa-domain-content" aria-labelledby="qa-requirements-title">
              <div className="qa-domain-heading">
                <div><h3 id="qa-requirements-title"><FileCheck2 size={18} /> Requisitos y criterios de aceptación</h3><p>Los criterios se conservan como texto verificable y requieren revisión humana.</p></div>
                {!archived && <button type="button" className="primary" onClick={() => openCreate('requirement')}><Plus size={15} /> Añadir requisito</button>}
              </div>
              {!archived && data.requirements.length > 0 && (
                <GenerationProfiles state={profileState} busy={!!generatingRequirementId} />
              )}
              {data.requirements.length === 0 ? (
                <div className="qa-empty">Este proyecto aún no tiene requisitos.</div>
              ) : (
                <div className="qa-domain-list">
                  {data.requirements.map(requirement => (
                    <article className="qa-domain-card" key={requirement.id}>
                      <div className="qa-domain-card-heading">
                        <div><span className="qa-record-key">{requirement.key}</span><h4>{requirement.title}</h4></div>
                        <span className={`qa-state ${requirement.status}`}>{stateLabel(requirement.status)}</span>
                      </div>
                      <p>{requirement.description}</p>
                      <strong>Criterios de aceptación</strong>
                      <ol>{requirement.acceptanceCriteria.map((criterion, index) => <li key={`${requirement.id}-${index}`}>{criterion}</li>)}</ol>
                      <small>Prioridad: {priorityLabels[requirement.priority]} · Actualizado: {formatDate(requirement.updatedAt)}</small>
                      {!archived && (
                        <div className="qa-domain-card-actions">
                          <button
                            type="button"
                            className="qa-inline-action"
                            disabled={generatingRequirementId !== '' || !profileState.ready}
                            onClick={() => void generateCasesForRequirement(requirement)}
                          >
                            <Sparkles size={14} />
                            {generatingRequirementId === requirement.id
                              ? 'Generando con Ollama…'
                              : 'Generar casos con IA'}
                          </button>
                          <button type="button" className="qa-inline-action" onClick={() => openEdit('requirement', requirement.id)}>Editar requisito</button>
                        </div>
                      )}
                      {generatingRequirementId === requirement.id && (
                        <div className="generation-progress" role="status">
                          <span>{generationProgress?.phase === 'recovering' ? 'Recuperando cobertura' : 'Generando'} · {generationElapsed}s</span>
                          <span>{generationProgress?.totalBatches ? `${generationProgress.completedBatches}/${generationProgress.totalBatches} lotes · ${generationProgress.casesGenerated} casos` : 'Preparando lotes…'}</span>
                          <button type="button" onClick={() => generationController.current?.abort()}>Cancelar generación</button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {section === 'cases' && (
            <section className="qa-domain-content" aria-labelledby="qa-cases-title">
              <div className="qa-domain-heading">
                <div><h3 id="qa-cases-title"><ClipboardList size={18} /> Casos manuales y retesting</h3><p>Cada ejecución es inmutable; un retesting crea un nuevo registro enlazado al intento anterior.</p></div>
                {!archived && <button type="button" className="primary" onClick={() => openCreate('case')}><Plus size={15} /> Añadir caso</button>}
              </div>
              {data.testCases.length === 0 ? (
                <div className="qa-empty">Este proyecto aún no tiene casos de prueba manuales.</div>
              ) : (
                <div className="qa-domain-list">
                  {data.testCases.map(testCase => {
                    const latest = latestExecution(testCase.id);
                    return (
                      <article className="qa-domain-card" key={testCase.id}>
                        <div className="qa-domain-card-heading">
                          <div><span className="qa-record-key">{testCase.key}</span><h4>{testCase.title}</h4></div>
                          <span className={`qa-state ${latest?.outcome ?? testCase.status}`}>{stateLabel(latest?.outcome ?? testCase.status)}</span>
                        </div>
                        <p>{testCase.preconditions || 'Sin precondiciones registradas.'}</p>
                        <strong>Pasos</strong>
                        <ol>{testCase.steps.map((step, index) => <li key={`${testCase.id}-${index}`}>{step}</li>)}</ol>
                        <p><strong>Resultado esperado:</strong> {testCase.expected}</p>
                        <small>
                          Requisitos: {testCase.requirementIds.length
                            ? testCase.requirementIds.map(requirementTitle).join(', ')
                            : 'Sin vincular'} · Retests: {data.manualExecutions.filter(run => run.testCaseId === testCase.id).length}
                        </small>
                        {latest && <p className="qa-domain-run-detail">Último resultado: {latest.outcome} · {latest.executedBy} · {formatDate(latest.executedAt)}{latest.actualResult ? ` · ${latest.actualResult}` : ''}</p>}
                        {data.manualExecutions.some(run => run.testCaseId === testCase.id) && (
                          <details className="qa-retest-history">
                            <summary>Historial de ejecuciones y retesting</summary>
                            <ol>
                              {data.manualExecutions
                                .filter(run => run.testCaseId === testCase.id)
                                .sort((left, right) => left.executedAt.localeCompare(right.executedAt))
                                .map(run => (
                                  <li key={run.id}>
                                    <strong>{stateLabel(run.outcome)}</strong> · {run.executedBy} · {formatDate(run.executedAt)}
                                    {run.retestOfRunId && <span>Retesting de {formatDate(data.manualExecutions.find(previous => previous.id === run.retestOfRunId)?.executedAt ?? run.executedAt)}</span>}
                                    {run.actualResult && <p>{run.actualResult}</p>}
                                    {run.notes && <p>{run.notes}</p>}
                                  </li>
                                ))}
                            </ol>
                          </details>
                        )}
                        {!archived && (
                          <div className="qa-domain-card-actions">
                            <button type="button" className="qa-inline-action" onClick={() => openEdit('case', testCase.id)}>Editar caso</button>
                            <button type="button" className="qa-inline-action" onClick={() => openCreate('execution', testCase.id)}>Registrar resultado / retest</button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {section === 'defects' && (
            <section className="qa-domain-content" aria-labelledby="qa-defects-title">
              <div className="qa-domain-heading">
                <div><h3 id="qa-defects-title"><Bug size={18} /> Gestión de defectos</h3><p>Registra severidad, prioridad y trazabilidad a requisitos o casos.</p></div>
                {!archived && <button type="button" className="primary" onClick={() => openCreate('defect')}><Plus size={15} /> Registrar defecto</button>}
              </div>
              {data.defects.length === 0 ? (
                <div className="qa-empty">No hay defectos registrados para este proyecto.</div>
              ) : (
                <div className="qa-domain-list">
                  {data.defects.map(defect => (
                    <article className="qa-domain-card" key={defect.id}>
                      <div className="qa-domain-card-heading">
                        <div><span className="qa-record-key">{defect.key}</span><h4>{defect.title}</h4></div>
                        {!archived ? (
                          <select
                            aria-label={`Estado de ${defect.key}`}
                            value={defect.status}
                            onChange={event => void updateDefectStatus(defect, event.target.value as Defect['status'])}
                          >
                            {['open', 'in-progress', 'fixed', 'retest', 'closed', 'rejected'].map(status => <option key={status} value={status}>{stateLabel(status)}</option>)}
                          </select>
                        ) : <span className={`qa-state ${defect.status}`}>{stateLabel(defect.status)}</span>}
                      </div>
                      <p><strong>Resumen:</strong> {defect.description}</p>
                      {defect.reproductionSteps || defect.expectedResult || defect.observedResult ? (
                        <div className="qa-defect-details">
                          <p><strong>Pasos de reproducción:</strong> {defect.reproductionSteps || 'No registrados.'}</p>
                          <p><strong>Resultado esperado:</strong> {defect.expectedResult || 'No registrado.'}</p>
                          <p><strong>Resultado observado:</strong> {defect.observedResult || 'No registrado.'}</p>
                        </div>
                      ) : <p className="qa-domain-note">Registro heredado: los detalles originales se conservan en el resumen.</p>}
                      <small>Severidad: {priorityLabels[defect.severity]} · Prioridad: {priorityLabels[defect.priority]}</small>
                      <p className="qa-domain-note">Requisitos: {defect.requirementIds.map(requirementTitle).join(', ') || 'Sin vincular'} · Casos: {defect.testCaseIds.map(caseTitle).join(', ') || 'Sin vincular'}</p>
                      {!archived && <button type="button" className="qa-inline-action" onClick={() => openEdit('defect', defect.id)}>Editar defecto</button>}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {section === 'traceability' && (
            <section className="qa-domain-content" aria-labelledby="qa-trace-title">
              <div className="qa-domain-heading">
                <div><h3 id="qa-trace-title"><Link2 size={18} /> Matriz de trazabilidad</h3><p>Enlaces persistidos entre requisito, casos y defectos asociados.</p></div>
              </div>
              {data.traceability.length === 0 ? (
                <div className="qa-empty">Añade requisitos y enlázalos a casos para construir la matriz.</div>
              ) : (
                <div className="qa-trace-table-wrap">
                  <table className="qa-trace-table">
                    <thead><tr><th>Requisito</th><th>Criterios</th><th>Casos vinculados</th><th>Defectos vinculados</th><th>Estado</th></tr></thead>
                    <tbody>{data.traceability.map(row => (
                      <tr key={row.requirement.id}>
                        <td><strong>{row.requirement.key}</strong><span>{row.requirement.title}</span></td>
                        <td>{row.requirement.acceptanceCriteria.length}</td>
                        <td>{row.testCases.length ? row.testCases.map(item => <span className="qa-trace-chip" key={item.id}>{item.key} · {item.title}</span>) : 'Sin cobertura'}</td>
                        <td>{row.defects.length ? row.defects.map(item => <span className="qa-trace-chip defect" key={item.id}>{item.key} · {item.status}</span>) : 'Sin defectos vinculados'}</td>
                        <td>{row.requirement.status}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              {data.unlinkedCases.length > 0 && <p className="qa-domain-note">{data.unlinkedCases.length} caso(s) no están vinculados a un requisito.</p>}
            </section>
          )}

          {section === 'evidences' && (
            <ProjectEvidenceWorkspace
              projectId={projectId}
              archived={archived}
            />
          )}

          {section === 'reports' && (
            <ProjectReportsWorkspace
              projectId={projectId}
              archived={archived}
            />
          )}
        </>
      )}

      {modal && (
        <div className="overlay">
          <section className="modal qa-domain-modal" role="dialog" aria-modal="true" aria-labelledby="qa-domain-modal-title">
            <div className="modal-head">
              <h2 id="qa-domain-modal-title">
                {modal === 'requirement' ? `${editingId ? 'Editar' : 'Añadir'} requisito`
                  : modal === 'case' ? `${editingId ? 'Editar' : 'Añadir'} caso manual`
                    : modal === 'defect' ? `${editingId ? 'Editar' : 'Registrar'} defecto`
                      : 'Registrar resultado manual'}
              </h2>
              <button type="button" aria-label="Cerrar formulario" onClick={() => setModal(null)}><X size={18} /></button>
            </div>
            <form onSubmit={event => void saveRecord(event)}>
              {modal === 'requirement' && (
                <>
                  <label>Título<input required maxLength={200} value={form.title} onChange={event => setField('title', event.target.value)} /></label>
                  <label>Descripción<textarea required maxLength={10000} value={form.description} onChange={event => setField('description', event.target.value)} /></label>
                  <label>Prioridad<select value={form.priority} onChange={event => setField('priority', event.target.value as Priority)}>{(Object.keys(priorityLabels) as Priority[]).map(item => <option key={item} value={item}>{priorityLabels[item]}</option>)}</select></label>
                  <label>Criterios de aceptación <span>Uno por línea</span><textarea required value={form.acceptanceCriteria} onChange={event => setField('acceptanceCriteria', event.target.value)} /></label>
                  {editingId && <label>Estado<select value={form.requirementStatus} onChange={event => setField('requirementStatus', event.target.value as Requirement['status'])}>{['draft', 'approved', 'retired'].map(item => <option key={item} value={item}>{stateLabel(item)}</option>)}</select></label>}
                </>
              )}
              {modal === 'case' && (
                <>
                  <label>Título<input required maxLength={200} value={form.title} onChange={event => setField('title', event.target.value)} /></label>
                  <label>Precondiciones<textarea maxLength={5000} value={form.preconditions} onChange={event => setField('preconditions', event.target.value)} /></label>
                  <label>Pasos <span>Uno por línea</span><textarea required value={form.steps} onChange={event => setField('steps', event.target.value)} /></label>
                  <label>Resultado esperado<textarea required maxLength={5000} value={form.expected} onChange={event => setField('expected', event.target.value)} /></label>
                  <label>Tipo<select value={form.kind} onChange={event => setField('kind', event.target.value)}>{Object.entries(kindLabels).map(([item, label]) => <option key={item} value={item}>{label}</option>)}</select></label>
                  <label>Prioridad<select value={form.priority} onChange={event => setField('priority', event.target.value as Priority)}>{(Object.keys(priorityLabels) as Priority[]).map(item => <option key={item} value={item}>{priorityLabels[item]}</option>)}</select></label>
                  <SelectionChecklist
                    legend="Requisitos asociados"
                    options={data.requirements.map(item => ({ value: item.id, label: `${item.key} · ${item.title}` }))}
                    selected={form.requirementIds}
                    onChange={value => setField('requirementIds', value)}
                    emptyMessage="Añade requisitos al proyecto para poder asociarlos."
                  />
                  {editingId && <label>Estado<select value={form.caseStatus} onChange={event => setField('caseStatus', event.target.value as TestCase['status'])}>{['draft', 'active', 'retired'].map(item => <option key={item} value={item}>{stateLabel(item)}</option>)}</select></label>}
                </>
              )}
              {modal === 'execution' && (
                <>
                  <label>Resultado<select value={form.outcome} onChange={event => setField('outcome', event.target.value as ManualExecution['outcome'])}>{['passed', 'failed', 'blocked'].map(item => <option key={item} value={item}>{stateLabel(item)}</option>)}</select></label>
                  <label>Resultado observado<textarea maxLength={5000} value={form.actualResult} onChange={event => setField('actualResult', event.target.value)} /></label>
                  <label>Notas<textarea maxLength={5000} value={form.notes} onChange={event => setField('notes', event.target.value)} /></label>
                  <label>Ejecutado por<input required maxLength={120} value={form.executedBy} onChange={event => setField('executedBy', event.target.value)} /></label>
                  <label>Retesting de<select value={form.retestOfRunId} onChange={event => setField('retestOfRunId', event.target.value)}><option value="">Ejecución inicial</option>{data.manualExecutions.filter(item => item.testCaseId === executionCaseId).map(item => <option key={item.id} value={item.id}>{stateLabel(item.outcome)} · {formatDate(item.executedAt)}</option>)}</select></label>
                </>
              )}
              {modal === 'defect' && (
                <>
                  <label>Título<input required maxLength={200} value={form.title} onChange={event => setField('title', event.target.value)} /></label>
                  <label>Resumen<textarea required maxLength={10000} value={form.description} onChange={event => setField('description', event.target.value)} /></label>
                  <label>Pasos de reproducción<textarea maxLength={5000} value={form.reproductionSteps} onChange={event => setField('reproductionSteps', event.target.value)} /></label>
                  <label>Resultado esperado<textarea maxLength={5000} value={form.expectedResult} onChange={event => setField('expectedResult', event.target.value)} /></label>
                  <label>Resultado observado<textarea maxLength={5000} value={form.observedResult} onChange={event => setField('observedResult', event.target.value)} /></label>
                  <label>Severidad<select value={form.severity} onChange={event => setField('severity', event.target.value as Priority)}>{(Object.keys(priorityLabels) as Priority[]).map(item => <option key={item} value={item}>{priorityLabels[item]}</option>)}</select></label>
                  <label>Prioridad<select value={form.priority} onChange={event => setField('priority', event.target.value as Priority)}>{(Object.keys(priorityLabels) as Priority[]).map(item => <option key={item} value={item}>{priorityLabels[item]}</option>)}</select></label>
                  <SelectionChecklist
                    legend="Requisitos asociados"
                    options={data.requirements.map(item => ({ value: item.id, label: `${item.key} · ${item.title}` }))}
                    selected={form.requirementIds}
                    onChange={value => setField('requirementIds', value)}
                    emptyMessage="Añade requisitos al proyecto para poder asociarlos."
                  />
                  <SelectionChecklist
                    legend="Casos asociados"
                    options={data.testCases.map(item => ({ value: item.id, label: `${item.key} · ${item.title}` }))}
                    selected={form.testCaseIds}
                    onChange={value => setField('testCaseIds', value)}
                    emptyMessage="Añade casos al proyecto para poder asociarlos."
                  />
                  {editingId && <label>Estado<select value={form.defectStatus} onChange={event => setField('defectStatus', event.target.value as Defect['status'])}>{['open', 'in-progress', 'fixed', 'retest', 'closed', 'rejected'].map(item => <option key={item} value={item}>{stateLabel(item)}</option>)}</select></label>}
                </>
              )}
              {error && <p className="qa-error" role="alert">{error}</p>}
              <div className="modal-actions">
                <button type="button" disabled={saving} onClick={() => setModal(null)}>Cancelar</button>
                <button type="submit" className="primary" disabled={saving}>
                  {saving ? 'Guardando…' : 'Guardar'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {!loading && data.dashboard.apiRunLinks === 0 && (
        <p className="qa-domain-footnote"><CheckCircle2 size={14} /> Las métricas se calculan con datos del proyecto; Postman se vincula desde la sección API Testing.</p>
      )}
      {generatedDraft && (
        <div className="overlay">
          <section
            className="modal qa-domain-modal qa-generated-cases-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="generated-cases-title"
          >
            <div className="modal-head">
              <h2 id="generated-cases-title">
                Revisar casos generados · {generatedDraft.requirement.key}
              </h2>
              <button
                type="button"
                aria-label="Cerrar revisión de casos generados"
                onClick={() => {
                  setGeneratedDraft(null);
                  setSelectedGeneratedIds([]);
                  setGeneratedError('');
                }}
              >
                <X size={18} />
              </button>
            </div>
            <p>
              <strong>{findGenerationProfile(generatedDraft.profile)?.label ?? 'Configuración'} · {generatedDraft.model}</strong>. Ollama utilizó el título, descripción y criterios de aceptación de
              este requisito. Revisa y selecciona los casos que quieras guardar;
              aún no se han añadido al proyecto.
            </p>
            <SelectionChecklist
              legend="Casos para guardar"
              options={generatedDraft.cases.map(item => ({
                value: item.id,
                label: `${item.title} · ${item.kind} · ${item.priority}`
              }))}
              selected={selectedGeneratedIds}
              onChange={setSelectedGeneratedIds}
              emptyMessage="Ollama no generó casos para revisar."
            />
            <div className="qa-generated-case-details">
              {generatedDraft.cases
                .filter(item => selectedGeneratedIds.includes(item.id))
                .map(item => (
                  <article key={item.id}>
                    <h3>{item.title}</h3>
                    <p><strong>Pasos:</strong> {item.steps}</p>
                    <p><strong>Resultado esperado:</strong> {item.expected}</p>
                  </article>
                ))}
            </div>
            {generatedDraft.coverage && (
              <div>
                <strong>
                  Cobertura declarada por IA, pendiente de revisión QA: {generatedDraft.coverage.coveredCriteria} de {generatedDraft.coverage.totalCriteria}
                </strong>
                <ul>{generatedDraft.coverage.criteria.map(item =>
                  <li key={item.id}>
                    {item.id} · {item.caseIds.length
                      ? `Cubierto por ${item.caseIds.join(', ')}`
                      : 'Sin cobertura'}: {item.text}
                  </li>
                )}</ul>
              </div>
            )}
            {generatedDraft.clarifications.length > 0 && (
              <div>
                <strong>Preguntas para revisión humana</strong>
                <ul>{generatedDraft.clarifications.map((item, index) =>
                  <li key={`question-${index}`}>{item}</li>
                )}</ul>
              </div>
            )}
            {generatedDraft.assumptions.length > 0 && (
              <div>
                <strong>Supuestos que deben confirmarse</strong>
                <ul>{generatedDraft.assumptions.map((item, index) =>
                  <li key={`assumption-${index}`}>{item}</li>
                )}</ul>
              </div>
            )}
            {generatedError && <p className="qa-error" role="alert">{generatedError}</p>}
            <div className="modal-actions">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setGeneratedDraft(null);
                  setSelectedGeneratedIds([]);
                  setGeneratedError('');
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="primary"
                disabled={saving || selectedGeneratedIds.length === 0}
                onClick={() => void saveGeneratedCases()}
              >
                {saving ? 'Guardando…' : `Aprobar y guardar (${selectedGeneratedIds.length})`}
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
