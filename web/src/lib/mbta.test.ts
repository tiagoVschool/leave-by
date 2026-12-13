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

test("no warning when the key is set", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("MBTA_API_KEY", "abc");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [] }))));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { fetchAlerts } = await import("./mbta");
  await fetchAlerts(["Orange"]);
  expect(warn).not.toHaveBeenCalled();
});
