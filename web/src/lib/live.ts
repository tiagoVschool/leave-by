// "Leaving soon" mode: pure logic over MBTA live predictions (no network here;
// src/lib/mbta.ts fetches and normalizes). Follows the MBTA's real-time
// display guidelines where they apply (mbta.com/developers/real-time-display-guidelines).

/** One live prediction for one trip at one station (times are epoch seconds). */
export type Prediction = {
  tripId: string;
  arrival: number | null;
  departure: number | null;
  scheduleRelationship: string | null; // "CANCELED" / "SKIPPED" / null
  hasVehicle: boolean;                 // vehicle data available for this trip
  stoppedHere: boolean;                // the train is stopped at this station right now
};

/** A train that will stop at the origin and later at the destination. */
export type TripPrediction = {
  tripId: string;
  arriveO: number;   // for the countdown ("3 min")
  departO: number;   // when it leaves the origin
  arriveD: number;   // when it reaches the destination
  stoppedAtO: boolean;
};

export type Alert = {
  id: string;
  header: string;
  effect: string;    // e.g. "SUSPENSION", "SHUTTLE", "STATION_CLOSURE", "DELAY"
  severity: number;  // 0-10
  informed: { route?: string; stop?: string }[];
};

export const MARGIN_S = 180; // the "catch" train must be predicted to arrive at least 3 minutes early

const SKIP = new Set(["CANCELED", "CANCELLED", "SKIPPED"]);

export function pairTrips(atOrigin: Prediction[], atDest: Prediction[], nowS: number): TripPrediction[] {
  const dest = new Map<string, number>();
  for (const p of atDest) {
    const t = p.arrival ?? p.departure;
    if (t !== null && !SKIP.has(p.scheduleRelationship ?? "")) dest.set(p.tripId, t);
  }
  const trips: TripPrediction[] = [];
  for (const p of atOrigin) {
    if (SKIP.has(p.scheduleRelationship ?? "")) continue;
    // Guideline: no vehicle data and no (future) departure time -> riders can't board it.
    if (!p.hasVehicle && (p.departure === null || p.departure < nowS)) continue;
    const departO = p.departure ?? p.arrival;
    if (departO === null) continue;
    if (departO < nowS && !p.stoppedHere) continue; // already left
    const arriveD = dest.get(p.tripId);
    if (arriveD === undefined || arriveD <= departO) continue;
    trips.push({ tripId: p.tripId, arriveO: p.arrival ?? departO, departO, arriveD, stoppedAtO: p.stoppedHere });
  }
  return trips.sort((a, b) => a.departO - b.departO);
}

/** Do the predictions reach far enough ahead to answer for this arrival time? */
export function isLiveCovered(trips: TripPrediction[], arriveByS: number, marginS = MARGIN_S): boolean {
  return trips.some((t) => t.arriveD >= arriveByS - marginS);
}

/** The train to catch (latest that still arrives with the margin) and the one before it. */
export function pickTrains(trips: TripPrediction[], nowS: number, arriveByS: number, marginS = MARGIN_S):
  { catchTrip: TripPrediction; safer: TripPrediction | null } | null {
  const ok = trips
    .filter((t) => (t.departO >= nowS || t.stoppedAtO) && t.arriveD <= arriveByS - marginS)
    .sort((a, b) => a.departO - b.departO);
  if (ok.length === 0) return null;
  const i = ok.reduce((best, t, j) => (t.arriveD >= ok[best].arriveD ? j : best), 0);
  return { catchTrip: ok[i], safer: i > 0 ? ok[i - 1] : null };
}

/** Countdown text per the MBTA guidelines: "Boarding", "Arriving", or whole minutes (half rounds up). */
export function countdownLabel(secondsAway: number, stoppedAtO: boolean): string {
  if (stoppedAtO && secondsAway <= 90) return "Boarding";
  if (secondsAway <= 30) return "Arriving";
  return `${Math.floor(secondsAway / 60 + 0.5)} min`;
}

/** Live ride time vs the historical median for that hour. */
export function compareRide(liveS: number, usualS: number): string {
  if (!usualS) return "";
  const diff = liveS - usualS;
  if (Math.abs(diff) <= 60) return "about usual";
  return `${Math.round(Math.abs(diff) / 60)} min ${diff > 0 ? "slower" : "faster"} than usual`;
}

export const LINE_ROUTES: Record<"orange" | "green", string[]> = {
  orange: ["Orange"],
  green: ["Green-B", "Green-C", "Green-D", "Green-E"],
};
const EFFECT_RANK: Record<string, number> = { SUSPENSION: 0, SHUTTLE: 1, STATION_CLOSURE: 2 };
// MBTA severity 1-2 is informational (stair renovations, notices): not about whether you'll make it.
const MIN_SEVERITY = 3;

// Green Line stations served by more than one branch (design doc 6.2).
const GREEN_SHARED = new Set(["place-coecl", "place-armnl", "place-boyls", "place-pktrm", "place-gover",
  "place-haecl", "place-north", "place-spmnl", "place-lech"]);

/** The routes whose trains (and route-wide alerts) matter for this trip. */
export function routesForTrip(line: "orange" | "green", fromId: string, toId: string): string[] {
  if (line === "orange") return LINE_ROUTES.orange;
  return GREEN_SHARED.has(fromId) && GREEN_SHARED.has(toId) ? LINE_ROUTES.green : ["Green-E"];
}

/** Service alerts that affect this trip (its stations, or a whole route it uses), most disruptive first. */
export function relevantAlerts(alerts: Alert[], tripRoutes: string[], stationIds: string[]): Alert[] {
  const routes = new Set(tripRoutes);
  const stops = new Set(stationIds);
  const hits = alerts.filter((a) => a.severity >= MIN_SEVERITY &&
    a.informed.some((e) => (e.stop ? stops.has(e.stop) : e.route !== undefined && routes.has(e.route))));
  return hits.sort((a, b) =>
    (EFFECT_RANK[a.effect] ?? 3) - (EFFECT_RANK[b.effect] ?? 3) || b.severity - a.severity);
}
