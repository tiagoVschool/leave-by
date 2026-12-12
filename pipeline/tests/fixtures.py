"""Tiny hand-built LAMP days, so tests can check answers worked out by hand.

Only the columns the pipeline reads are written.
"""
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import duckdb

TZ = ZoneInfo("America/New_York")


def ts(service_date: str, hhmm: str) -> int:
    """POSIX seconds for a local wall time on a service date. "25:10" = 1:10 AM next day."""
    d = date.fromisoformat(service_date)
    h, m = map(int, hhmm.split(":"))
    day = d + timedelta(days=h // 24)
    return int(datetime(day.year, day.month, day.day, h % 24, m, tzinfo=TZ).timestamp())


def trip(route_id: str, trip_id: str, service_date: str, stops: list[tuple[str, str | None]]) -> list[dict]:
    """One trip's rows. Each stop is (station_id, "HH:MM") or (station_id, None) for a missing record.

    stop_sequence is 10, 20, ...; the train starts moving toward a stop 60 s before reaching it.
    """
    rows = []
    for i, (station, hhmm) in enumerate(stops):
        t = ts(service_date, hhmm) if hhmm else None
        rows.append(dict(
            service_date=int(service_date.replace("-", "")),
            route_id=route_id,
            trip_id=trip_id,
            parent_station=station,
            stop_sequence=(i + 1) * 10,
            stop_timestamp=t,
            move_timestamp=t - 60 if t is not None else None,
        ))
    return rows


def write_day(dir: Path, service_date: str, rows: list[dict]) -> Path:
    """Write one service day's rows as a LAMP-style Parquet file."""
    path = dir / f"{service_date}-subway-on-time-performance-v1.parquet"
    con = duckdb.connect()
    con.execute("""
        CREATE TABLE d (service_date BIGINT, route_id VARCHAR, trip_id VARCHAR, parent_station VARCHAR,
                        stop_sequence BIGINT, stop_timestamp BIGINT, move_timestamp BIGINT)
    """)
    con.executemany(
        "INSERT INTO d VALUES (?, ?, ?, ?, ?, ?, ?)",
        [(r["service_date"], r["route_id"], r["trip_id"], r["parent_station"],
          r["stop_sequence"], r["stop_timestamp"], r["move_timestamp"]) for r in rows],
    )
    con.execute(f"COPY d TO '{path.as_posix()}' (FORMAT parquet)")
    con.close()
    return path


def hm(minute: int) -> str:
    """Service-day minute -> "HH:MM" (hours may exceed 23)."""
    return f"{minute // 60:02d}:{minute % 60:02d}"
