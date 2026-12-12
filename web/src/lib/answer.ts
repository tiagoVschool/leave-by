// Turns one precomputed answers row into what the page shows. Pure functions,
// no database: easy to test and to explain.
import { GRID_LEN, GRID_START_MIN, MIN_DAYS } from "./grid";

/** One row of the `answers` table (arrays have one entry per minute from 4:00 AM). */
export type AnswerRow = {
  allowP50S: number[];      // usual time to allow, seconds
  allowP90S: number[];      // bad-day time to allow, seconds
  daysRunning: number[];
  daysNotRunning: number[];
  ridePerHourS: number[];   // median ride time by departure hour, 4 AM .. 2 AM
};

export type Answer =
  | { status: "ok"; beAtMin: number; usualMin: number; badMin: number; daysRunning: number; daysNotRunning: number }
  | { status: "not_enough_data" | "not_running"; daysRunning: number; daysNotRunning: number }
  | { status: "out_of_range" | "same_station" | "no_such_pair" }
  | { status: "station_closed"; stationName: string };

export type StationInfo = { stationId: string; name: string; lastSeen: Date | null };

const CLOSED_AFTER_DAYS = 14;

/**
 * The answer for arriving by `arriveByMin` (service-day minute).
 * Minutes are rounded UP, so "be there by" is never too tight.
 */
export function answerAt(row: AnswerRow | null, arriveByMin: number): Answer {
  if (!row) return { status: "no_such_pair" };
  const i = arriveByMin - GRID_START_MIN;
  if (i < 0 || i >= GRID_LEN) return { status: "out_of_range" };
  const daysRunning = row.daysRunning[i];
  const daysNotRunning = row.daysNotRunning[i];
  if (daysNotRunning > daysRunning) return { status: "not_running", daysRunning, daysNotRunning };
  if (daysRunning < MIN_DAYS) return { status: "not_enough_data", daysRunning, daysNotRunning };
  const usualMin = Math.ceil(row.allowP50S[i] / 60);
  const badMin = Math.ceil(row.allowP90S[i] / 60);
  return { status: "ok", beAtMin: arriveByMin - badMin, usualMin, badMin, daysRunning, daysNotRunning };
}

/** Problems with the chosen stations themselves, checked before looking up an answer. */
export function checkPair(from: StationInfo | undefined, to: StationInfo | undefined, today: Date): Answer | null {
  if (!from || !to) return { status: "no_such_pair" };
  if (from.stationId === to.stationId) return { status: "same_station" };
  const cutoff = today.getTime() - CLOSED_AFTER_DAYS * 86_400_000;
  for (const s of [from, to]) {
    if (!s.lastSeen || s.lastSeen.getTime() < cutoff) return { status: "station_closed", stationName: s.name };
  }
  return null;
}

/**
 * The newest day any station was served: "recently closed" is measured against
 * this, not the wall clock. If the nightly job ever stops, open stations then
 * stay open instead of all looking closed two weeks later.
 */
export function dataAsOf(stations: { lastSeen: Date | null }[]): Date | null {
  let newest: Date | null = null;
  for (const s of stations) if (s.lastSeen && (!newest || s.lastSeen > newest)) newest = s.lastSeen;
  return newest;
}
