// MBTA V3 API client (server only: the API key never reaches the browser).
// Responses are cached in memory for 20 seconds per URL, so many people looking
// at the same trip make one MBTA call, well under the rate limit.
import "server-only";
import { isoDate, isoWeekday, type ServiceDate } from "./grid";
import type { Alert, Prediction } from "./live";
import { type Schedule, type Service, scheduleOn } from "./schedule";

const BASE = "https://api-v3.mbta.com";
const TTL_MS = 20_000;

export class MbtaError extends Error {}

type Resource = {
  id: string;
  type: string;
  attributes: Record<string, unknown>;
  relationships?: Record<string, { data: { id: string } | null } | undefined>;
};
type Doc = { data: Resource[]; included?: Resource[] };

const cache = new Map<string, { expires: number; value: Promise<Doc> }>();
let warnedNoKey = false;

function getJson(path: string, params: Record<string, string>, ttlMs = TTL_MS): Promise<Doc> {
  const url = `${BASE}${path}?${new URLSearchParams(params)}`;
  const hit = cache.get(url);
  if (hit && hit.expires > Date.now()) return hit.value;
  // The key is optional (the API allows 20 requests/min without one); production sets MBTA_API_KEY.
  const key = process.env.MBTA_API_KEY;
  if (!key && process.env.NODE_ENV === "production" && !warnedNoKey) {
    warnedNoKey = true;
    console.warn("MBTA_API_KEY is not set: live data is limited to 20 MBTA requests per minute.");
  }
  const value = fetch(url, {
    headers: { accept: "application/vnd.api+json", ...(key ? { "x-api-key": key } : {}) },
    signal: AbortSignal.timeout(8000),
  }).then(async (r) => {
    if (!r.ok) throw new MbtaError(`MBTA ${r.status} for ${path}`);
    return (await r.json()) as Doc;
  });
  cache.set(url, { expires: Date.now() + ttlMs, value });
  value.catch(() => cache.delete(url)); // don't cache failures
  return value;
}

const toSeconds = (v: unknown) => (typeof v === "string" ? Math.floor(Date.parse(v) / 1000) : null);
const relId = (r: Resource | undefined, name: string) => r?.relationships?.[name]?.data?.id;

/** Predictions for trains stopping at a station (any of its platforms) on these routes. */
export async function fetchPredictions(stationId: string, routes: string[]): Promise<Prediction[]> {
  const doc = await getJson("/predictions", {
    "filter[stop]": stationId, "filter[route]": routes.join(","), include: "vehicle",
  });
  const vehicles = new Map((doc.included ?? []).filter((x) => x.type === "vehicle").map((v) => [v.id, v]));
  return doc.data.flatMap((p) => {
    const tripId = relId(p, "trip");
    if (!tripId) return [];
    const vehicleId = relId(p, "vehicle");
    const vehicle = vehicleId ? vehicles.get(vehicleId) : undefined;
    return [{
      tripId,
      arrival: toSeconds(p.attributes.arrival_time),
      departure: toSeconds(p.attributes.departure_time),
      scheduleRelationship: (p.attributes.schedule_relationship as string | null) ?? null,
      hasVehicle: vehicle !== undefined,
      stoppedHere: vehicle?.attributes.current_status === "STOPPED_AT" && relId(vehicle, "stop") === relId(p, "stop"),
    }];
  });
}

const strings = (v: unknown) => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : null)) : []);

/**
 * The schedule the MBTA runs on these routes on a date (Sunday schedule on Christmas, ...).
 * The calendar changes a few times a year, so it is cached for an hour. Never throws:
 * null means "unknown" and the caller falls back to the plain calendar.
 */
export async function fetchSchedule(routes: string[], date: ServiceDate): Promise<Schedule | null> {
  try {
    const doc = await getJson("/services", { "filter[route]": routes.join(",") }, 3_600_000);
    const services: Service[] = doc.data.map(({ attributes: a }) => {
      const notes = strings(a.added_dates_notes);
      return {
        scheduleType: String(a.schedule_type ?? ""),
        typicality: Number(a.schedule_typicality ?? 0),
        validDays: Array.isArray(a.valid_days) ? a.valid_days.map(Number) : [],
        startDate: String(a.start_date ?? ""),
        endDate: String(a.end_date ?? ""),
        added: strings(a.added_dates).flatMap((d, i) => (d ? [{ date: d, note: notes[i] ?? null }] : [])),
        removed: strings(a.removed_dates).filter((d): d is string => d !== null),
      };
    });
    return scheduleOn(services, isoDate(date), isoWeekday(date));
  } catch {
    return null;
  }
}

/** Alerts active right now on these routes. */
export async function fetchAlerts(routes: string[]): Promise<Alert[]> {
  const doc = await getJson("/alerts", { "filter[route]": routes.join(","), "filter[datetime]": "NOW" });
  return doc.data.map((a) => ({
    id: a.id,
    header: String(a.attributes.short_header || a.attributes.header || ""),
    effect: String(a.attributes.effect ?? ""),
    severity: Number(a.attributes.severity ?? 0),
    informed: ((a.attributes.informed_entity as { route?: string; stop?: string }[] | undefined) ?? [])
      .map((e) => ({ route: e.route ?? undefined, stop: e.stop ?? undefined })),
  }));
}
