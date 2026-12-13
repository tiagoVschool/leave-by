import { describe, expect, test } from "vitest";
import { dayTypeFor, formatClock, formatEpochClock, parseArriveBy, serviceDayEpoch } from "./grid";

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

describe("serviceDayEpoch on days the clocks change", () => {
  test("spring forward (2026-03-08): 8:00 AM EDT is 12:00 UTC", () =>
    expect(serviceDayEpoch(new Date("2026-03-08T15:00:00Z"), 480)).toBe(Date.UTC(2026, 2, 8, 12, 0) / 1000));
  test("fall back (2026-11-01): 8:00 AM EST is 13:00 UTC", () =>
    expect(serviceDayEpoch(new Date("2026-11-01T15:00:00Z"), 480)).toBe(Date.UTC(2026, 10, 1, 13, 0) / 1000));
});
