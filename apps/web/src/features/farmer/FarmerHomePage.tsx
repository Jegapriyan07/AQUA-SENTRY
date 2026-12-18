import { AlertTriangle, Activity, FilePlus2, MapPinned } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';

import { useReadings } from '../../api/fleet';
import { useFarms } from '../../api/queries';
import { useMyOutbreakSignals, useRecentReports } from '../../api/reports';
import type { Farm, FarmerOutbreakSignal, ReadingDto, ReportDto } from '../../api/types';
import { formatDateTime, formatNumber } from '../../lib/format';
import { clusterRing } from '../../lib/geo';
import { reportingFromAge } from '../../lib/trends';
import { markerState } from '../../lib/surveillance';
import { PageHeader } from '../../pages/PageHeader';
import { Badge } from '../../ui/Badge';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { MapView, type MapCluster, type MapFarm } from '../../ui/MapView';
import { ErrorState, Skeleton } from '../../ui/States';
import { StatusDot } from '../../ui/StatusDot';

function FarmSensorSummary({ farm }: { farm: Farm }) {
  const { t } = useTranslation();
  const readings = useReadings(
    { farmId: farm.id },
    { hours: 2, limit: 100, refetchInterval: 10_000 },
  );
  const latest = useMemo(() => {
    const bySensor = new Map<string, ReadingDto>();
    for (const row of [...(readings.data ?? [])].reverse()) {
      if (!bySensor.has(row.sensor)) bySensor.set(row.sensor, row);
    }
    return [...bySensor.values()];
  }, [readings.data]);

  if (readings.isPending) return <Skeleton className="h-14 w-full" />;
  if (readings.isError) {
    return (
      <p role="status" className="m-0 text-sm text-alert-text">
        {t('farmerDashboard.readingsError')}
      </p>
    );
  }
  if (latest.length === 0) {
    return <p className="m-0 text-sm text-muted">{t('farmerDashboard.noReadings')}</p>;
  }
  return (
    <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-3">
      {latest.map((reading) => (
        <div key={reading.sensor} className="min-w-0">
          <dt className="truncate text-xs text-muted">{reading.sensor}</dt>
          <dd className="m-0 mt-1 flex flex-wrap items-center gap-1 mono tnum text-base">
            {formatNumber(reading.value, { maximumFractionDigits: 2 })} {reading.unit}
            {reading.quality_flags.length > 0 && (
              <Badge tone="watch">{t('farmerDashboard.checkReading')}</Badge>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function ownFarmSignals(signal: FarmerOutbreakSignal, farms: Map<number, Farm>) {
  return signal.farms.filter((farm) => farms.has(farm.farm_id));
}

export function FarmerHomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const farmsQuery = useFarms();
  const reportsQuery = useRecentReports();
  const signalsQuery = useMyOutbreakSignals();

  const farms = useMemo(
    () => new Map((farmsQuery.data ?? []).map((farm) => [farm.id, farm])),
    [farmsQuery.data],
  );
  const newestReports = useMemo(() => {
    const byFarm = new Map<number, ReportDto>();
    for (const report of reportsQuery.data ?? []) {
      if (!byFarm.has(report.farm_id)) byFarm.set(report.farm_id, report);
    }
    return byFarm;
  }, [reportsQuery.data]);
  const signals = useMemo(() => signalsQuery.data ?? [], [signalsQuery.data]);
  const signalByFarm = useMemo(() => {
    const byFarm = new Map<number, 'alert' | 'watch'>();
    for (const signal of signals) {
      for (const farm of ownFarmSignals(signal, farms)) {
        const prior = byFarm.get(farm.farm_id);
        byFarm.set(farm.farm_id, signal.level === 'alert' || prior === 'alert' ? 'alert' : 'watch');
      }
    }
    return byFarm;
  }, [signals, farms]);
  const mapFarms = useMemo<MapFarm[]>(() => {
    return [...farms.values()].map((farm) => {
      const last = newestReports.get(farm.id);
      const hours = last ? (Date.now() - new Date(last.reported_at).getTime()) / 3_600_000 : null;
      const status = markerState(
        { reporting_status: reportingFromAge(hours) },
        signalByFarm.get(farm.id) ?? null,
      );
      return {
        id: farm.id,
        name: farm.name,
        lon: farm.longitude,
        lat: farm.latitude,
        status: status.status,
        detail: t(`marker.${status.reason}`),
      };
    });
  }, [farms, newestReports, signalByFarm, t]);
  const mapClusters = useMemo<MapCluster[]>(() => {
    return signals.flatMap((signal) => {
      const memberFarms = ownFarmSignals(signal, farms);
      if (memberFarms.length === 0) return [];
      return [
        {
          id: signal.alert_id,
          ring: clusterRing(memberFarms.map((farm) => [farm.longitude, farm.latitude])),
          level: signal.level === 'alert' ? 'alert' : 'watch',
          label: signal.pattern_label ?? t('farmerDashboard.clusterSignal'),
        },
      ];
    });
  }, [farms, signals, t]);

  const loading = farmsQuery.isPending || reportsQuery.isPending || signalsQuery.isPending;
  const error = farmsQuery.error ?? reportsQuery.error ?? signalsQuery.error;

  return (
    <>
      <PageHeader
        title={t('farmerDashboard.title')}
        description={t('farmerDashboard.description')}
        actions={
          <Button asChild variant="primary" size="lg">
            <Link to="/report">
              <FilePlus2 size={16} aria-hidden="true" />
              {t('farmerDashboard.newReport')}
            </Link>
          </Button>
        }
      />

      <div className="flex flex-col gap-4">
        {signals.length > 0 && (
          <Banner tone="warning" title={t('farmerDashboard.signalTitle')}>
            {t('farmerDashboard.signalNotice')}
          </Banner>
        )}

        {error ? (
          <ErrorState
            title={t('farmerDashboard.loadError')}
            onRetry={() => {
              void farmsQuery.refetch();
              void reportsQuery.refetch();
              void signalsQuery.refetch();
            }}
          >
            {error.message}
          </ErrorState>
        ) : loading ? (
          <div
            role="status"
            aria-busy="true"
            aria-label={t('common.loading')}
            className="flex flex-col gap-3"
          >
            <Skeleton className="h-72 w-full" />
            <Skeleton className="h-28 w-full" />
          </div>
        ) : farms.size === 0 ? (
          <section className="rounded border border-border bg-panel p-4">
            <h2 className="m-0 text-md font-semibold">{t('farmerDashboard.noFarmTitle')}</h2>
            <p className="mb-0 mt-2 text-base">{t('farmerDashboard.noFarmBody')}</p>
          </section>
        ) : (
          <>
            <section aria-labelledby="farmer-map-heading" className="flex flex-col gap-3">
              <div>
                <h2
                  id="farmer-map-heading"
                  className="m-0 flex items-center gap-2 text-md font-semibold"
                >
                  <MapPinned size={18} aria-hidden="true" />
                  {t('farmerDashboard.mapTitle')}
                </h2>
                <p className="mb-0 mt-1 text-sm text-muted">{t('farmerDashboard.mapHint')}</p>
              </div>
              <MapView
                label={t('farmerDashboard.mapLabel')}
                farms={mapFarms}
                clusters={mapClusters}
                className="h-[320px] sm:h-[400px]"
                onSelectFarm={(id) => {
                  navigate(`/farms/${String(id)}`);
                }}
              />
            </section>

            <section aria-labelledby="farmer-farms-heading">
              <h2
                id="farmer-farms-heading"
                className="mb-3 flex items-center gap-2 text-md font-semibold"
              >
                <Activity size={18} aria-hidden="true" />
                {t('farmerDashboard.farmsTitle')}
              </h2>
              <div className="grid gap-3 lg:grid-cols-2">
                {[...farms.values()].map((farm) => {
                  const last = newestReports.get(farm.id);
                  const hours = last
                    ? (Date.now() - new Date(last.reported_at).getTime()) / 3_600_000
                    : null;
                  const state = markerState(
                    { reporting_status: reportingFromAge(hours) },
                    signalByFarm.get(farm.id) ?? null,
                  );
                  return (
                    <article
                      key={farm.id}
                      className="flex min-w-0 flex-col gap-3 rounded border border-border bg-panel p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="m-0 text-base font-semibold">{farm.name}</h3>
                          <p className="m-0 mt-1 text-sm text-muted">
                            {farm.district} · {farm.species.name}
                          </p>
                        </div>
                        <StatusDot status={state.status} label={t(`marker.${state.reason}`)} />
                      </div>
                      <div>
                        <h4 className="mb-2 mt-0 text-sm font-medium">
                          {t('farmerDashboard.readingsTitle')}
                        </h4>
                        <FarmSensorSummary farm={farm} />
                      </div>
                      <p className="m-0 text-sm text-muted">
                        {last
                          ? t('farmerDashboard.lastReport', {
                              when: formatDateTime(last.reported_at),
                              mortality: t(`mortality.${last.mortality_level}`),
                              feeding: t(`feeding.${last.feeding_change}`),
                            })
                          : t('farmerDashboard.noReport')}
                      </p>
                      <Button asChild variant="secondary" className="self-start">
                        <Link to={`/farms/${String(farm.id)}`}>{t('farmerDashboard.details')}</Link>
                      </Button>
                    </article>
                  );
                })}
              </div>
            </section>

            <section aria-labelledby="farmer-signals-heading">
              <h2
                id="farmer-signals-heading"
                className="mb-3 flex items-center gap-2 text-md font-semibold"
              >
                <AlertTriangle size={18} aria-hidden="true" />
                {t('farmerDashboard.signalsTitle')}
              </h2>
              {signals.length === 0 ? (
                <p className="m-0 rounded border border-border bg-panel p-4 text-base">
                  {t('farmerDashboard.noSignals')}
                </p>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-3 p-0">
                  {signals.map((signal) => (
                    <li key={signal.alert_id} className="rounded border border-border bg-panel p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={signal.level === 'alert' ? 'alert' : 'watch'}>
                          {t(signal.level === 'alert' ? 'status.alert' : 'status.watch')}
                        </Badge>
                        <span className="text-sm text-muted">
                          {t('farmerDashboard.clusterFarmCount', {
                            own: signal.farms.length,
                            total: signal.contributing_farm_count,
                          })}
                        </span>
                      </div>
                      <p className="mb-2 mt-2 text-base font-medium">
                        {signal.pattern_label === 'Co-occurs with environmental stress'
                          ? t('farmerDashboard.environmentalPattern')
                          : t('farmerDashboard.clusterSignal')}
                      </p>
                      <p className="m-0 text-sm text-muted">
                        {t('farmerDashboard.signalRisk', {
                          score: formatNumber(signal.risk_score, { maximumFractionDigits: 2 }),
                          confidence: formatNumber(signal.confidence, {
                            maximumFractionDigits: 2,
                          }),
                          when: signal.as_of ? formatDateTime(signal.as_of) : '—',
                        })}
                      </p>
                      <ul className="mb-0 mt-3 flex list-none flex-col gap-2 p-0">
                        {ownFarmSignals(signal, farms).map((farmSignal) => {
                          const reports = farmSignal.signals.reports;
                          const symptoms = [
                            ...new Set(reports.flatMap((report) => report.symptoms)),
                          ];
                          const environmentalSignals = Object.entries(
                            farmSignal.signals.environment,
                          )
                            .filter((entry): entry is [string, number] => {
                              const value = entry[1];
                              return value !== null && Math.abs(value) >= 2;
                            })
                            .map(
                              ([sensor, value]) =>
                                `${sensor} (${formatNumber(value, {
                                  maximumFractionDigits: 1,
                                })} z-score)`,
                            )
                            .join(', ');
                          return (
                            <li key={farmSignal.farm_id} className="border-t border-border pt-2">
                              <Link
                                to={`/farms/${String(farmSignal.farm_id)}`}
                                className="font-medium text-accent underline"
                              >
                                {farmSignal.farm_name}
                              </Link>
                              <p className="m-0 mt-1 text-sm">
                                {t('farmerDashboard.signalEvidence', {
                                  mortality:
                                    reports
                                      .map((report) =>
                                        report.mortality_level
                                          ? t(`mortality.${report.mortality_level}`)
                                          : null,
                                      )
                                      .filter(Boolean)
                                      .join(', ') || '—',
                                  feeding:
                                    reports
                                      .map((report) =>
                                        report.feeding_change
                                          ? t(`feeding.${report.feeding_change}`)
                                          : null,
                                      )
                                      .filter(Boolean)
                                      .join(', ') || '—',
                                  symptoms:
                                    symptoms
                                      .map((key) => t(`symptom.${key}`, { defaultValue: key }))
                                      .join(', ') || '—',
                                  environment: environmentalSignals || '—',
                                })}
                              </p>
                            </li>
                          );
                        })}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <p className="m-0 text-xs text-muted">{t('farmerDashboard.provisionalNote')}</p>
          </>
        )}
      </div>
    </>
  );
}
