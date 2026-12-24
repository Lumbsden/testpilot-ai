import { useEffect, useId, useState } from 'react';
import { Gauge, Layers3, RefreshCw, Zap } from 'lucide-react';
import {
  findGenerationProfile, generationProfiles, type GenerationProfileId
} from '../../shared/generation-profiles.mjs';
import '../styles/generation-profiles.css';

const preference = 'testpilot.generation-profile.v1';
const icons = { fast: Zap, balanced: Gauge, exhaustive: Layers3 };
type Choice = GenerationProfileId | 'configured';
type Catalog = { model: string; names: string[] };

function readChoice(): Choice | null {
  try {
    const saved = localStorage.getItem(preference);
    return saved === 'configured' ? saved : findGenerationProfile(saved)?.id ?? null;
  } catch {
    return null;
  }
}

export function useGenerationProfile(active: boolean) {
  const [choice, setChoice] = useState(readChoice);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [temporary, setTemporary] = useState(false);

  useEffect(() => {
    if (!active) return;
    if (!temporary) setChoice(readChoice());
    const controller = new AbortController();
    setLoading(true);
    fetch('/api/ai/models', {
      headers: { 'x-testpilot-action': 'qa-ai-models-read' },
      signal: controller.signal
    }).then(async response => {
      if (!response.ok) throw new Error();
      const body = await response.json();
      if (!body.available || !Array.isArray(body.models) || typeof body.model !== 'string') throw new Error();
      if (!controller.signal.aborted) {
        setCatalog({ model: body.model, names: body.models.map((m: {name: string}) => m.name) });
      }
    }).catch(() => {
      if (!controller.signal.aborted) setCatalog(null);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [active, revision, temporary]);

  function choose(value: Choice) {
    setChoice(value);
    try {
      localStorage.setItem(preference, value);
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  }
  const selected = findGenerationProfile(choice ?? (catalog?.model === findGenerationProfile('balanced')?.model
    ? 'balanced' : 'configured'));
  const model = selected?.model ?? catalog?.model;
  return {
    profile: selected?.id, selected, catalog, model, loading, temporary, choose,
    ready: !loading && !!model && !!catalog?.names.includes(model),
    refresh: () => setRevision(value => value + 1)
  };
}

export function GenerationProfiles({ state, busy }: {
  state: ReturnType<typeof useGenerationProfile>;
  busy: boolean;
}) {
  const group = useId();
  const { selected, model, loading, catalog, ready } = state;
  return (
    <fieldset className="generation-profiles" disabled={busy} aria-describedby={group + '-status'}>
      <legend>Perfil de generación</legend>
      <div className="profile-options">
        {generationProfiles.map(profile => {
          const Icon = icons[profile.id];
          const missing = !loading && catalog && !catalog.names.includes(profile.model);
          return (
            <label key={profile.id}>
              <input type="radio" name={group} value={profile.id}
                checked={selected?.id === profile.id}
                onChange={() => state.choose(profile.id)} />
              <span><Icon size={16} aria-hidden="true" />{profile.label}
                {missing && <small>Sin instalar</small>}
              </span>
            </label>
          );
        })}
      </div>
      <div className="profile-detail" id={group + '-status'} role="status">
        <div>
          <strong>{loading ? 'Consultando Ollama…' : model ?? 'Ollama sin conexión'}</strong>
          <div>{!catalog && !loading ? 'Inicia Ollama y actualiza la lista.'
            : !loading && !ready ? 'Instala este modelo o selecciona otro perfil.'
            : selected?.description ?? 'Usa el modelo de Configuración sin cambiarlo.'}</div>
          {state.temporary && <div>La selección solo se conserva mientras esta vista esté abierta.</div>}
        </div>
        <button className="profile-refresh" type="button" title="Actualizar modelos"
          aria-label="Actualizar modelos" disabled={loading} onClick={state.refresh}>
          <RefreshCw size={15} aria-hidden="true" />
        </button>
      </div>
      {selected && <button type="button" className="profile-reset"
        onClick={() => state.choose('configured')}>Usar modelo de Configuración</button>}
    </fieldset>
  );
}
