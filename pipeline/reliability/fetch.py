"""Find and download the MBTA's daily subway performance files (LAMP).

The MBTA publishes one Parquet file per service day plus an index.csv listing
them all. We download into a local cache folder and skip files we already
have, so re-running is cheap. A file that keeps failing is skipped (and
logged) rather than failing the whole run: one missing day barely changes
percentiles computed over months.
"""
import csv
import io
import logging
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from .config import LAMP_INDEX_URL

log = logging.getLogger(__name__)

_RETRIES = 3
_RETRY_SLEEP_S = 2
_USER_AGENT = "campus-trip-times-pipeline"


@dataclass(frozen=True)
class DayFile:
    service_date: date
    url: str
    size_bytes: int


def parse_index(text: str) -> list[DayFile]:
    """Parse LAMP's index.csv (size_bytes,last_modified,service_date,file_url)."""
    return [
        DayFile(date.fromisoformat(row["service_date"]), row["file_url"], int(row["size_bytes"]))
        for row in csv.DictReader(io.StringIO(text))
    ]


def select_days(files: list[DayFile], start: date, end: date, today: date) -> list[DayFile]:
    """Files with start <= date <= end, sorted by date.

    Today's file (and anything later) is still being written, a ~3 KB stub,
    so it is always left out.
    """
    picked = [f for f in files if start <= f.service_date <= end and f.service_date < today]
    return sorted(picked, key=lambda f: f.service_date)


def _get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": _USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read()


def fetch_index() -> list[DayFile]:
    return parse_index(_get(LAMP_INDEX_URL).decode("utf-8"))


def _download_one(f: DayFile, cache_dir: Path) -> Path | None:
    path = cache_dir / f.url.rsplit("/", 1)[-1]
    if path.exists() and path.stat().st_size == f.size_bytes:
        return path
    for attempt in range(1, _RETRIES + 1):
        try:
            data = _get(f.url)
            part = path.with_name(path.name + ".part")
            part.write_bytes(data)
            part.replace(path)  # rename only once the whole file is on disk
            return path
        except OSError as e:
            log.warning("download %s failed (attempt %d/%d): %s", f.url, attempt, _RETRIES, e)
            if attempt < _RETRIES:
                time.sleep(_RETRY_SLEEP_S)
    log.error("giving up on %s", f.url)
    return None


def download(files: list[DayFile], cache_dir: Path, workers: int = 4) -> list[Path]:
    """Download files into cache_dir; returns local paths of the ones we have, in order."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=workers) as pool:
        results = list(pool.map(lambda f: _download_one(f, cache_dir), files))
    return [p for p in results if p is not None]
