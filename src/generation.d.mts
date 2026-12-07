import type { Analysis, TestCase } from './plan';
export interface GenerationProgress {
  phase: 'generating' | 'recovering' | 'completed';
  completedBatches: number;
  totalBatches: number;
  casesGenerated: number;
}
export function generateTestPlan(requirements: string, options?: {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: GenerationProgress) => void;
}): Promise<Analysis & {cases: TestCase[]; provider?: string}>;