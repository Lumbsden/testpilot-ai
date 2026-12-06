export type RunStatus =
  | 'passed'
  | 'failed'
  | 'error'
  | 'incomplete'
  | 'inconclusive';

export interface RunResult {
  status: RunStatus;
  requests: number;
  requestErrors: number;
  assertions: number;
  passed: number;
  failed: number;
  scriptErrors: number;
  iterationErrors: number;
  durationMs: number;
  averageResponseMs: number | null;
  successRate: number | null;
  exitCode: number;
  engine: string;
  requestResults: RequestResult[];
  history?: {
    saved: boolean;
    id?: string;
    message?: string;
  };
}

export type RequestResultStatus =
  | 'passed'
  | 'assertion-failed'
  | 'transport-error'
  | 'error';

export interface RequestAssertionResult {
  name: string;
  status: 'passed' | 'failed' | 'skipped';
}

export interface RequestExecutionError {
  code: string | null;
}

export interface RequestResult {
  name: string;
  method: string;
  fingerprint: string;
  status: RequestResultStatus;
  statusCode: number | null;
  durationMs: number | null;
  assertions: RequestAssertionResult[];
  errors: RequestExecutionError[];
}

export function isValidRunResult(
  value: unknown
): value is RunResult {
  if (!value || typeof value !== 'object') return false;
  const data = value as RunResult;

  return (
    data.engine === 'postman-cli' &&
    ['passed', 'failed', 'error', 'incomplete', 'inconclusive']
      .includes(data.status) &&
    [
      data.requests,
      data.requestErrors,
      data.assertions,
      data.passed,
      data.failed,
      data.scriptErrors,
      data.iterationErrors,
      data.exitCode
    ].every(n => Number.isSafeInteger(n) && n >= 0) &&
    data.passed + data.failed === data.assertions &&
    Number.isFinite(data.durationMs) &&
    data.durationMs >= 0 &&
    (
      data.averageResponseMs === null ||
      (
        Number.isFinite(data.averageResponseMs) &&
        data.averageResponseMs >= 0
      )
    ) &&
    (
      data.successRate === null ||
      (
        Number.isFinite(data.successRate) &&
        data.successRate >= 0 &&
        data.successRate <= 100
      )
    ) &&
    Array.isArray(data.requestResults) &&
    data.requestResults.length <= 100 &&
    (
      data.history === undefined ||
      (
        data.history !== null &&
        typeof data.history === 'object' &&
        typeof data.history.saved === 'boolean' &&
        (
          data.history.saved
            ? typeof data.history.id === 'string'
            : typeof data.history.message === 'string'
        )
      )
    ) &&
    data.requestResults.every(result =>
      result &&
      typeof result.name === 'string' &&
      result.name.length > 0 &&
      result.name.length <= 240 &&
      typeof result.method === 'string' &&
      /^[A-Z]{3,10}$/.test(result.method) &&
      typeof result.fingerprint === 'string' &&
      /^[a-f0-9]{64}$/.test(result.fingerprint) &&
      [
        'passed',
        'assertion-failed',
        'transport-error',
        'error'
      ].includes(result.status) &&
      (
        result.statusCode === null ||
        (
          Number.isSafeInteger(result.statusCode) &&
          result.statusCode >= 100 &&
          result.statusCode <= 599
        )
      ) &&
      (
        result.durationMs === null ||
        (
          Number.isFinite(result.durationMs) &&
          result.durationMs >= 0
        )
      ) &&
      Array.isArray(result.assertions) &&
      result.assertions.every(assertion =>
        assertion &&
        typeof assertion.name === 'string' &&
        assertion.name.length <= 240 &&
        ['passed', 'failed', 'skipped'].includes(assertion.status)
      ) &&
      Array.isArray(result.errors) &&
      result.errors.every(error =>
        error &&
        (
          error.code === null ||
          (
            typeof error.code === 'string' &&
            /^[A-Z0-9_]{1,48}$/.test(error.code)
          )
        )
      )
    )
  );
}

export interface ImportedRequest {
  name: string;
  method: string;
  url: string;
}

export interface CollectionPreview {
  status: 'validated';
  name: string;
  requestCount: number;
  requests: ImportedRequest[];
}
