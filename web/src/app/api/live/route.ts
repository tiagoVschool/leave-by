// GET /api/live?line=&from=&to=&by=HH:MM&day=
// Live data for the trip panel: alerts always; "leaving soon" mode when the
// chosen day is today, the arrival time is still ahead, and MBTA predictions
// reach that far. Any failure returns planning mode with error: true (status 200),
// so the history-based answer on the page always stands on its own.
import type { NextRequest } from "next/server";
import { getAnswerRow, getStations, type Line } from "@/lib/db";
import {
  type DayType, dayTypeOf, epochAt, formatEpochClock, nowServiceMinute, parseArriveBy, planDate, sameDate, serviceDate,
} from "@/lib/grid";
import {
  compareRide, countdownLabel, isLiveCovered, pairTrips, pickTrains, relevantAlerts, routesForTrip, type TripPrediction,
} from "@/lib/live";
import { fetchAlerts, fetchPredictions, fetchSchedule } from "@/lib/mbta";

export type TrainOut = { departIn: number; departClock: string; arriveClock: string; rideMin: number };
export type AlertOut = { id: string; header: string; effect: string };
export type LiveResponse =
  | { mode: "live"; alerts: AlertOut[]; catchTrip: TrainOut | null; safer: TrainOut | null; rideNote: string;
      nextTrains: { tripId: string; label: string }[] }
  | { mode: "planning"; alerts: AlertOut[]; checkedLive: boolean; nextTrains: { tripId: string; label: string }[];
      passed?: true; error?: true };

const json = (body: LiveResponse) => Response.json(body);

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const line: Line = sp.get("line") === "green" ? "green" : "orange";
  const from = sp.get("from") ?? "";
  const to = sp.get("to") ?? "";
  const byMin = parseArriveBy(sp.get("by") ?? "");
  const day = sp.get("day");
  const now = new Date();
  const nowS = Math.floor(now.getTime() / 1000);

  try {
    const stations = await getStations(line);
    const iFrom = stations.findIndex((s) => s.stationId === from);
    const iTo = stations.findIndex((s) => s.stationId === to);
    if (iFrom < 0 || iTo < 0 || iFrom === iTo || byMin === null) {
      return json({ mode: "planning", alerts: [], checkedLive: false, nextTrains: [] });
    }
    const between = stations.slice(Math.min(iFrom, iTo), Math.max(iFrom, iTo) + 1).map((s) => s.stationId);
    const routes = routesForTrip(line, from, to);
    const planned = planDate(now, byMin);
    const [allAlerts, schedule] = await Promise.all([fetchAlerts(routes), fetchSchedule(routes, planned)]);
    const alerts = relevantAlerts(allAlerts, routes, between).map(({ id, header, effect }) => ({ id, header, effect }));

    // Live trains only make sense for the service day running now, and for the day type the
    // MBTA is actually running (Sunday on Christmas). After midnight a plan for "8:00 AM" is
    // for the coming morning (planDate), too far ahead for predictions.
    const runningType = schedule?.dayType ?? dayTypeOf(planned);
    if (!sameDate(planned, serviceDate(now)) || day !== runningType) {
      return json({ mode: "planning", alerts, checkedLive: false, nextTrains: [] });
    }
    const arriveByS = epochAt(planned, byMin);
    if (arriveByS <= nowS) {
      return json({ mode: "planning", alerts, checkedLive: false, nextTrains: [], passed: true });
    }

    const [atO, atD] = await Promise.all([fetchPredictions(from, routes), fetchPredictions(to, routes)]);
    const trips = pairTrips(atO, atD, nowS);
    const nextTrains = trips.slice(0, 3).map((t) => ({ tripId: t.tripId, label: countdownLabel(t.arriveO - nowS, t.stoppedAtO) }));
    if (!isLiveCovered(trips, arriveByS)) {
      return json({ mode: "planning", alerts, checkedLive: true, nextTrains });
    }

    const pick = pickTrains(trips, nowS, arriveByS);
    const row = await getAnswerRow(line, from, to, day as DayType);
    const train = (t: TripPrediction): TrainOut => ({
      departIn: Math.max(0, Math.floor((t.departO - nowS) / 60 + 0.5)),
      departClock: formatEpochClock(t.departO),
      arriveClock: formatEpochClock(t.arriveD),
      rideMin: Math.round((t.arriveD - t.departO) / 60),
    });
    let rideNote = "";
    if (pick && row) {
      const hour = Math.floor(nowServiceMinute(new Date(pick.catchTrip.departO * 1000)) / 60);
      rideNote = compareRide(pick.catchTrip.arriveD - pick.catchTrip.departO, row.ridePerHourS[hour - 4] ?? 0);
    }
    return json({
      mode: "live", alerts, rideNote, nextTrains,
      catchTrip: pick ? train(pick.catchTrip) : null,
      safer: pick?.safer ? train(pick.safer) : null,
    });
  } catch (e) {
    console.error("live route failed:", e);
    return json({ mode: "planning", alerts: [], checkedLive: false, nextTrains: [], error: true });
  }
}
