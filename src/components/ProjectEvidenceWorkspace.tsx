import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Copy, Download, FileUp, ShieldCheck } from 'lucide-react';
import SelectionChecklist from './SelectionChecklist';

type EvidenceEntityType = 'requirement' | 'testCase' | 'manualExecution' | 'defect' | 'apiRun';
const evidenceTypeLabels: Record<EvidenceEntityType, string> = {
  requirement: 'Requisito',
  testCase: 'Caso manual',
  manualExecution: 'Ejecución manual',
  defect: 'Defecto',
  apiRun: 'Ejecución Postman'
};

interface Evidence {
  id: string;
  entityType: EvidenceEntityType;
  entityId: string;
  fileName: string;
  mediaType: string;
  sizeBytes: number;
  sha256: string;
  uploadedAt: string;
  uploadedBy: string;
}

interface EntityOption {
  id: string;
  type: EvidenceEntityType;
  label: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isEvidence(value: unknown): value is Evidence {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    ['requirement', 'testCase', 'manualExecution', 'defect', 'apiRun'].includes(String(value.entityType)) &&
    typeof value.entityId === 'string' &&
    typeof value.fileName === 'string' &&
    typeof value.mediaType === 'string' &&
    Number.isSafeInteger(value.sizeBytes) &&
    typeof value.sha256 === 'string' &&
    typeof value.uploadedAt === 'string' &&
    typeof value.uploadedBy === 'string';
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
      : 'No se pudo completar la operación de evidencia.');
  }
  return data;
}

function entityOptions(
  value: unknown,
  key: string,
  type: EvidenceEntityType,
  caseLabels: Map<string, string> = new Map()
): EntityOption[] {
  if (!isRecord(value) || !Array.isArray(value[key])) {
    throw new Error('El servidor devolvió vínculos de evidencia inválidos.');
  }
  return value[key].flatMap(item => {
    if (!isRecord(item) || typeof item.id !== 'string') return [];
    const title = typeof item.collectionName === 'string'
      ? item.collectionName
      : typeof item.title === 'string'
        ? item.title
        : typeof item.key === 'string'
          ? item.key
          : evidenceTypeLabels[type];
    const date = typeof item.executedAt === 'string'
      ? item.executedAt
      : typeof item.linkedAt === 'string'
        ? item.linkedAt
        : '';
    const outcome = typeof item.outcome === 'string'
      ? item.outcome === 'passed'
        ? 'Aprobado'
        : item.outcome === 'failed'
          ? 'Fallido'
          : item.outcome === 'blocked'
            ? 'Bloqueado'
            : item.outcome
      : '';
    const relatedCases = type === 'manualExecution' &&
      typeof item.testCaseId === 'string'
      ? caseLabels.get(item.testCaseId)
      : type === 'apiRun' && Array.isArray(item.testCaseIds)
        ? item.testCaseIds
          .filter((caseId): caseId is string => typeof caseId === 'string')
          .map(caseId => caseLabels.get(caseId))
          .filter((caseLabel): caseLabel is string => typeof caseLabel === 'string')
          .join(', ')
        : '';
    return [{
      id: item.id,
      type,
      label: `${type === 'manualExecution' || type === 'apiRun' ? '' : `${evidenceTypeLabels[type]} · `}${typeof item.key === 'string' ? `${item.key} · ` : ''}${title}${outcome ? ` · ${outcome}` : ''}${relatedCases ? ` · ${relatedCases}` : ''}${date ? ` · ${formatDate(date)}` : ''}`
    }];
  });
}

function formatBytes(bytes: number) {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value: string) {
  if (!Number.isFinite(Date.parse(value))) return 'Fecha no disponible';
  return new Intl.DateTimeFormat('es', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short'
  }).format(new Date(value));
}

