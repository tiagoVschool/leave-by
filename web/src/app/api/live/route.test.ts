import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/mbta", () => ({ fetchPredictions: vi.fn(), fetchAlerts: vi.fn(), fetchSchedule: vi.fn() }));
vi.mock("@/lib/db", () => ({ getStations: vi.fn(), getAnswerRow: vi.fn() }));

import * as db from "@/lib/db";
import * as mbta from "@/lib/mbta";
import { GET } from "./route";

const at = (iso: string) => Date.parse(iso) / 1000;
const station = (stationId: string, position: number) =>
  ({ line: "orange" as const, stationId, name: stationId, position, isCampus: false, lastSeen: new Date() });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T12:00:00Z")); // 7:00 AM Thursday in Boston
  vi.mocked(db.getStations).mockResolvedValue([station("place-forhl", 0), station("place-grnst", 1), station("place-rugg", 2)]);
  vi.mocked(db.getAnswerRow).mockResolvedValue(null);
  vi.mocked(mbta.fetchAlerts).mockResolvedValue([]);
  vi.mocked(mbta.fetchSchedule).mockResolvedValue(null); // unknown: plain calendar
});
afterEach(() => vi.useRealTimers());

const get = (qs: string) => GET(new NextRequest(`http://localhost/api/live?${qs}`));
const TRIP = "line=orange&from=place-forhl&to=place-rugg&by=08:00&day=weekday";

test("MBTA down: planning mode with an error flag, still a 200", async () => {
  vi.mocked(mbta.fetchPredictions).mockRejectedValue(new Error("down"));
  const res = await get(TRIP);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ mode: "planning", error: true });
});

test("predictions covering the arrival time: live mode picks the train", async () => {
  const pred = (tripId: string, p: object) =>
    ({ tripId, arrival: null, departure: null, scheduleRelationship: null, hasVehicle: true, stoppedHere: false, ...p });
  vi.mocked(mbta.fetchPredictions).mockImplementation(async (stationId: string) =>
    stationId === "place-forhl"
      ? [pred("a", { departure: at("2026-12-10T12:30:00Z") }), pred("b", { departure: at("2026-12-10T12:42:00Z") })]
      : [pred("a", { arrival: at("2026-12-10T12:45:00Z") }), pred("b", { arrival: at("2026-12-10T12:58:00Z") })]);
  const body = await (await get(TRIP)).json();
  expect(body.mode).toBe("live");
  expect(body.catchTrip).toMatchObject({ departClock: "7:30 AM", arriveClock: "7:45 AM", rideMin: 15, departIn: 30 });
  expect(body.safer).toBeNull();
  expect(body.nextTrains.map((t: { label: string }) => t.label)).toEqual(["30 min", "42 min"]);
});

test("another day: no live lookup at all", async () => {
  const body = await (await get("line=orange&from=place-forhl&to=place-rugg&by=08:00&day=sunday")).json();
  expect(body).toMatchObject({ mode: "planning", checkedLive: false });
  expect(mbta.fetchPredictions).not.toHaveBeenCalled();
});

test("2 AM on a weeknight, arriving by 8 AM: that's the coming morning, not 'already passed'", async () => {
  vi.setSystemTime(new Date("2026-12-08T07:10:00Z")); // 2:10 AM Tuesday, still Monday's service day
  const body = await (await get(TRIP)).json();
  expect(body).toMatchObject({ mode: "planning", checkedLive: false });
  expect(body.passed).toBeUndefined();
  expect(mbta.fetchPredictions).not.toHaveBeenCalled();
});

test("Christmas runs a Sunday schedule: a Sunday plan gets live trains, a weekday plan doesn't", async () => {
  vi.setSystemTime(new Date("2026-12-25T12:00:00Z")); // 7:00 AM Friday, Christmas Day
  vi.mocked(mbta.fetchSchedule).mockResolvedValue({ dayType: "sunday", holiday: "Christmas Day" });
  vi.mocked(mbta.fetchPredictions).mockResolvedValue([]);
  await get("line=orange&from=place-forhl&to=place-rugg&by=08:00&day=sunday");
  expect(mbta.fetchPredictions).toHaveBeenCalled();
  vi.mocked(mbta.fetchPredictions).mockClear();
  const body = await (await get(TRIP)).json();
  expect(body).toMatchObject({ mode: "planning", checkedLive: false });
  expect(mbta.fetchPredictions).not.toHaveBeenCalled();
});

test("an arrival time that already passed today says so", async () => {
  const body = await (await get("line=orange&from=place-forhl&to=place-rugg&by=06:30&day=weekday")).json();
  expect(body).toMatchObject({ mode: "planning", checkedLive: false, passed: true });
  expect(mbta.fetchPredictions).not.toHaveBeenCalled();
});
