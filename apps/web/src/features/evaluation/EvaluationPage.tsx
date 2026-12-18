import { createColumnHelper } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useEvalMetrics, useEvalRun, useEvalRuns, useEvalScenarios } from '../../api/evaluation';
import type { EvaluationRun, EvaluationScenario } from '../../api/types';
import {
  KINDS,
  SWEEP_METRICS,
  digits,
  indexMetrics,
  isPercentageMetric,
  lookup,
  metricsForKind,
  show,
  viewOf,
  type Kind,
} from '../../lib/evaluation';
import { formatDateTime, formatNumber } from '../../lib/format';
import { PageHeader } from '../../pages/PageHeader';
import { Badge } from '../../ui/Badge';
import { Banner } from '../../ui/Banner';
import { LineChartBox, type ChartRow } from '../../ui/Chart';
import { DataTable } from '../../ui/DataTable';
import { Select } from '../../ui/Select';
import { EmptyState, ErrorState, Skeleton } from '../../ui/States';

const METHODS = ['A', 'B', 'C', 'C_high'] as const;
const runColumn = createColumnHelper<EvaluationRun>();
const scenarioColumn = createColumnHelper<EvaluationScenario>();

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="rounded border border-border bg-panel p-4">
      <h2 id={id} className="mb-3 text-md font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A value with its interval underneath, and a small bar that shows where the interval sits on a
 *  0 to 1 scale when the metric has one. */
function Cell({ value, interval }: { value: string; interval: string | null }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-col">
      <span className="mono tnum font-medium">{value}</span>
      <span className="text-xs text-muted tnum">
        {interval ? t('evaluation.interval', { range: interval }) : t('evaluation.noInterval')}
      </span>
    </span>
  );
}

/** Validation of methods A, B and C on synthetic scenarios with known ground truth. Everything
 *  here is simulated and says so. There is no single accuracy figure: each measure has its own
 *  interval, and the page lists where C is not clearly better. */
