import { describe, expect, test } from "vitest";
import { type Service, scheduleNote, scheduleOn } from "./schedule";

// Shaped like the MBTA's /services data for the Orange Line and the E branch, December 2026.
const svc = (s: Partial<Service>): Service => ({
  scheduleType: "Weekday", typicality: 1, validDays: [], startDate: "2026-12-14", endDate: "2027-04-03",
  added: [], removed: [], ...s,
});
const ORANGE: Service[] = [
  svc({ validDays: [1, 2, 3, 4], removed: ["2026-12-31", "2027-01-18", "2027-02-15"] }),
  svc({ validDays: [5], startDate: "2027-01-08", added: [{ date: "2026-12-18", note: null }] }),
  svc({ scheduleType: "Saturday", validDays: [6], startDate: "2026-12-19" }),
  svc({ scheduleType: "Sunday", validDays: [7], startDate: "2026-12-13", endDate: "2027-03-28" }),
  svc({ scheduleType: "Sunday", typicality: 3, startDate: "2026-12-25", endDate: "2027-01-01",
    added: [{ date: "2026-12-25", note: "Christmas Day" }, { date: "2027-01-01", note: "New Year's Day" }] }),
  svc({ scheduleType: "Saturday", typicality: 3, startDate: "2027-01-18", endDate: "2027-02-15",
    added: [{ date: "2027-01-18", note: "Martin Luther King Day" }, { date: "2027-02-15", note: "Presidents' Day" }] }),
  svc({ typicality: 2, startDate: "2026-12-31", endDate: "2026-12-31", added: [{ date: "2026-12-31", note: "New Year's Eve" }] }),
  svc({ scheduleType: "Other", typicality: 6, validDays: [], startDate: "2026-12-04" }),
];
const GREEN_E: Service[] = [
  svc({ validDays: [1, 2, 3, 4], removed: ["2026-12-31"] }),
  svc({ scheduleType: "Sunday", typicality: 4, startDate: "2026-12-25", endDate: "2026-12-25",
    added: [{ date: "2026-12-25", note: "Christmas Day" }] }),
];

describe("scheduleOn: which schedule the MBTA runs on a date", () => {
  test("Christmas (a Friday) runs a Sunday schedule", () =>
    expect(scheduleOn(ORANGE, "2026-12-25", 5)).toEqual({ dayType: "sunday", holiday: "Christmas Day" }));
  test("MLK Day: Saturday schedule on the Orange Line", () =>
    expect(scheduleOn(ORANGE, "2027-01-18", 1)).toEqual({ dayType: "saturday", holiday: "Martin Luther King Day" }));
  test("MLK Day: normal weekday on the E branch", () =>
    expect(scheduleOn(GREEN_E, "2027-01-18", 1)).toEqual({ dayType: "weekday", holiday: null }));
  test("New Year's Eve runs its own weekday-type schedule", () =>
    expect(scheduleOn(ORANGE, "2026-12-31", 4)).toEqual({ dayType: "weekday", holiday: "New Year's Eve" }));
  test("an ordinary Saturday", () =>
    expect(scheduleOn(ORANGE, "2027-01-09", 6)).toEqual({ dayType: "saturday", holiday: null }));
  test("a date added to a regular service", () =>
    expect(scheduleOn(ORANGE, "2026-12-18", 5)).toEqual({ dayType: "weekday", holiday: null }));
  test("two services listing the same date: the holiday one wins over the regular one", () => {
    const holiday = svc({ scheduleType: "Sunday", typicality: 3, added: [{ date: "2026-12-18", note: "Snow day" }] });
    expect(scheduleOn([ORANGE[1], holiday], "2026-12-18", 5)).toEqual({ dayType: "sunday", holiday: "Snow day" });
    expect(scheduleOn([holiday, ORANGE[1]], "2026-12-18", 5)).toEqual({ dayType: "sunday", holiday: "Snow day" });
  });
  test("past the published schedule: unknown, not a guess", () =>
    expect(scheduleOn(ORANGE, "2027-06-14", 1)).toBeNull());
  test("the 'Other' reference service never counts", () =>
    expect(scheduleOn([ORANGE[7]], "2026-12-15", 2)).toBeNull());
});

describe("scheduleNote", () => {
  test("says so when the schedule differs from the calendar", () =>
    expect(scheduleNote({ dayType: "sunday", holiday: "Christmas Day" }, "weekday", "Orange Line"))
      .toBe("Christmas Day: Orange Line trains run a Sunday schedule."));
  test("names the day generically when the MBTA gives no holiday name", () =>
    expect(scheduleNote({ dayType: "saturday", holiday: null }, "weekday", "Green Line"))
      .toBe("Today: Green Line trains run a Saturday schedule."));
  test("silent when it matches the calendar, or when unknown", () => {
    expect(scheduleNote({ dayType: "weekday", holiday: "New Year's Eve" }, "weekday", "Orange Line")).toBeNull();
    expect(scheduleNote(null, "weekday", "Orange Line")).toBeNull();
  });
});
