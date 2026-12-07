export const MAX_GENERATION_REQUIREMENT_CHARS = 10000;
export const MAX_GENERATION_BATCH_CASES = 3;
export const MAX_GENERATION_BATCH_CHARS = 2400;

export const DEFAULT_GENERATION_BATCH_TIMEOUT_MS = 300000;
export const DEFAULT_GENERATION_TOTAL_TIMEOUT_MS = 1200000;
export const MAX_GENERATION_BATCH_TIMEOUT_MS = 600000;
export const MAX_GENERATION_TOTAL_TIMEOUT_MS = 3600000;
export const GENERATION_CLIENT_TIMEOUT_MS =
  MAX_GENERATION_TOTAL_TIMEOUT_MS + 10000;

export function getGenerationTimeouts(environment = {}) {
  const parseTimeout = (key, fallback, maximum) => {
    const raw = environment[key];
    if (raw === undefined || raw === '') return fallback;
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 1000 || value > maximum) {
      throw new Error(`${key} debe estar entre 1000 y ${maximum} milisegundos.`);
    }
    return value;
  };

  const batchTimeoutMs = parseTimeout(
    'TESTPILOT_GENERATION_BATCH_TIMEOUT_MS',
    DEFAULT_GENERATION_BATCH_TIMEOUT_MS,
    MAX_GENERATION_BATCH_TIMEOUT_MS
  );
  const totalTimeoutMs = parseTimeout(
    'TESTPILOT_GENERATION_TOTAL_TIMEOUT_MS',
    DEFAULT_GENERATION_TOTAL_TIMEOUT_MS,
    MAX_GENERATION_TOTAL_TIMEOUT_MS
  );

  if (batchTimeoutMs > totalTimeoutMs) {
    throw new Error(
      'El timeout por lote no puede superar el timeout total de generación.'
    );
  }

  return { batchTimeoutMs, totalTimeoutMs };
}
