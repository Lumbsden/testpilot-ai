export const generationProfiles = Object.freeze([
  Object.freeze({
    id: 'fast', label: 'Rápido', model: 'nemotron-3-nano:4b',
    description: 'Una pasada para obtener un primer borrador.',
    recovery: 'none'
  }),
  Object.freeze({
    id: 'balanced', label: 'Equilibrado', model: 'qwen3:4b',
    description: 'Recupera en grupo los criterios omitidos.',
    recovery: 'batch'
  }),
  Object.freeze({
    id: 'exhaustive', label: 'Exhaustivo', model: 'qwen3:4b',
    description: 'Revisa cada omisión por separado. Puede tardar más.',
    recovery: 'individual'
  })
]);

export function findGenerationProfile(id) {
  return generationProfiles.find(profile => profile.id === id);
}

export function resolveProfileChoice(saved) {
  return saved === 'configured' ? saved : findGenerationProfile(saved)?.id ?? 'exhaustive';
}
