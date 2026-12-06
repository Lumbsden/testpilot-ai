import type {
  HistoryComparison,
  HistoryRecord
} from '../src/historyContracts.js';

export function compareExecutionRecords(
  previous: HistoryRecord,
  current: HistoryRecord
): HistoryComparison;
