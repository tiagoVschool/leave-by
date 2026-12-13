// Which schedule the MBTA runs on a date, from its published service calendar
// (the V3 API's /services, built from its GTFS feed). Holidays differ by line:
// on MLK Day 2027 the Orange Line runs a Saturday schedule, the E branch a normal
// weekday. So the page asks instead of assuming. Pure functions; mbta.ts fetches.
import type { DayType } from "./grid";

/** One MBTA "service": a set of trips and the dates it runs. Dates are "YYYY-MM-DD". */
export type Service = {
  scheduleType: string;  // "Weekday" | "Saturday" | "Sunday" | "Other"
  typicality: number;    // 1 typical, 2 extra, 3 holiday, 4 planned disruption, 5 atypical, 6 reference only
  validDays: number[];   // 1 = Monday ... 7 = Sunday
  startDate: string;
  endDate: string;
  added: { date: string; note: string | null }[];
  removed: string[];
};

export type Schedule = { dayType: DayType; holiday: string | null };

const DAY_TYPE: Record<string, DayType> = { Weekday: "weekday", Saturday: "saturday", Sunday: "sunday" };
const LABEL: Record<DayType, string> = { weekday: "weekday", saturday: "Saturday", sunday: "Sunday" };
// When several services run that day, the most specific wins: holiday, extra, disruption, then typical.
const RANK = [3, 2, 4, 1, 5, 0];
const rank = (s: Service) => {
  const i = RANK.indexOf(s.typicality);
  return i < 0 ? RANK.length : i;
};

/** The schedule running on `date`, or null if the published calendar doesn't reach that far. */
export function scheduleOn(services: Service[], date: string, isoWeekday: number): Schedule | null {
  const runs = services.filter((s) => DAY_TYPE[s.scheduleType] && s.typicality !== 6 && (
    s.added.some((a) => a.date === date) ||
    (s.startDate <= date && date <= s.endDate && s.validDays.includes(isoWeekday) && !s.removed.includes(date))));
  if (runs.length === 0) return null;
  // A date listed explicitly (a holiday, an added day) overrides the regular pattern.
  const explicit = runs.filter((s) => s.added.some((a) => a.date === date));
  const pick = [...(explicit.length ? explicit : runs)].sort((a, b) => rank(a) - rank(b))[0];
  return { dayType: DAY_TYPE[pick.scheduleType], holiday: pick.added.find((a) => a.date === date)?.note ?? null };
}

/** "Christmas Day: Orange Line trains run a Sunday schedule." when it differs from the calendar. */
export function scheduleNote(s: Schedule | null, calendarType: DayType, lineName: string): string | null {
  if (!s || s.dayType === calendarType) return null;
  return `${s.holiday ?? "Today"}: ${lineName} trains run a ${LABEL[s.dayType]} schedule.`;
}
