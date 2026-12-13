import { afterEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetModules(); });

test("warns once in production when MBTA_API_KEY is missing (the site would run on the keyless limit)", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("MBTA_API_KEY", "");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [] }))));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { fetchAlerts } = await import("./mbta");
  await fetchAlerts(["Orange"]);
  await fetchAlerts(["Red"]);
  expect(warn).toHaveBeenCalledTimes(1);
});

test("fetchSchedule reads the MBTA's /services data for the trip's routes and date", async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [{
    id: "Holiday", type: "service",
    attributes: {
      schedule_type: "Sunday", schedule_typicality: 3, valid_days: [], start_date: "2026-12-25", end_date: "2027-01-01",
      added_dates: ["2026-12-25"], added_dates_notes: ["Christmas Day"], removed_dates: [], removed_dates_notes: [],
    },
  }] })));
  vi.stubGlobal("fetch", fetchMock);
  const { fetchSchedule } = await import("./mbta");
  expect(await fetchSchedule(["Orange"], { y: 2026, mo: 12, d: 25 })).toEqual({ dayType: "sunday", holiday: "Christmas Day" });
  expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("/services?filter%5Broute%5D=Orange");
});

test("fetchSchedule: if the MBTA can't answer, null (the page falls back to the calendar)", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
  const { fetchSchedule } = await import("./mbta");
  expect(await fetchSchedule(["Orange"], { y: 2026, mo: 12, d: 25 })).toBeNull();
});

test("no warning when the key is set", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("MBTA_API_KEY", "abc");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [] }))));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { fetchAlerts } = await import("./mbta");
  await fetchAlerts(["Orange"]);
  expect(warn).not.toHaveBeenCalled();
});
