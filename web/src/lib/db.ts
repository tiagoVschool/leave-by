// Database reads. The pipeline writes these tables; the site only reads them.
import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import type { AnswerRow } from "./answer";
import { strictSsl } from "./dbUrl";
import type { DayType } from "./grid";

export type Line = "orange" | "green";
export const LINES: Line[] = ["orange", "green"];

// One client per server process (Next's dev server reloads modules, so keep it on globalThis).
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };
const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({ adapter: new PrismaPg({ connectionString: strictSsl(process.env.DATABASE_URL) }) });
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export type Station = {
  line: Line;
  stationId: string;
  name: string;
  position: number;
  isCampus: boolean;
  lastSeen: Date | null;
};

export async function getStations(line: Line): Promise<Station[]> {
  const rows = await prisma.station.findMany({ where: { line }, orderBy: { position: "asc" } });
  return rows.map((r) => ({
    line, stationId: r.stationId, name: r.name, position: r.position, isCampus: r.isCampus, lastSeen: r.lastSeen,
  }));
}

export async function getAnswerRow(line: Line, origin: string, dest: string, dayType: DayType): Promise<AnswerRow | null> {
  const r = await prisma.answer.findUnique({
    where: { line_origin_dest_dayType: { line, origin, dest, dayType } },
  });
  if (!r) return null;
  return {
    allowP50S: r.allowP50S, allowP90S: r.allowP90S,
    daysRunning: r.daysRunning, daysNotRunning: r.daysNotRunning, ridePerHourS: r.ridePerHourS,
  };
}

export type TrendPoint = { month: string; usualMin: number; badMin: number; days: number };

export async function getTrend(line: Line, origin: string, dest: string): Promise<TrendPoint[]> {
  const rows = await prisma.trend.findMany({ where: { line, origin, dest }, orderBy: { month: "asc" } });
  return rows.map((r) => ({
    month: r.month.toISOString().slice(0, 7),
    usualMin: Math.round((r.allowP50S / 60) * 10) / 10,
    badMin: Math.round((r.allowP90S / 60) * 10) / 10,
    days: r.days,
  }));
}

export type Run = {
  kind: string;
  finishedAt: Date;
  filesRead: number;
  bytesRead: number;
  rowsRead: number;
  rowsKept: number;
  missingRate: Record<string, number>;
  windowStart: Date | null;
  windowEnd: Date | null;
  seconds: number;
};

async function latestRun(kind: string): Promise<Run | null> {
  const r = await prisma.pipelineRun.findFirst({ where: { kind, status: "ok" }, orderBy: { finishedAt: "desc" } });
  if (!r || !r.finishedAt || !r.startedAt) return null;
  return {
    kind,
    finishedAt: r.finishedAt,
    filesRead: r.filesRead ?? 0,
    bytesRead: Number(r.bytesRead ?? 0),
    rowsRead: Number(r.rowsRead ?? 0),
    rowsKept: Number(r.rowsKept ?? 0),
    missingRate: (r.missingRate ?? {}) as Record<string, number>,
    windowStart: r.windowStart,
    windowEnd: r.windowEnd,
    seconds: (r.finishedAt.getTime() - r.startedAt.getTime()) / 1000,
  };
}

export async function getLatestRuns(): Promise<{ backfill: Run | null; nightly: Run | null }> {
  const [backfill, nightly] = await Promise.all([latestRun("backfill"), latestRun("nightly")]);
  return { backfill, nightly };
}
