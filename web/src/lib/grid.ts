// Time helpers shared by the page and the live API.
//
// A "service-day minute" counts from local midnight (Boston) of the service
// date, and keeps counting past midnight: 1:10 AM after Friday's service is
// minute 1510. The pipeline stores answers for minutes 240..1619 (4:00 AM to
// 2:59 AM), one array entry per minute.

export const GRID_START_MIN = 240;
export const GRID_LEN = 1380;
export const MIN_DAYS = 15;
export const TZ = "America/New_York";

export type DayType = "weekday" | "saturday" | "sunday";
export const DAY_TYPES: DayType[] = ["weekday", "saturday", "sunday"];

/** "HH:MM" -> service-day minute. Times before 4:00 AM belong to the previous service day. */
export function parseArriveBy(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  const min = h * 60 + mi;
  return min < GRID_START_MIN ? min + 1440 : min;
}

/** Service-day minute -> "7:38 AM". */
export function formatClock(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(m % 60).padStart(2, "0")} ${h24 < 12 ? "AM" : "PM"}`;
}

type Wall = { y: number; mo: number; d: number; h: number; mi: number; s: number };

/** The Boston wall-clock time at an instant. */
function bostonWall(ms: number): Wall {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, hourCycle: "h23",
    year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { y: get("year"), mo: get("month"), d: get("day"), h: get("hour"), mi: get("minute"), s: get("second") };
}

/** A calendar date in Boston, naming a service day (which runs 4:00 AM to 2:59 AM). */
export type ServiceDate = { y: number; mo: number; d: number };

function addDays({ y, mo, d }: ServiceDate, n: number): ServiceDate {
  const date = new Date(Date.UTC(y, mo - 1, d + n));
  return { y: date.getUTCFullYear(), mo: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

/** The service date (Boston) at an instant: before 4:00 AM it's still the previous day's service. */
export function serviceDate(now: Date): ServiceDate {
  const w = bostonWall(now.getTime());
  return addDays({ y: w.y, mo: w.mo, d: w.d }, w.h * 60 + w.mi < GRID_START_MIN ? -1 : 0);
}

/**
 * The service day a trip arriving at `byMin` is for. Normally the current one; but between
 * midnight and 4 AM, a time that has already passed tonight means the coming day
 * (at 2 AM, "arrive by 8:00 AM" is this morning, not yesterday's).
 */
export function planDate(now: Date, byMin: number): ServiceDate {
  const current = serviceDate(now);
  const w = bostonWall(now.getTime());
  const afterMidnight = w.h * 60 + w.mi < GRID_START_MIN;
  return afterMidnight && byMin <= nowServiceMinute(now) ? addDays(current, 1) : current;
}

export const sameDate = (a: ServiceDate, b: ServiceDate) => a.y === b.y && a.mo === b.mo && a.d === b.d;

/** "2027-01-05": the form the MBTA's schedule data uses. */
export const isoDate = ({ y, mo, d }: ServiceDate) => `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** 1 = Monday ... 7 = Sunday. */
export const isoWeekday = ({ y, mo, d }: ServiceDate) => new Date(Date.UTC(y, mo - 1, d)).getUTCDay() || 7;

/** The day type by the calendar alone (holidays are checked against the MBTA's schedule elsewhere). */
export function dayTypeOf(date: ServiceDate): DayType {
  const weekday = isoWeekday(date);
  return weekday === 6 ? "saturday" : weekday === 7 ? "sunday" : "weekday";
}

export function dayTypeFor(now: Date): DayType {
  return dayTypeOf(serviceDate(now));
}

/** Epoch seconds of a service-day minute on the current service day. */
export function serviceDayEpoch(now: Date, min: number): number {
  return epochAt(serviceDate(now), min);
}

/** Epoch seconds of a service-day minute on a given service date. */
export function epochAt({ y, mo, d }: ServiceDate, min: number): number {
  const asIfUtc = Date.UTC(y, mo - 1, d, 0, min);
  // Boston's offset from UTC at a given instant (handles EST/EDT).
  const offset = (ms: number) => {
    const w = bostonWall(ms);
    return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - ms;
  };
  let t = asIfUtc - offset(asIfUtc);
  t = asIfUtc - offset(t); // second pass in case the guess crossed a DST change
  return Math.round(t / 1000);
}

/** Current service-day minute (e.g. 1:10 AM after a Friday is 1510). */
export function nowServiceMinute(now: Date): number {
  const w = bostonWall(now.getTime());
  const min = w.h * 60 + w.mi;
  return min < GRID_START_MIN ? min + 1440 : min;
}

/** Epoch seconds -> Boston clock time, "7:42 AM". */
export function formatEpochClock(epochS: number): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(epochS * 1000));
}
