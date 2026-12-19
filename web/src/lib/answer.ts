// Turns one precomputed answers row into what the page shows. Pure functions,
// no database: easy to test and to explain.
import { type DayType, GRID_LEN, GRID_START_MIN, MIN_DAYS } from "./grid";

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

const DAY_PLURAL: Record<DayType, string> = { weekday: "weekdays", saturday: "Saturdays", sunday: "Sundays" };

/**
 * Why there's no estimate when too few days had trains. Days with no train are usually
 * planned shutdowns (the Green Line ran no trains through the central subway on 10 of 23
 * Saturdays in late 2026), so say that, rather than something that sounds like the site failed.
 */
export function notEnoughDataText(daysRunning: number, daysNotRunning: number, day: DayType): string {
  const days = DAY_PLURAL[day];
  if (daysNotRunning === 0) {
    return `There are only ${daysRunning} ${days} of data for this time, too few for a reliable estimate. Try another time or day.`;
  }
  const work = day === "weekday" ? "track work" : "weekend track work";
  return `Trains didn't run here at this time on ${daysNotRunning} of the last ${daysRunning + daysNotRunning} ${days} ` +
    `(for example, during ${work}), so there aren't enough normal ${days} for a reliable estimate. Try another time or day.`;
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