export function EvaluationPage() {
  const { t } = useTranslation();
  const runs = useEvalRuns();
  const [chosen, setChosen] = useState<number | null>(null);
  const [kind, setKind] = useState<Kind | 'all'>('all');
  const [sweepMetric, setSweepMetric] = useState<(typeof SWEEP_METRICS)[number]>('sensitivity');

  const ordered = useMemo(
    () => [...(runs.data ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [runs.data],
  );
  const runId = chosen ?? ordered[0]?.id ?? null;
  const run = useEvalRun(runId);
  const testMetrics = useEvalMetrics(runId, false);
  const sweep = useEvalMetrics(runId, true);
  const scenarios = useEvalScenarios(runId, kind === 'all' ? null : kind);

  const view = useMemo(() => (run.data ? viewOf(run.data.report) : null), [run.data]);
  const index = useMemo(() => indexMetrics(testMetrics.data ?? []), [testMetrics.data]);
  const sweepIndex = useMemo(() => indexMetrics(sweep.data ?? []), [sweep.data]);
  const metrics = metricsForKind(kind);
  const number = (metric: string) => (v: number) =>
    formatNumber(v, {
      maximumFractionDigits: digits(metric),
      minimumFractionDigits: digits(metric),
    });
  const clusterVariant = view?.headline.C ?? '';
  const r2Checks = [
    {
      key: 'detection',
      metric: 'sensitivity',
      target: t('evaluation.r2.detectionTarget'),
      result: lookup(index, clusterVariant, 'sensitivity'),
    },
    {
      key: 'falseAlarm',
      metric: 'false_alarm_scenario_rate',
      target: t('evaluation.r2.falseAlarmTarget'),
      result: lookup(index, clusterVariant, 'false_alarm_scenario_rate'),
    },
    {
      key: 'delay',
      metric: 'detection_delay_median_hours',
      target: t('evaluation.r2.delayTarget'),
      result: lookup(index, clusterVariant, 'detection_delay_median_hours'),
    },
  ] as const;
  const r2Status = (key: string, value: number | null | undefined) => {
    if (typeof value !== 'number') return 'notMeasured';
    if (key === 'detection') return value >= 0.85 ? 'pass' : 'fail';
    if (key === 'falseAlarm') return value <= 0.1 ? 'pass' : 'fail';
    return 'measured';
  };

  const robustness = useMemo(() => {
    if (!view) return { rows: [] as ChartRow[], summary: '' };
    const scale = isPercentageMetric(sweepMetric) ? 100 : 1;
    const rows: ChartRow[] = view.missingRates.map((rate) => {
      const row: ChartRow = { x: rate * 100 };
      for (const label of ['A', 'B', 'C'] as const) {
        const m = lookup(sweepIndex, view.headline[label] ?? '', sweepMetric, rate);
        row[label] = m?.value === null || m?.value === undefined ? null : m.value * scale;
        row[`${label}_lo`] =
          m?.ci_low === null || m?.ci_low === undefined ? null : m.ci_low * scale;
        row[`${label}_hi`] =
          m?.ci_high === null || m?.ci_high === undefined ? null : m.ci_high * scale;
      }
      return row;
    });
    const first = rows[0];
    const last = rows.at(-1);
    const fmt = (value: number) => `${number(sweepMetric)(value)}${scale === 100 ? '%' : ''}`;
    const parts = (['A', 'B', 'C'] as const).map((label) => {
      const a = first?.[label];
      const b = last?.[label];
      return typeof a === 'number' && typeof b === 'number'
        ? t('evaluation.robust.part', {
            method: t(`evaluation.methods.${label}`),
            from: fmt(a),
            to: fmt(b),
          })
        : t('evaluation.robust.partNone', { method: t(`evaluation.methods.${label}`) });
    });
    return {
      rows,
      summary: `${t('evaluation.robust.lead', { metric: t(`evaluation.metric.${sweepMetric}`) })} ${parts.join(' ')}`,
    };
  }, [view, sweepIndex, sweepMetric, t]);

  const runColumns = [
    runColumn.accessor('id', { header: t('evaluation.runs.id'), meta: { kind: 'num' } }),
    runColumn.accessor('created_at', {
      header: t('evaluation.runs.created'),
      cell: (info) => formatDateTime(info.getValue()),
    }),
    runColumn.accessor('seeds', { header: t('evaluation.runs.seeds'), meta: { kind: 'num' } }),
    runColumn.accessor('scenario_count', {
      header: t('evaluation.runs.scenarios'),
      meta: { kind: 'num' },
    }),
    runColumn.accessor('selected_model', {
      header: t('evaluation.runs.model'),
      cell: (info) => t(`evaluation.model.${info.getValue()}`, { defaultValue: info.getValue() }),
    }),
    runColumn.accessor('duration_seconds', {
      header: t('evaluation.runs.duration'),
      meta: { kind: 'num' },
      cell: (info) => `${formatNumber(info.getValue(), { maximumFractionDigits: 0 })} s`,
    }),
    runColumn.accessor('data_origin', {
      header: t('evaluation.runs.origin'),
      cell: () => <Badge tone="simulated">{t('evaluation.simulated')}</Badge>,
    }),
  ];

  const scenarioColumns = [
    scenarioColumn.accessor('kind', {
      header: t('evaluation.scenarios.kind'),
      cell: (info) => t(`evaluation.kind.${info.getValue()}`, { defaultValue: info.getValue() }),
    }),
    scenarioColumn.accessor('campaign', {
      header: t('evaluation.scenarios.campaign'),
      meta: { kind: 'num' },
    }),
    scenarioColumn.accessor('run_index', {
      header: t('evaluation.scenarios.index'),
      meta: { kind: 'num' },
    }),
    scenarioColumn.accessor('seed', {
      header: t('evaluation.scenarios.seed'),
      meta: { kind: 'num' },
    }),
    scenarioColumn.accessor((row) => row.labels.length, {
      id: 'events',
      header: t('evaluation.scenarios.events'),
      meta: { kind: 'num' },
    }),
  ];

  return (
    <>
      <PageHeader title={t('nav.evaluation')} description={t('pages.evaluation.description')} />

      <Banner tone="warning" title={t('evaluation.simBannerTitle')} className="mb-4" role="note">
        {t('evaluation.simBannerBody')}
      </Banner>

      {runs.isPending ? (
        <div
          role="status"
          aria-busy="true"
          aria-label={t('common.loading')}
          className="flex flex-col gap-4"
        >
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : runs.isError ? (
        <ErrorState
          title={t('evaluation.loadError')}
          onRetry={() => {
            void runs.refetch();
          }}
        >
          {runs.error.message}
        </ErrorState>
      ) : ordered.length === 0 ? (
        <EmptyState title={t('evaluation.emptyTitle')}>{t('evaluation.emptyBody')}</EmptyState>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex flex-col gap-1">
              <label htmlFor="eval-run" className="text-sm font-medium">
                {t('evaluation.runLabel')}
              </label>
              <Select
                id="eval-run"
                value={String(runId ?? '')}
                onValueChange={(value) => {
                  setChosen(Number(value));
                }}
                className="w-72"
                options={ordered.map((r) => ({
                  value: String(r.id),
                  label: t('evaluation.runOption', {
                    id: r.id,
                    when: formatDateTime(r.created_at),
                  }),
                }))}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="eval-kind" className="text-sm font-medium">
                {t('evaluation.kindLabel')}
              </label>
              <Select
                id="eval-kind"
                value={kind}
                onValueChange={(value) => {
                  setKind(value as Kind | 'all');
                }}
                className="w-64"
                options={[
                  { value: 'all', label: t('evaluation.kind.all') },
                  ...KINDS.map((k) => ({ value: k, label: t(`evaluation.kind.${k}`) })),
                ]}
              />
            </div>
          </div>

          {run.isPending || testMetrics.isPending ? (
            <Skeleton className="h-48 w-full" />
          ) : run.isError || testMetrics.isError ? (
            <ErrorState
              title={t('evaluation.runError')}
              onRetry={() => {
                void run.refetch();
                void testMetrics.refetch();
              }}
            >
              {(run.error ?? testMetrics.error)?.message}
            </ErrorState>
          ) : (
            <>
              <Section id="e-r2" title={t('evaluation.r2.title')}>
                <p className="mb-3 mt-0 text-sm text-muted">{t('evaluation.r2.note')}</p>
                <div className="grid gap-3 md:grid-cols-3">
                  {r2Checks.map((check) => {
                    const shown = show(check.result, check.metric, number(check.metric));
                    const status = r2Status(check.key, check.result?.value);
                    return (
                      <div key={check.key} className="rounded border border-border bg-sunken p-3">
                        <h3 className="mb-1 mt-0 text-sm font-semibold">
                          {t(`evaluation.r2.${check.key}`)}
                        </h3>
                        <p className="mb-2 mt-0 text-xs text-muted">{check.target}</p>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <Cell {...shown} />
                          <Badge
                            tone={
                              status === 'pass'
                                ? 'ok'
                                : status === 'fail'
                                  ? 'alert'
                                  : status === 'measured'
                                    ? 'neutral'
                                    : 'watch'
                            }
                          >
                            {t(`evaluation.r2.${status}`)}
                          </Badge>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Section>

              <Section id="e-table" title={t('evaluation.tableTitle')}>
                <p className="mb-3 mt-0 text-sm text-muted">
                  {t('evaluation.tableNote', {
                    label: view?.label ?? '',
                    scenarios: view?.testScenarios ?? 0,
                  })}
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-base">
                    <caption className="sr-only">{t('evaluation.tableTitle')}</caption>
                    <thead>
                      <tr>
                        <th
                          scope="col"
                          className="border-b border-border py-2 pr-4 text-left font-medium"
                        >
                          {t('evaluation.method')}
                        </th>
                        {metrics.map((m) => (
                          <th
                            key={m}
                            scope="col"
                            className="border-b border-border py-2 pr-4 text-left font-medium"
                          >
                            {t(`evaluation.metric.${m}`)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {METHODS.map((method) => (
                        <tr key={method}>
                          <th
                            scope="row"
                            className="border-b border-border py-2 pr-4 text-left font-medium"
                          >
                            {t(`evaluation.methods.${method}`)}
                          </th>
                          {metrics.map((m) => {
                            const shown = show(
                              lookup(index, view?.headline[method] ?? '', m),
                              m,
                              number(m),
                            );
                            return (
                              <td key={m} className="border-b border-border py-2 pr-4 align-top">
                                <Cell {...shown} />
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {kind === 'isolated' && (
                  <p className="mb-0 mt-3 text-sm">{t('evaluation.isolatedNote')}</p>
                )}
                <p className="mb-0 mt-3 text-xs text-muted">{t('evaluation.intervalNote')}</p>
              </Section>

              <Section id="e-compare" title={t('evaluation.compareTitle')}>
                <p className="mb-3 mt-0 text-sm text-muted">{t('evaluation.compareNote')}</p>
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-base">
                  {(view?.comparison ?? []).flatMap((group) =>
                    group.rows.map((r) => (
                      <li key={`${group.against}-${r.metric}`}>
                        {t('evaluation.verdict', {
                          metric: t(`evaluation.metric.${r.metric}`, { defaultValue: r.metric }),
                          result: t(`evaluation.verdicts.${r.verdict}`, {
                            against: group.against,
                          }),
                        })}
                      </li>
                    )),
                  )}
                </ul>
                {view?.selectionReason && (
                  <p className="mb-0 mt-3 text-sm text-muted">
                    {t('evaluation.modelChoice', { reason: view.selectionReason })}
                  </p>
                )}
              </Section>

              <Section id="e-robust" title={t('evaluation.robustTitle')}>
                <div className="mb-4 flex flex-col gap-1">
                  <label htmlFor="sweep-metric" className="text-sm font-medium">
                    {t('evaluation.sweepMetric')}
                  </label>
                  <Select
                    id="sweep-metric"
                    value={sweepMetric}
                    onValueChange={(value) => {
                      setSweepMetric(value as (typeof SWEEP_METRICS)[number]);
                    }}
                    className="w-72"
                    options={SWEEP_METRICS.map((m) => ({
                      value: m,
                      label: t(`evaluation.metric.${m}`),
                    }))}
                  />
                </div>
                {sweep.isPending ? (
                  <Skeleton className="h-56 w-full" />
                ) : sweep.isError ? (
                  <ErrorState
                    title={t('evaluation.sweepError')}
                    onRetry={() => {
                      void sweep.refetch();
                    }}
                  >
                    {sweep.error.message}
                  </ErrorState>
                ) : (
                  <LineChartBox
                    title={t('evaluation.robustChart', {
                      metric: t(`evaluation.metric.${sweepMetric}`),
                    })}
                    summary={robustness.summary}
                    rows={robustness.rows}
                    xKey="x"
                    formatX={(v) => `${formatNumber(v, { maximumFractionDigits: 0 })}%`}
                    formatY={(value) =>
                      `${number(sweepMetric)(value)}${isPercentageMetric(sweepMetric) ? '%' : ''}`
                    }
                    xLabel={t('evaluation.missingAxis')}
                    series={[
                      {
                        key: 'A',
                        label: t('evaluation.methods.A'),
                        colour: 'muted',
                        dash: '2 4',
                        low: 'A_lo',
                        high: 'A_hi',
                      },
                      {
                        key: 'B',
                        label: t('evaluation.methods.B'),
                        colour: 'ink',
                        dash: '6 3',
                        low: 'B_lo',
                        high: 'B_hi',
                      },
                      {
                        key: 'C',
                        label: t('evaluation.methods.C'),
                        colour: 'accent',
                        low: 'C_lo',
                        high: 'C_hi',
                      },
                    ]}
                    height={260}
                    dots
                  />
                )}
                {view?.robustnessNote && (
                  <p className="mb-0 mt-3 text-xs text-muted">{view.robustnessNote}</p>
                )}
              </Section>

              <Section id="e-scenarios" title={t('evaluation.scenariosTitle')}>
                <p className="mb-3 mt-0 text-sm text-muted">{t('evaluation.scenariosNote')}</p>
                <DataTable
                  caption={t('evaluation.scenariosCaption')}
                  columns={scenarioColumns}
                  data={scenarios.data ?? []}
                  getRowId={(row) => String(row.id)}
                  loading={scenarios.isPending}
                  error={
                    scenarios.isError
                      ? {
                          title: t('evaluation.scenarios.loadError'),
                          message: scenarios.error.message,
                          onRetry: () => {
                            void scenarios.refetch();
                          },
                        }
                      : undefined
                  }
                  emptyTitle={t('evaluation.scenarios.emptyTitle')}
                  hideFilter
                  pageSize={10}
                />
              </Section>
            </>
          )}

          <Section id="e-history" title={t('evaluation.historyTitle')}>
            <DataTable
              caption={t('evaluation.historyCaption')}
              columns={runColumns}
              data={ordered}
              getRowId={(row) => String(row.id)}
              emptyTitle={t('evaluation.emptyTitle')}
              onRowActivate={(row) => {
                setChosen(row.id);
              }}
              hideFilter
              pageSize={10}
            />
            <p className="mb-0 mt-2 text-xs text-muted">{t('evaluation.historyNote')}</p>
          </Section>
        </div>
      )}
    </>
  );
}
