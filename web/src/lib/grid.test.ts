import { describe, expect, test } from "vitest";
import {
  dayTypeFor, dayTypeOf, epochAt, formatClock, formatEpochClock, isoDate, parseArriveBy, planDate, serviceDayEpoch,
} from "./grid";

describe("parseArriveBy", () => {
  test("morning time is minutes since midnight", () => expect(parseArriveBy("08:00")).toBe(480));
  test("before 4 AM belongs to the previous service day", () => expect(parseArriveBy("00:45")).toBe(1485));
  test("rejects anything that isn't HH:MM", () => {
    expect(parseArriveBy("8am")).toBeNull();
    expect(parseArriveBy("25:00")).toBeNull();
    expect(parseArriveBy("")).toBeNull();
  });
});

describe("formatClock", () => {
  test("AM times", () => expect(formatClock(458)).toBe("7:38 AM"));
  test("after midnight wraps around", () => expect(formatClock(1510)).toBe("1:10 AM"));
  test("noon and evening", () => {
    expect(formatClock(720)).toBe("12:00 PM");
    expect(formatClock(1065)).toBe("5:45 PM");
  });
});

describe("dayTypeFor", () => {
  test("Saturday morning in Boston", () => expect(dayTypeFor(new Date("2026-12-12T15:00:00Z"))).toBe("saturday"));
  test("2:30 AM Sunday is still Saturday's service day", () =>
    expect(dayTypeFor(new Date("2026-12-13T07:30:00Z"))).toBe("saturday"));
  test("weekday", () => expect(dayTypeFor(new Date("2026-12-10T17:00:00Z"))).toBe("weekday"));
});

describe("serviceDayEpoch", () => {
  test("8:00 AM today in Boston (EST = UTC-5)", () =>
    expect(serviceDayEpoch(new Date("2026-12-12T15:00:00Z"), 480)).toBe(Date.UTC(2026, 11, 12, 13, 0) / 1000));
  test("1:00 AM belongs to the service day that started the previous morning", () =>
    expect(serviceDayEpoch(new Date("2026-12-13T06:30:00Z"), 1500)).toBe(Date.UTC(2026, 11, 13, 6, 0) / 1000));
  test("summer time (EDT = UTC-4)", () =>
    expect(serviceDayEpoch(new Date("2026-07-01T15:00:00Z"), 480)).toBe(Date.UTC(2026, 6, 1, 12, 0) / 1000));
});

describe("formatEpochClock", () => {
  test("Boston clock time of an instant", () => expect(formatEpochClock(Date.UTC(2026, 11, 12, 13, 0) / 1000)).toBe("8:00 AM"));
});

describe("planDate: which service day a trip is for", () => {
  // 2026-12-12 is a Saturday. Before 4 AM it is still Friday's service day.
  test("after midnight, a time that already passed tonight means the coming day", () =>
    expect(planDate(new Date("2026-12-12T07:10:00Z"), 480)).toEqual({ y: 2026, mo: 12, d: 12 })); // 2:10 AM, by 8 AM
  test("after midnight, a late train still ahead tonight stays tonight", () =>
    expect(planDate(new Date("2026-12-12T05:30:00Z"), 1485)).toEqual({ y: 2026, mo: 12, d: 11 })); // 12:30 AM, by 12:45 AM
  test("during the day, a time that passed stays today (the page says it passed)", () =>
    expect(planDate(new Date("2026-12-12T15:00:00Z"), 420)).toEqual({ y: 2026, mo: 12, d: 12 })); // 10 AM, by 7 AM
  test("during the day, a later time is today", () =>
    expect(planDate(new Date("2026-12-12T15:00:00Z"), 1020)).toEqual({ y: 2026, mo: 12, d: 12 }));
  test("crosses month ends", () =>
    expect(planDate(new Date("2027-01-01T07:00:00Z"), 480)).toEqual({ y: 2027, mo: 1, d: 1 })); // 2 AM Jan 1
});

describe("date helpers", () => {
  test("dayTypeOf", () => {
    expect(dayTypeOf({ y: 2026, mo: 12, d: 12 })).toBe("saturday");
    expect(dayTypeOf({ y: 2026, mo: 12, d: 13 })).toBe("sunday");
    expect(dayTypeOf({ y: 2026, mo: 12, d: 14 })).toBe("weekday");
  });
  test("epochAt: 8:00 AM on a given service date", () =>
    expect(epochAt({ y: 2026, mo: 12, d: 12 }, 480)).toBe(Date.UTC(2026, 11, 12, 13, 0) / 1000));
  test("isoDate pads month and day", () => expect(isoDate({ y: 2027, mo: 1, d: 5 })).toBe("2027-01-05"));
});

describe("serviceDayEpoch on days the clocks change", () => {
  test("spring forward (2026-03-08): 8:00 AM EDT is 12:00 UTC", () =>
    expect(serviceDayEpoch(new Date("2026-03-08T15:00:00Z"), 480)).toBe(Date.UTC(2026, 2, 8, 12, 0) / 1000));
  test("fall back (2026-11-01): 8:00 AM EST is 13:00 UTC", () =>
    expect(serviceDayEpoch(new Date("2026-11-01T15:00:00Z"), 480)).toBe(Date.UTC(2026, 10, 1, 13, 0) / 1000));
});
