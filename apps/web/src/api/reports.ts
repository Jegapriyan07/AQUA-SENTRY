import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from './client';
import { PAGE, fetchAll, unwrap } from './queries';
import type {
  FarmerOutbreakSignal,
  Farm,
  FarmerRequest,
  ReportCreate,
  ReportDto,
  ReportMediaDto,
  Species,
  Symptom,
} from './types';
import { authFetch, baseUrl } from './client';
import { ApiError, messageOf } from './queries';

// --- vocabularies ----------------------------------------------------------------------------

export function useSpecies() {
  return useQuery({
    queryKey: ['reference', 'species'],
    staleTime: 300_000,
    queryFn: () =>
      fetchAll<Species>((offset) =>
        unwrap(api.GET('/api/v1/species', { params: { query: { limit: PAGE, offset } } })),
      ),
  });
}

/** The symptom vocabulary. Farmers only ever see the active entries; admins can ask for all. */
export function useSymptoms(includeInactive = false) {
  return useQuery({
    queryKey: ['reference', 'symptoms', includeInactive],
    staleTime: 300_000,
    queryFn: () =>
      fetchAll<Symptom>((offset) =>
        unwrap(
          api.GET('/api/v1/symptoms', {
            params: { query: { limit: PAGE, offset, include_inactive: includeInactive } },
          }),
        ),
      ),
  });
}

// --- reports ---------------------------------------------------------------------------------

/** A farm's reports, newest first. The API already limits a farmer to their own farms. */
export function useReports(farmId: number | null, limit = 50) {
  return useQuery({
    queryKey: ['reports', 'list', farmId, limit],
    enabled: farmId !== null,
    refetchInterval: 30_000,
    queryFn: async (): Promise<ReportDto[]> => {
      const page = await unwrap(
        api.GET('/api/v1/reports', {
          params: { query: { farm_id: farmId ?? undefined, limit, offset: 0 } },
        }),
      );
      return [...page.items].sort((a, b) => b.reported_at.localeCompare(a.reported_at));
    },
  });
}

/** Sends one report. Used by the form and by the outbox when the connection comes back. */
export function sendReport(body: ReportCreate): Promise<ReportDto> {
  return unwrap(api.POST('/api/v1/reports', { body }));
}

export async function findReportId(farmId: number, reportedAt: string): Promise<number | null> {
  const at = new Date(reportedAt);
  const page = await unwrap(
    api.GET('/api/v1/reports', {
      params: {
        query: {
          farm_id: farmId,
          reported_from: new Date(at.getTime() - 1000).toISOString(),
          reported_to: new Date(at.getTime() + 1000).toISOString(),
          limit: PAGE,
          offset: 0,
        },
      },
    }),
  );
  return page.items.find((report) => new Date(report.reported_at).getTime() === at.getTime())?.id ?? null;
}

export async function uploadReportMedia(
  reportId: number,
  kind: 'photo' | 'voice',
  file: File | Blob,
  filename: string,
): Promise<ReportMediaDto> {
  const query = new URLSearchParams({ kind, filename });
  const response = await authFetch(
    new Request(`${baseUrl}/api/v1/reports/${String(reportId)}/media?${query}`, {
      method: 'POST',
      headers: { 'Content-Type': file.type },
      body: file,
    }),
  );
  const body: unknown = await response.json();
  if (!response.ok) {
    throw new ApiError(response.status, messageOf(body, `Upload failed (${String(response.status)})`));
  }
  return body as ReportMediaDto;
}

export function useMyOutbreakSignals() {
  return useQuery({
    queryKey: ['farmer', 'outbreak-signals'],
    refetchInterval: 30_000,
    queryFn: (): Promise<FarmerOutbreakSignal[]> =>
      unwrap(api.GET('/api/v1/me/outbreak-signals')),
  });
}

/** Did a report with exactly this reported_at already reach the server? A retry after a lost
 *  response must not file the same report twice. */
export async function reportExists(farmId: number, reportedAt: string): Promise<boolean> {
  const at = new Date(reportedAt);
  const page = await unwrap(
    api.GET('/api/v1/reports', {
      params: {
        query: {
          farm_id: farmId,
          reported_from: new Date(at.getTime() - 1000).toISOString(),
          reported_to: new Date(at.getTime() + 1000).toISOString(),
          limit: PAGE,
          offset: 0,
        },
      },
    }),
  );
  return page.items.some((r) => new Date(r.reported_at).getTime() === at.getTime());
}

export function useCreateReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: sendReport,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['reports'] }),
  });
}

/** Every report the signed-in person may see, newest first (a farmer's are their own farms'). */
export function useRecentReports(limit = 200, enabled = true) {
  return useQuery({
    queryKey: ['reports', 'recent', limit],
    enabled,
    refetchInterval: 30_000,
    queryFn: async (): Promise<ReportDto[]> => {
      const page = await unwrap(
        api.GET('/api/v1/reports', { params: { query: { limit, offset: 0 } } }),
      );
      return [...page.items].sort((a, b) => b.reported_at.localeCompare(a.reported_at));
    },
  });
}

/** Requests from reviewers asking this farmer for a new look. */
export function useMyRequests() {
  return useQuery({
    queryKey: ['alerts', 'my-requests'],
    refetchInterval: 60_000,
    queryFn: (): Promise<FarmerRequest[]> => unwrap(api.GET('/api/v1/me/observation-requests')),
  });
}

export type { Farm };
