import { useQuery } from '@tanstack/react-query';

import { api } from './client';
import { PAGE, fetchAll, unwrap } from './queries';
import type {
  EvaluationMetric,
  EvaluationRun,
  EvaluationRunDetail,
  EvaluationScenario,
} from './types';

export function useEvalRuns() {
  return useQuery({
    queryKey: ['evaluation', 'runs'],
    queryFn: () =>
      fetchAll<EvaluationRun>((offset) =>
        unwrap(api.GET('/api/v1/evaluation/runs', { params: { query: { limit: PAGE, offset } } })),
      ),
  });
}

export function useEvalRun(id: number | null) {
  return useQuery({
    queryKey: ['evaluation', 'run', id],
    enabled: id !== null,
    queryFn: (): Promise<EvaluationRunDetail> =>
      unwrap(
        api.GET('/api/v1/evaluation/runs/{run_id}', { params: { path: { run_id: id ?? 0 } } }),
      ),
  });
}

/** The held-out test metrics (every method variant), or the missing-data sweep. */
export function useEvalMetrics(id: number | null, sweep: boolean) {
  return useQuery({
    queryKey: ['evaluation', 'metrics', id, sweep],
    enabled: id !== null,
    queryFn: () =>
      fetchAll<EvaluationMetric>((offset) =>
        unwrap(
          api.GET('/api/v1/evaluation/runs/{run_id}/metrics', {
            params: {
              path: { run_id: id ?? 0 },
              query: { split: 'test', sweep, limit: PAGE, offset },
            },
          }),
        ),
      ),
  });
}

export function useEvalScenarios(id: number | null, kind: string | null) {
  return useQuery({
    queryKey: ['evaluation', 'scenarios', id, kind],
    enabled: id !== null,
    queryFn: () =>
      fetchAll<EvaluationScenario>((offset) =>
        unwrap(
          api.GET('/api/v1/evaluation/runs/{run_id}/scenarios', {
            params: {
              path: { run_id: id ?? 0 },
              query: { kind: kind ?? undefined, split: 'test', limit: PAGE, offset },
            },
          }),
        ),
      ),
  });
}