export default function ProjectEvidenceWorkspace({
  projectId,
  archived
}: {
  projectId: string;
  archived: boolean;
}) {
  const [evidences, setEvidences] = useState<Evidence[]>([]);
  const [options, setOptions] = useState<EntityOption[]>([]);
  const [selectedEntity, setSelectedEntity] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploadedBy, setUploadedBy] = useState('QA');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const loadGeneration = useRef(0);
  const formRef = useRef<HTMLFormElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function load() {
    const generation = ++loadGeneration.current;
    setLoading(true);
    setError('');
    setEvidences([]);
    setOptions([]);
    setSelectedEntity('');
    try {
      const root = `/api/qa/projects/${projectId}`;
      const [
        evidenceData,
        requirementData,
        caseData,
        executionData,
        defectData,
        apiRunData
      ] = await Promise.all([
        requestJson(`${root}/evidences`, 'qa-documents-read'),
        requestJson(`${root}/requirements`, 'qa-domain-read'),
        requestJson(`${root}/cases`, 'qa-domain-read'),
        requestJson(`${root}/manual-executions`, 'qa-domain-read'),
        requestJson(`${root}/defects`, 'qa-domain-read'),
        requestJson(`${root}/api-runs`, 'qa-domain-read')
      ]);
      if (!isRecord(evidenceData) ||
          !Array.isArray(evidenceData.evidences) ||
          !evidenceData.evidences.every(isEvidence)) {
        throw new Error('El listado de evidencias no cumple el esquema esperado.');
      }
      if (!isRecord(caseData) || !Array.isArray(caseData.cases)) {
        throw new Error('El listado de casos no cumple el esquema esperado.');
      }
      const caseLabels = new Map<string, string>();
      for (const item of caseData.cases) {
        if (isRecord(item) &&
            typeof item.id === 'string' &&
            typeof item.key === 'string' &&
            typeof item.title === 'string') {
          caseLabels.set(item.id, `${item.key} · ${item.title}`);
        }
      }
      const nextOptions = [
        ...entityOptions(requirementData, 'requirements', 'requirement'),
        ...entityOptions(caseData, 'cases', 'testCase'),
        ...entityOptions(executionData, 'manualExecutions', 'manualExecution', caseLabels),
        ...entityOptions(defectData, 'defects', 'defect'),
        ...entityOptions(apiRunData, 'api-runs', 'apiRun', caseLabels)
      ];
      if (generation !== loadGeneration.current) return;
      setEvidences(evidenceData.evidences);
      setOptions(nextOptions);
      setSelectedEntity(current =>
        nextOptions.some(item => `${item.type}:${item.id}` === current)
          ? current
          : ''
      );
    } catch (loadError) {
      if (generation !== loadGeneration.current) return;
      setError(loadError instanceof Error
        ? loadError.message
        : 'No se pudieron leer las evidencias del proyecto.');
      setEvidences([]);
      setOptions([]);
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [projectId]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !selectedEntity || saving) return;
    if (file.size < 1 || file.size > 5 * 1024 * 1024) {
      setError('El archivo debe tener entre 1 byte y 5 MiB.');
      return;
    }
    const option = options.find(item => `${item.type}:${item.id}` === selectedEntity);
    if (!option) {
      setError('Selecciona un registro QA de este proyecto.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/qa/projects/${projectId}/evidences`, {
        method: 'POST',
        headers: {
          'X-TestPilot-Action': 'qa-evidence-create',
          'X-TestPilot-Evidence-Entity-Type': option.type,
          'X-TestPilot-Evidence-Entity-Id': option.id,
          'X-TestPilot-Evidence-Filename': encodeURIComponent(file.name),
          'X-TestPilot-Evidence-Uploader': encodeURIComponent(uploadedBy),
          'Content-Type': file.type
        },
        body: await file.arrayBuffer()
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
          : 'No se pudo guardar la evidencia.');
      }
      if (!isRecord(data) || !isEvidence(data.evidence)) {
        throw new Error('La evidencia recibida no cumple el esquema esperado.');
      }
      setFile(null);
      setSelectedEntity('');
      setUploadedBy('QA');
      formRef.current?.reset();
      if (fileInputRef.current) fileInputRef.current.value = '';
      setNotice('Evidencia guardada localmente y vinculada al registro QA.');
      await load();
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'No se pudo cargar la evidencia.');
    } finally {
      setSaving(false);
    }

  }

  async function copySha256(value: string) {
    setError('');
    setNotice('');
    try {
      await navigator.clipboard.writeText(value);
      setNotice('SHA-256 copiado al portapapeles.');
    } catch (copyError) {
      setError(copyError instanceof Error
        ? `No se pudo copiar el SHA-256: ${copyError.message}`
        : 'No se pudo copiar el SHA-256.');
    }
  }

  async function download(evidence: Evidence) {
    setError('');
    try {
      const response = await fetch(
        `/api/qa/projects/${projectId}/evidences/${evidence.id}`,
        { headers: { 'X-TestPilot-Action': 'qa-documents-read' } }
      );
      if (!response.ok) {
        let data: unknown;
        try {
          data = await response.json();
        } catch {
          data = null;
        }
        throw new Error(isRecord(data) && typeof data.error === 'string'
          ? data.error
          : 'No se pudo descargar la evidencia.');
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = evidence.fileName;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : 'No se pudo descargar la evidencia.');
    }
  }

  return (
    <section className="qa-domain-content" aria-labelledby="qa-evidence-title">
      <div className="qa-domain-heading">
        <div>
          <h3 id="qa-evidence-title"><FileUp size={18} /> Evidencias locales</h3>
          <p>Adjunta archivos permitidos y relaciónalos con un requisito, caso, ejecución, defecto o ejecución API.</p>
        </div>
      </div>
      {error && <p className="qa-error" role="alert">{error}</p>}
      {notice && <p className="qa-notice" role="status">{notice}</p>}
      {!archived && (
        <form
          ref={formRef}
          className="qa-evidence-form"
          onSubmit={event => void upload(event)}
        >
          <SelectionChecklist
            legend="Registro relacionado"
            options={options.map(option => ({
              value: `${option.type}:${option.id}`,
              label: option.label
            }))}
            selected={selectedEntity ? [selectedEntity] : []}
            onChange={value => setSelectedEntity(value[0] ?? '')}
            selectionLimit={1}
            disabled={loading || options.length === 0}
            emptyMessage="Crea un requisito, caso, defecto o vincula una ejecución primero."
          />
          <label>
            Cargado por
            <input required maxLength={120} value={uploadedBy} onChange={event => setUploadedBy(event.target.value)} />
          </label>
          <label>
            Archivo (PDF, PNG, JPEG, WEBP o TXT; máximo 5 MiB)
            <input
              ref={fileInputRef}
              required
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,application/pdf,image/png,image/jpeg,image/webp,text/plain"
              onChange={event => setFile(event.currentTarget.files?.[0] ?? null)}
            />
          </label>
          <button type="submit" className="primary" disabled={saving || !file || !selectedEntity}>
            {saving ? 'Guardando…' : 'Guardar evidencia local'}
          </button>
        </form>
      )}
      <div className="qa-evidence-list" aria-busy={loading}>
        {loading ? (
          <p role="status">Cargando evidencias…</p>
        ) : evidences.length === 0 ? (
          <div className="qa-empty">Aún no hay evidencias asociadas al proyecto.</div>
        ) : evidences.map(evidence => (
          <article className="qa-evidence-row" key={evidence.id}>
            <div>
              <strong>{evidence.fileName}</strong>
              <span>{evidence.mediaType} · {formatBytes(evidence.sizeBytes)} · {evidenceTypeLabels[evidence.entityType]}</span>
              <span className="qa-evidence-meta">Cargado por {evidence.uploadedBy} · {formatDate(evidence.uploadedAt)}</span>
              <small className="qa-evidence-hash"><span>SHA-256</span><code>{evidence.sha256}</code></small>
            </div>
            <div className="qa-evidence-actions">
              <button
                type="button"
                className="qa-secondary-button"
                aria-label={`Copiar SHA-256 de ${evidence.fileName}`}
                onClick={() => void copySha256(evidence.sha256)}
              >
                <Copy size={14} /> Copiar SHA-256
              </button>
              <button type="button" className="qa-secondary-button" onClick={() => void download(evidence)}>
                <Download size={14} /> Descargar
              </button>
            </div>
          </article>
        ))}
      </div>
      <p className="qa-domain-footnote"><ShieldCheck size={14} /> No se admite HTML ni archivos ejecutables. Las imágenes pueden conservar metadatos embebidos; no cargues contenido sensible.</p>
    </section>
  );
}
