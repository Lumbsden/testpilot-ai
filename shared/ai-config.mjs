export const AI_PROVIDER_OLLAMA = 'ollama';
export const DEFAULT_AI_PROVIDER = AI_PROVIDER_OLLAMA;
export const DEFAULT_AI_MODEL = 'qwen3:4b';
export const OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const OLLAMA_TAGS_URL = `${OLLAMA_BASE_URL}/api/tags`;
export const OLLAMA_CHAT_URL = `${OLLAMA_BASE_URL}/api/chat`;

// Ollama model tags are local identifiers. No remote URL or credential is accepted.
export const AI_MODEL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u;

export function normalizeAiModel(value) {
  if (typeof value !== 'string') return null;
  const model = value.trim();
  return AI_MODEL_NAME_PATTERN.test(model) ? model : null;
}

export function normalizeOllamaModel(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const name = normalizeAiModel(value.name ?? value.model);
  if (!name) return null;
  const size = Number.isSafeInteger(value.size) && value.size >= 0 ? value.size : null;
  const modifiedAt = typeof value.modified_at === 'string' ? value.modified_at : null;
  const details = value.details && typeof value.details === 'object' && !Array.isArray(value.details)
    ? value.details
    : {};
  const parameterSize = typeof details.parameter_size === 'string'
    ? details.parameter_size
    : null;
  return { name, size, modifiedAt, parameterSize };
}

export function isInstalledModel(models, model) {
  return Array.isArray(models) && models.some(item => item?.name === model);
}
