import type {
  RequestResult,
  RunStatus
} from './postmanContracts';
import { isValidRunResult } from './postmanContracts';

export interface HistoryRecord {
  id: string;
  schemaVersion: 1;
  collectionName: string;
  executedAt: string;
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
  requestResults: RequestResult[];
  exitCode: number;
  engine: 'postman-cli';
}

export type HistorySummary = Omit<
  HistoryRecord,
  'requestResults'
>;

export interface HistoryPage {
  items: HistorySummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface FailureAnalysisReport {
  confirmedFacts: string[];
  analysis: {
    incidentSummary: string;
    possibleRootCauses: Array<{
      hypothesis: string;
      confidence: 'low' | 'medium' | 'high';
      evidenceFactIndices: number[];
    }>;
    diagnosticRecommendations: string[];
    correctiveActions: string[];
    additionalTests: Array<{
      title: string;
      rationale: string;
    }>;
    limitations: string[];
  };
  model: string;
  disclaimer: string;
}

export interface HistoryComparison {
  comparable: boolean;
  reason?: string;
  sameRequestSet?: boolean;
  metrics?: {
    passedAssertionsDelta: number;
    failedAssertionsDelta: number;
    durationDeltaMs: number | null;
    averageResponseDeltaMs: number | null;
  } | null;
  requestChanges?: Array<{
    name: string;
    method: string;
    previous: {
      name: string;
      method: string;
      status: string;
      statusCode: number | null;
    };
    current: {
      name: string;
      method: string;
      status: string;
      statusCode: number | null;
    };
  }>;
  newFailures?: Array<{
    name: string;
    method: string;
    previous: object;
    current: object;
  }>;
  resolvedFailures?: Array<{
    name: string;
    method: string;
    previous: object;
    current: object;
  }>;
  added?: Array<{
    name: string;
    method: string;
    status: string;
    statusCode: number | null;
  }>;
  removed?: Array<{
    name: string;
    method: string;
    status: string;
    statusCode: number | null;
  }>;
  possibleRegressions?: string[];
  limitations?: string[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value);
}

function isOptionalMetric(value: unknown): value is number | null {
  return value === null ||
    (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

export function isHistorySummary(
  value: unknown
): value is HistorySummary {
  if (!isObject(value)) return false;
  return (
    typeof value.id === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.id) &&
    value.schemaVersion === 1 &&
    typeof value.collectionName === 'string' &&
    typeof value.executedAt === 'string' &&
    Number.isFinite(Date.parse(value.executedAt)) &&
    ['passed', 'failed', 'error', 'incomplete', 'inconclusive']
      .includes(String(value.status)) &&
    [
      value.requests,
      value.requestErrors,
      value.assertions,
      value.passed,
      value.failed,
      value.scriptErrors,
      value.iterationErrors,
      value.exitCode
    ].every(item =>
      Number.isSafeInteger(item) && Number(item) >= 0
    ) &&
    typeof value.durationMs === 'number' &&
    Number.isFinite(value.durationMs) &&
    value.durationMs >= 0 &&
    isOptionalMetric(value.averageResponseMs) &&
    (
      value.successRate === null ||
      (
        typeof value.successRate === 'number' &&
        Number.isFinite(value.successRate) &&
        value.successRate >= 0 &&
        value.successRate <= 100
      )
    ) &&
    value.engine === 'postman-cli'
  );
}

export function isHistoryPage(value: unknown): value is HistoryPage {
  if (!isObject(value)) return false;
  return (
    Array.isArray(value.items) &&
    value.items.every(isHistorySummary) &&
    Number.isSafeInteger(value.total) &&
    Number(value.total) >= 0 &&
    Number.isSafeInteger(value.limit) &&
    Number(value.limit) >= 1 &&
    Number.isSafeInteger(value.offset) &&
    Number(value.offset) >= 0
  );
}

export function isHistoryRecord(value: unknown): value is HistoryRecord {
  if (
    !isObject(value) ||
    !isHistorySummary(value) ||
    !isValidRunResult(value)
  ) return false;
  return (
    Array.isArray(value.requestResults) &&
    value.requestResults.length <= value.requests &&
    value.requestResults.every((request: unknown) =>
      isObject(request) &&
      typeof request.name === 'string' &&
      typeof request.method === 'string' &&
      typeof request.fingerprint === 'string' &&
      typeof request.status === 'string' &&
      (
        request.statusCode === null ||
        typeof request.statusCode === 'number'
      ) &&
      (
        request.durationMs === null ||
        typeof request.durationMs === 'number'
      ) &&
      Array.isArray(request.assertions) &&
      Array.isArray(request.errors)
    )
  );
}

export function isFailureAnalysisReport(
  value: unknown
): value is FailureAnalysisReport {
  if (!isObject(value) || !isObject(value.analysis)) return false;
  const analysis = value.analysis;
  const confirmedFacts = value.confirmedFacts;
  return (
    Array.isArray(confirmedFacts) &&
    confirmedFacts.every(item => typeof item === 'string') &&
    typeof value.model === 'string' &&
    typeof value.disclaimer === 'string' &&
    typeof analysis.incidentSummary === 'string' &&
    Array.isArray(analysis.possibleRootCauses) &&
    analysis.possibleRootCauses.every(cause =>
      isObject(cause) &&
      typeof cause.hypothesis === 'string' &&
      ['low', 'medium', 'high'].includes(String(cause.confidence)) &&
      Array.isArray(cause.evidenceFactIndices) &&
      cause.evidenceFactIndices.every(index =>
        Number.isSafeInteger(index) &&
        Number(index) >= 0 &&
        Number(index) < confirmedFacts.length
      )
    ) &&
    Array.isArray(analysis.diagnosticRecommendations) &&
    analysis.diagnosticRecommendations.every(item =>
      typeof item === 'string'
    ) &&
    Array.isArray(analysis.correctiveActions) &&
    analysis.correctiveActions.every(item => typeof item === 'string') &&
    Array.isArray(analysis.additionalTests) &&
    analysis.additionalTests.every(test =>
      isObject(test) &&
      typeof test.title === 'string' &&
      typeof test.rationale === 'string'
    ) &&
    Array.isArray(analysis.limitations) &&
    analysis.limitations.every(item => typeof item === 'string')
  );
}
