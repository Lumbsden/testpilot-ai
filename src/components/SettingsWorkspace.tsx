import { useEffect, useState } from 'react';
import { Activity, HardDrive, RefreshCw, ShieldCheck, Terminal } from 'lucide-react';

interface RuntimeDiagnostics {
  engine: {
    provider: 'ollama';
    model: string;
    defaultModel: string;
    available: boolean;
    modelAvailable: boolean;
    models: LocalModel[];
  };
  postmanCli: {
    available: boolean;
  };
  storage: {
    type: string;
    projectIndexAvailable: boolean;
    projectCount: number | null;
    limits: {
      projects: number;
      projectIndexBytes: number;
      projectDataBytes: number;
      documentStoreBytes: number;
      evidenceFileBytes: number;
      evidenceTotalBytes: number;
    };
  };
  diagnostic: string;
}

interface LocalModel {
  name: string;
  size: number | null;
  modifiedAt: string | null;
  parameterSize: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isDiagnostics(value: unknown): value is RuntimeDiagnostics {
  if (!isRecord(value) ||
      !isRecord(value.engine) ||
      !isRecord(value.postmanCli) ||
      !isRecord(value.storage) ||
      !isRecord(value.storage.limits)) {
    return false;
  }
  const limits = value.storage.limits;
  return value.engine.provider === 'ollama' &&
    typeof value.engine.model === 'string' &&
    typeof value.engine.defaultModel === 'string' &&
    typeof value.engine.available === 'boolean' &&
    typeof value.engine.modelAvailable === 'boolean' &&
    Array.isArray(value.engine.models) &&
    value.engine.models.every(item => isRecord(item) &&
      typeof item.name === 'string' &&
      (item.size === null || (Number.isSafeInteger(item.size) && Number(item.size) >= 0)) &&
      (item.modifiedAt === null || typeof item.modifiedAt === 'string') &&
      (item.parameterSize === null || typeof item.parameterSize === 'string')) &&
    typeof value.postmanCli.available === 'boolean' &&
    typeof value.storage.type === 'string' &&
    typeof value.storage.projectIndexAvailable === 'boolean' &&
    (value.storage.projectCount === null ||
      (Number.isSafeInteger(value.storage.projectCount) && Number(value.storage.projectCount) >= 0)) &&
    [
      'projects',
      'projectIndexBytes',
      'projectDataBytes',
      'documentStoreBytes',
      'evidenceFileBytes',
      'evidenceTotalBytes'
    ].every(key => Number.isSafeInteger(limits[key]) && Number(limits[key]) > 0) &&
    typeof value.diagnostic === 'string';
}

function formatBytes(bytes: number) {
  return `${Math.round(bytes / (1024 * 1024))} MiB`;
}

function formatModelSize(bytes: number | null) {
  return bytes === null ? 'Tamano no disponible' : formatBytes(bytes);
}

function StatusBadge({ available, label }: { available: boolean; label: string }) {
  return (
    <span className={`tp-diagnostic-status ${available ? 'available' : 'unavailable'}`}>
      <span aria-hidden="true" />
      {label}
    </span>
  );
}

export default function SettingsWorkspace() {
  const [diagnostics, setDiagnostics] = useState<RuntimeDiagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [checkedAt, setCheckedAt] = useState('');
  const [savingModel, setSavingModel] = useState(false);

  async function loadDiagnostics() {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/diagnostics', {
        headers: { 'X-TestPilot-Action': 'qa-diagnostics-read' },
        cache: 'no-store'
      });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new Error('El servidor devolvió un diagnóstico inválido.');
      }
      if (!response.ok) {
        throw new Error(isRecord(payload) && typeof payload.error === 'string'
          ? payload.error
          : 'No se pudo consultar la configuración local.');
      }
      if (!isDiagnostics(payload)) {
        throw new Error('El diagnóstico no cumple el esquema esperado.');
      }
      setDiagnostics(payload);
      setCheckedAt(new Intl.DateTimeFormat('es', {
        dateStyle: 'medium',
        timeStyle: 'short'
      }).format(new Date()));
    } catch (loadError) {
      setError(loadError instanceof Error
        ? loadError.message
        : 'No se pudo consultar la configuración local.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDiagnostics();
  }, []);

  async function selectModel(model: string) {
    if (savingModel || !diagnostics || model === diagnostics.engine.model) return;
    setSavingModel(true);
    setError('');
    try {
      const response = await fetch('/api/ai/config', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-TestPilot-Action': 'qa-ai-config-update'
        },
        body: JSON.stringify({ provider: 'ollama', model })
      });
      let payload: unknown;
      try { payload = await response.json(); } catch { throw new Error('El servidor devolvio una configuracion invalida.'); }
      if (!response.ok) {
        throw new Error(isRecord(payload) && typeof payload.error === 'string'
          ? payload.error
          : 'No se pudo cambiar el modelo local.');
      }
      await loadDiagnostics();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'No se pudo cambiar el modelo local.');
    } finally {
      setSavingModel(false);
    }
  }

  return (
    <section className="content tp-settings" aria-labelledby="settings-title">
      <div className="heading">
        <div>
          <div className="eyebrow"><span /> ENTORNO LOCAL</div>
          <h1 id="settings-title">Configuración y diagnóstico</h1>
          <p>Estado operativo y límites del motor local, sin mostrar rutas ni valores sensibles.</p>
        </div>
        <button
          type="button"
          className="qa-secondary-button"
          onClick={() => void loadDiagnostics()}
          disabled={loading}
        >
          <RefreshCw size={15} /> {loading ? 'Comprobando…' : 'Volver a comprobar'}
        </button>
      </div>

      {error && <p className="qa-error" role="alert">{error}</p>}
      {loading && !diagnostics ? (
        <div className="qa-empty" role="status">Comprobando servicios y almacenamiento local…</div>
      ) : diagnostics ? (
        <>
          <div className="tp-settings-grid">
            <section className="tp-settings-card" aria-labelledby="settings-engine">
              <div className="tp-settings-card-heading">
                <Activity size={19} />
                <h2 id="settings-engine">Motor de IA local</h2>
              </div>
              <StatusBadge
                available={diagnostics.engine.available}
                label={diagnostics.engine.available ? 'Ollama disponible' : 'Ollama sin conexión'}
              />
              <dl>
                <div><dt>Proveedor</dt><dd>Ollama local</dd></div>
                <div><dt>Modelo activo</dt><dd>{diagnostics.engine.model}</dd></div>
                <div><dt>Modelo instalado</dt><dd>{diagnostics.engine.modelAvailable ? 'Disponible' : 'No detectado'}</dd></div>
              </dl>
              <label className="tp-settings-model-picker">
                <span>Seleccionar modelo</span>
                <select
                  value={diagnostics.engine.model}
                  disabled={savingModel || !diagnostics.engine.available || diagnostics.engine.models.length === 0}
                  onChange={event => void selectModel(event.target.value)}
                >
                  {!diagnostics.engine.modelAvailable && (
                    <option value={diagnostics.engine.model} disabled>
                      {diagnostics.engine.model} · No instalado
                    </option>
                  )}
                  {diagnostics.engine.models.map(item => (
                    <option key={item.name} value={item.name}>
                      {item.name} · {formatModelSize(item.size)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="tp-settings-note">
                {diagnostics.engine.models.length
                  ? `${diagnostics.engine.models.length} modelo(s) detectado(s). El cambio se bloquea mientras una operación IA está activa.`
                  : 'No hay modelos instalados detectados.'}
              </p>
              {!diagnostics.engine.modelAvailable && (
                <p className="tp-settings-note" role="status">
                  La aplicación sigue disponible; las funciones de IA se activarán cuando el modelo local esté instalado y Ollama responda.
                </p>
              )}
            </section>

            <section className="tp-settings-card" aria-labelledby="settings-postman">
              <div className="tp-settings-card-heading">
                <Terminal size={19} />
                <h2 id="settings-postman">Postman CLI</h2>
              </div>
              <StatusBadge
                available={diagnostics.postmanCli.available}
                label={diagnostics.postmanCli.available ? 'CLI detectado' : 'CLI no configurado'}
              />
              <p>
                Las colecciones se ejecutan según las restricciones locales y de destinos autorizados configuradas para TestPilot.
              </p>
              <p className="tp-settings-note">La ruta del ejecutable y las variables de entorno no se muestran.</p>
            </section>

            <section className="tp-settings-card tp-settings-storage" aria-labelledby="settings-storage">
              <div className="tp-settings-card-heading">
                <HardDrive size={19} />
                <h2 id="settings-storage">Almacenamiento</h2>
              </div>
              <StatusBadge
                available={diagnostics.storage.projectIndexAvailable}
                label={diagnostics.storage.projectIndexAvailable ? 'Índice legible' : 'Índice no disponible'}
              />
              <dl>
                <div><dt>Motor</dt><dd>{diagnostics.storage.type}</dd></div>
                <div><dt>Proyectos registrados</dt><dd>{diagnostics.storage.projectCount ?? 'No disponible'} / {diagnostics.storage.limits.projects}</dd></div>
                <div><dt>Índice de proyectos</dt><dd>{formatBytes(diagnostics.storage.limits.projectIndexBytes)}</dd></div>
                <div><dt>Datos QA por proyecto</dt><dd>{formatBytes(diagnostics.storage.limits.projectDataBytes)}</dd></div>
                <div><dt>Documentos por proyecto</dt><dd>{formatBytes(diagnostics.storage.limits.documentStoreBytes)}</dd></div>
                <div><dt>Evidencia por archivo</dt><dd>{formatBytes(diagnostics.storage.limits.evidenceFileBytes)}</dd></div>
                <div><dt>Evidencias por proyecto</dt><dd>{formatBytes(diagnostics.storage.limits.evidenceTotalBytes)}</dd></div>
              </dl>
              <p className="tp-settings-note">Los datos permanecen locales; no se muestra la ruta del almacén.</p>
            </section>
          </div>
          <div className="tp-settings-diagnostic" role="status">
            <ShieldCheck size={18} />
            <p>{diagnostics.diagnostic}</p>
            {checkedAt && <small>Comprobado: {checkedAt}</small>}
          </div>
        </>
      ) : !loading && !error ? (
        <div className="qa-empty">No hay información de diagnóstico disponible.</div>
      ) : null}
    </section>
  );
}
