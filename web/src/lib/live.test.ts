import { describe, expect, test } from "vitest";
import {
  type Alert, compareRide, countdownLabel, isLiveCovered, pairTrips, pickTrains, type Prediction, relevantAlerts, routesForTrip,
  type TripPrediction,
} from "./live";

const NOW = 1_800_000_000;
const pred = (tripId: string, p: Partial<Prediction>): Prediction => ({
  tripId, arrival: null, departure: null, scheduleRelationship: null, hasVehicle: true, stoppedHere: false, ...p,
});
const tp = (tripId: string, departO: number, arriveD: number): TripPrediction =>
  ({ tripId, arriveO: departO, departO, arriveD, stoppedAtO: false });

describe("pairTrips", () => {
  test("joins origin and destination predictions by trip", () => {
    const got = pairTrips([pred("a", { arrival: NOW + 100, departure: NOW + 130 })],
                          [pred("a", { arrival: NOW + 700 })], NOW);
    expect(got).toEqual([{ tripId: "a", arriveO: NOW + 100, departO: NOW + 130, arriveD: NOW + 700, stoppedAtO: false }]);
  });
  test("drops canceled and skipped trips", () => {
    const o = [pred("c", { departure: NOW + 100, scheduleRelationship: "CANCELED" }), pred("s", { departure: NOW + 100 })];
    const d = [pred("c", { arrival: NOW + 600 }), pred("s", { arrival: NOW + 600, scheduleRelationship: "SKIPPED" })];
    expect(pairTrips(o, d, NOW)).toEqual([]);
  });
  test("drops a train with no departure time and no vehicle data (riders can't board)", () => {
    expect(pairTrips([pred("x", { arrival: NOW + 100, hasVehicle: false })], [pred("x", { arrival: NOW + 600 })], NOW))
      .toEqual([]);
  });
  test("drops a train that already left the origin", () => {
    expect(pairTrips([pred("x", { departure: NOW - 60 })], [pred("x", { arrival: NOW + 600 })], NOW)).toEqual([]);
  });
  test("sorted by departure", () => {
    const got = pairTrips(
      [pred("late", { departure: NOW + 600 }), pred("early", { departure: NOW + 60 })],
      [pred("late", { arrival: NOW + 1200 }), pred("early", { arrival: NOW + 700 })], NOW);
    expect(got.map((t) => t.tripId)).toEqual(["early", "late"]);
  });
});

describe("pickTrains", () => {
  const BY = NOW + 3600;
  test("catch = latest train arriving at least 3 min early; safer = the one before", () => {
    const trips = [tp("a", NOW + 60, BY - 600), tp("b", NOW + 400, BY - 240), tp("c", NOW + 500, BY - 120)];
    expect(pickTrains(trips, NOW, BY)).toEqual({ catchTrip: trips[1], safer: trips[0] });
  });
  test("null when no train arrives with the margin", () => {
    expect(pickTrains([tp("c", NOW + 60, BY - 60)], NOW, BY)).toBeNull();
  });
  test("skips a train that already left", () => {
    const trips = [tp("gone", NOW - 30, BY - 900), tp("ok", NOW + 30, BY - 600)];
    expect(pickTrains(trips, NOW, BY)).toEqual({ catchTrip: trips[1], safer: null });
  });
});

describe("isLiveCovered", () => {
  const BY = NOW + 3600;
  test("false when every prediction arrives before by - 3 min", () =>
    expect(isLiveCovered([tp("a", NOW, BY - 900)], BY)).toBe(false));
  test("true once a prediction reaches by - 3 min", () =>
    expect(isLiveCovered([tp("a", NOW, BY - 900), tp("b", NOW + 300, BY - 100)], BY)).toBe(true));
});

describe("countdownLabel (MBTA display guidelines)", () => {
  test("Arriving at 30 s or less", () => expect(countdownLabel(25, false)).toBe("Arriving"));
  test("Boarding when stopped at the station", () => expect(countdownLabel(80, true)).toBe("Boarding"));
  test("minutes, rounding half up", () => {
    expect(countdownLabel(150, false)).toBe("3 min");
    expect(countdownLabel(89, false)).toBe("1 min");
  });
});

describe("compareRide", () => {
  test("within a minute is about usual", () => expect(compareRide(900, 860)).toBe("about usual"));
  test("slower", () => expect(compareRide(1080, 840)).toBe("4 min slower than usual"));
  test("faster", () => expect(compareRide(600, 840)).toBe("4 min faster than usual"));
  test("no history: no comparison", () => expect(compareRide(600, 0)).toBe(""));
});

describe("relevantAlerts", () => {
  const alert = (id: string, effect: string, severity: number, informed: Alert["informed"]): Alert =>
    ({ id, header: id, effect, severity, informed });
  test("keeps alerts on the trip's stations or the whole route, suspensions first", () => {
    const alerts = [
      alert("delay", "DELAY", 5, [{ route: "Orange" }]),
      alert("elsewhere", "STATION_CLOSURE", 7, [{ route: "Orange", stop: "place-ogmnl" }]),
      alert("susp", "SUSPENSION", 3, [{ route: "Orange", stop: "place-rugg" }]),
      alert("other line", "SUSPENSION", 9, [{ route: "Red" }]),
    ];
    expect(relevantAlerts(alerts, ["Orange"], ["place-forhl", "place-grnst", "place-rugg"]).map((a) => a.id))
      .toEqual(["susp", "delay"]);
  });
  test("informational alerts (severity under 3, e.g. stair renovations) are left out", () => {
    const alerts = [
      alert("stairs", "STATION_ISSUE", 1, [{ route: "Orange", stop: "place-rugg" }]),
      alert("delay", "DELAY", 6, [{ route: "Orange" }]),
    ];
    expect(relevantAlerts(alerts, ["Orange"], ["place-rugg"]).map((a) => a.id)).toEqual(["delay"]);
  });
});

describe("routesForTrip", () => {
  test("Orange Line", () => expect(routesForTrip("orange", "place-forhl", "place-rugg")).toEqual(["Orange"]));
  test("a trip touching an E-only station: only E trains (and E alerts) matter", () =>
    expect(routesForTrip("green", "place-nuniv", "place-pktrm")).toEqual(["Green-E"]));
  test("both stations on the shared stretch: any Green branch", () =>
    expect(routesForTrip("green", "place-coecl", "place-pktrm")).toEqual(["Green-B", "Green-C", "Green-D", "Green-E"]));
  test("a D-branch shuttle doesn't show on an E-only trip", () => {
    const shuttle: Alert = { id: "d", header: "D shuttle", effect: "SHUTTLE", severity: 7, informed: [{ route: "Green-D" }] };
    const eDelay: Alert = { id: "e", header: "E delay", effect: "DELAY", severity: 5, informed: [{ route: "Green-E" }] };
    expect(relevantAlerts([shuttle, eDelay], routesForTrip("green", "place-nuniv", "place-lngmd"), ["place-nuniv", "place-mfa", "place-lngmd"])
      .map((a) => a.id)).toEqual(["e"]);
  });
});
