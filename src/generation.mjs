import { findGenerationProfile } from '../shared/generation-profiles.mjs';
import { GENERATION_CLIENT_TIMEOUT_MS } from '../shared/generation-config.mjs';

async function readProgressStream(response, onProgress) {
  if (!response.body) throw new Error('El servidor no inició el progreso de generación.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result;

  const processLine = line => {
    if (!line.trim()) return;
    let event;
    try { event = JSON.parse(line); } catch {
      throw new Error('El servidor devolvió progreso inválido. Tu plan anterior se conserva.');
    }
    if (event.type === 'progress') {
      if (
        !['generating', 'recovering', 'completed'].includes(event.phase) ||
        !Number.isInteger(event.completedBatches) ||
        !Number.isInteger(event.totalBatches) ||
        !Number.isInteger(event.casesGenerated)
      ) throw new Error('El servidor devolvió progreso inválido. Tu plan anterior se conserva.');
      onProgress({
        phase: event.phase,
        completedBatches: event.completedBatches,
        totalBatches: event.totalBatches,
        casesGenerated: event.casesGenerated
      });
    } else if (event.type === 'result') {
      result = event.result;
    } else if (event.type === 'error') {
      throw new Error(typeof event.error === 'string'
        ? event.error
        : 'No pudimos generar el plan. Tu plan anterior se conserva.');
    } else {
      throw new Error('El servidor devolvió un evento desconocido. Tu plan anterior se conserva.');
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) processLine(line);
    if (done) break;
  }
  if (buffer.trim()) processLine(buffer);
  if (!result) throw new Error('La generación terminó sin un resultado. Tu plan anterior se conserva.');
  return result;
}

// The previous plan is changed only after this function resolves successfully.
export async function generateTestPlan(requirements, {
  profile,
  fetchImpl = fetch,
  timeoutMs = GENERATION_CLIENT_TIMEOUT_MS,
  signal: externalSignal,
  onProgress
} = {}) {
  const policy = findGenerationProfile(profile);
  if (profile !== undefined && !policy) throw new Error('Perfil de generación desconocido.');
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(new DOMException('Generation timed out.', 'TimeoutError')),
    timeoutMs
  );
  const abort = () => controller.abort(externalSignal.reason);
  if (externalSignal?.aborted) abort();
  else externalSignal?.addEventListener('abort', abort, { once: true });

  const isCoverageValid = (coverage, cases) => {
    if (
      !coverage || !Array.isArray(coverage.criteria) ||
      !Number.isInteger(coverage.totalCriteria) ||
      coverage.totalCriteria !== coverage.criteria.length ||
      !Number.isInteger(coverage.coveredCriteria) ||
      !Array.isArray(coverage.uncoveredCriteria) ||
      typeof coverage.complete !== 'boolean' ||
      (coverage.reviewStatus !== undefined && coverage.reviewStatus !== 'pending_qa_review')
    ) return false;

    const criterionIds = new Set();
    const testCaseIds = new Set(cases.map(item => item.id));
    for (const criterion of coverage.criteria) {
      if (
        !criterion || typeof criterion.id !== 'string' ||
        criterionIds.has(criterion.id) || typeof criterion.text !== 'string' ||
        !Array.isArray(criterion.caseIds) ||
        criterion.caseIds.some(id => !testCaseIds.has(id))
      ) return false;
      criterionIds.add(criterion.id);
    }

    const uncovered = coverage.criteria.filter(item => !item.caseIds.length);
    const actualUncoveredIds = new Set(coverage.uncoveredCriteria.map(item => item?.id));
    const coveredCriteria = coverage.criteria.length - uncovered.length;
    return coverage.coveredCriteria === coveredCriteria &&
      coverage.complete === (uncovered.length === 0) &&
      actualUncoveredIds.size === uncovered.length &&
      uncovered.every(item => actualUncoveredIds.has(item.id)) &&
      coverage.uncoveredCriteria.every(item =>
        item && typeof item.id === 'string' &&
        typeof item.text === 'string' && criterionIds.has(item.id)
      ) &&
      cases.every(item =>
        item.criterionIds === undefined ||
        (Array.isArray(item.criterionIds) && item.criterionIds.length > 0 &&
          item.criterionIds.every(id => criterionIds.has(id)))
      );
  };

  const isMetricsValid = metrics => metrics === undefined || (
    metrics && Number.isInteger(metrics.durationMs) && metrics.durationMs >= 0 &&
    Number.isInteger(metrics.initialBatchCount) && metrics.initialBatchCount >= 1 &&
    Number.isInteger(metrics.recoveryBatchCount) && metrics.recoveryBatchCount >= 0 &&
    Number.isInteger(metrics.totalBatchCount) &&
    metrics.totalBatchCount === metrics.initialBatchCount + metrics.recoveryBatchCount &&
    (metrics.inputTokens === null || Number.isInteger(metrics.inputTokens)) &&
    (metrics.outputTokens === null || Number.isInteger(metrics.outputTokens)) &&
    (metrics.retryCount === undefined || (Number.isInteger(metrics.retryCount) && metrics.retryCount >= 0)) &&
    (metrics.validationErrorCount === undefined || (Number.isInteger(metrics.validationErrorCount) && metrics.validationErrorCount >= 0)) &&
    (metrics.errorCount === undefined || (Number.isInteger(metrics.errorCount) && metrics.errorCount >= 0))
  );

  try {
    const wantsProgress = typeof onProgress === 'function';
    const response = await fetchImpl('/api/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(wantsProgress ? { Accept: 'application/x-ndjson' } : {})
      },
      body: JSON.stringify({ requirements, profile }),
      signal: controller.signal
    });
    let result;
    const contentType = response.headers.get('content-type') || '';
    if (wantsProgress && response.ok && contentType.startsWith('application/x-ndjson')) {
      result = await readProgressStream(response, onProgress);
    } else {
      try { result = await response.json(); } catch {
        throw new Error('No pudimos leer la respuesta del servidor. Tu plan anterior se conserva.');
      }
    }
    if (!response.ok) throw new Error(typeof result?.error === 'string'
      ? result.error
      : 'No pudimos generar el plan. Tu plan anterior se conserva.');
    if (
      !result || !Array.isArray(result.cases) ||
      !result.cases.every(item => item &&
        ['id', 'title', 'kind', 'priority', 'steps', 'expected']
          .every(key => typeof item[key] === 'string') &&
        item.status === 'pending') ||
      new Set(result.cases.map(item => item.id)).size !== result.cases.length ||
      typeof result.model !== 'string' ||
      (policy && (result.profile !== profile || result.model !== policy.model)) ||
      !Array.isArray(result.clarifications) || !Array.isArray(result.assumptions) ||
      ![...result.clarifications, ...result.assumptions].every(item => typeof item === 'string') ||
      (!result.cases.length && (!result.clarifications.length || !result.coverage)) ||
      (result.coverage && !isCoverageValid(result.coverage, result.cases)) ||
      !isMetricsValid(result.metrics)
    ) {
      throw new Error('El plan recibido no es válido. Tu plan anterior se conserva.');
    }
    return result;
  } catch (error) {
    if (externalSignal?.aborted) throw new Error('La generación fue cancelada. Tu plan anterior se conserva.');
    if (controller.signal.aborted) throw new Error('La generación superó el límite de tiempo. Tu plan anterior se conserva.');
    if (error instanceof TypeError) throw new Error('No pudimos conectar con el servidor. Verifica que la terminal siga abierta.');
    throw error;
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', abort);
  }
}