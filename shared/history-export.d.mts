import type { HistoryRecord } from '../src/historyContracts.js';

export function createExecutionJsonExport(
  record: HistoryRecord,
  generatedAt?: string
): {
  schemaVersion: number;
  generatedAt: string;
  execution: Record<string, unknown>;
};

export function createExecutionCsvExport(
  record: HistoryRecord,
  generatedAt: string,
  escapeCsvCell: (value: unknown) => string
): string;
