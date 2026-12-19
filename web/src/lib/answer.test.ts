import { describe, expect, test } from "vitest";
import { answerAt, checkPair, dataAsOf, notEnoughDataText, type AnswerRow } from "./answer";

describe("notEnoughDataText", () => {
  test("says how many days trains didn't run, so it doesn't read like a loading error", () =>
    expect(notEnoughDataText(13, 10, "saturday")).toBe(
      "Trains didn't run here at this time on 10 of the last 23 Saturdays (for example, during weekend track work), " +
      "so there aren't enough normal Saturdays for a reliable estimate. Try another time or day."));
  test("weekdays don't mention weekends", () =>
    expect(notEnoughDataText(12, 4, "weekday")).toBe(
      "Trains didn't run here at this time on 4 of the last 16 weekdays (for example, during track work), " +
      "so there aren't enough normal weekdays for a reliable estimate. Try another time or day."));
  test("the total is days with trains plus days without", () =>
    expect(notEnoughDataText(14, 1, "sunday")).toContain("on 1 of the last 15 Sundays"));
  test("when every day had trains, there just isn't enough history yet", () =>
    expect(notEnoughDataText(9, 0, "sunday")).toBe(
      "There are only 9 Sundays of data for this time, too few for a reliable estimate. Try another time or day."));
});

const I_8AM = 480 - 240;

function rowWith({ p50 = 0, p90 = 0, run = 0, not = 0 }: { p50?: number; p90?: number; run?: number; not?: number }): AnswerRow {
  const filled = (v: number) => Array.from({ length: 1380 }, (_, i) => (i === I_8AM ? v : 0));
  return {
    allowP50S: filled(p50),
    allowP90S: filled(p90),
    daysRunning: filled(run),
    daysNotRunning: filled(not),
    ridePerHourS: Array(23).fill(0),
  };
}

describe("answerAt", () => {
  test("enough data: be-at time plans for a bad day", () =>
    expect(answerAt(rowWith({ p50: 14 * 60, p90: 22 * 60, run: 61, not: 2 }), 480)).toEqual({
      status: "ok", beAtMin: 458, usualMin: 14, badMin: 22, daysRunning: 61, daysNotRunning: 2,
    }));
  test("partial minutes round up, so the plan is never too tight", () => {
    const a = answerAt(rowWith({ p50: 14 * 60 + 1, p90: 21 * 60 + 30, run: 61 }), 480);
    expect(a).toMatchObject({ usualMin: 15, badMin: 22, beAtMin: 458 });
  });
  test("too few days", () => expect(answerAt(rowWith({ run: 10, not: 3 }), 480).status).toBe("not_enough_data"));
  test("trains mostly not running", () => expect(answerAt(rowWith({ run: 5, not: 40 }), 480).status).toBe("not_running"));
  test("before 4 AM is outside the grid", () => expect(answerAt(rowWith({}), 230).status).toBe("out_of_range"));
  test("after the grid ends", () => expect(answerAt(rowWith({}), 240 + 1380).status).toBe("out_of_range"));
  test("no row for this pair", () => expect(answerAt(null, 480).status).toBe("no_such_pair"));
});

describe("checkPair", () => {
  const fh = { stationId: "place-forhl", name: "Forest Hills", lastSeen: new Date("2026-12-10") };
  const sym = { stationId: "place-symcl", name: "Symphony", lastSeen: new Date("2026-09-01") };
  const today = new Date("2026-12-12");
  test("same station", () => expect(checkPair(fh, fh, today)?.status).toBe("same_station"));
  test("closed station is named", () =>
    expect(checkPair(fh, sym, today)).toEqual({ status: "station_closed", stationName: "Symphony" }));
  test("never-seen station counts as closed", () =>
    expect(checkPair(fh, { ...sym, lastSeen: null }, today)).toEqual({ status: "station_closed", stationName: "Symphony" }));
  test("unknown station", () => expect(checkPair(fh, undefined, today)?.status).toBe("no_such_pair"));
  test("two open stations are fine", () =>
    expect(checkPair(fh, { ...sym, stationId: "place-rugg", lastSeen: new Date("2026-12-10") }, today)).toBeNull());
});

describe("dataAsOf", () => {
  test("is the newest day any station was served", () =>
    expect(dataAsOf([{ lastSeen: new Date("2026-12-01") }, { lastSeen: null }, { lastSeen: new Date("2026-12-11") }]))
      .toEqual(new Date("2026-12-11")));
  test("no data at all", () => expect(dataAsOf([{ lastSeen: null }])).toBeNull());
  test("if the nightly job stops, open stations don't start looking closed", () => {
    // Data stopped updating on Feb 14; it's now April. Measured against the data, Ruggles is still open.
    const fh = { stationId: "place-forhl", name: "Forest Hills", lastSeen: new Date("2027-02-14") };
    const rugg = { stationId: "place-rugg", name: "Ruggles", lastSeen: new Date("2027-02-14") };
    const asOf = dataAsOf([fh, rugg])!;
    expect(checkPair(fh, rugg, asOf)).toBeNull();
  });
});
