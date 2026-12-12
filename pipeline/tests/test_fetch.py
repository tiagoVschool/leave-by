from datetime import date

from reliability import fetch
from reliability.fetch import DayFile, download, parse_index, select_days

SAMPLE = """size_bytes,last_modified,service_date,file_url
1773888,2026-12-11 00:22:55+00:00,2026-12-09,https://x/2026-12-09-subway-on-time-performance-v1.parquet
1756526,2026-12-11 08:36:30+00:00,2026-12-10,https://x/2026-12-10-subway-on-time-performance-v1.parquet
3286,2026-12-11 08:26:22+00:00,2026-12-11,https://x/2026-12-11-subway-on-time-performance-v1.parquet
"""


def test_parse_index():
    files = parse_index(SAMPLE)
    assert files[0] == DayFile(
        date(2026, 12, 9), "https://x/2026-12-09-subway-on-time-performance-v1.parquet", 1773888
    )
    assert len(files) == 3


def test_select_days_inclusive_and_excludes_today():
    files = parse_index(SAMPLE)
    got = select_days(files, date(2026, 12, 9), date(2026, 12, 11), today=date(2026, 12, 11))
    assert [f.service_date for f in got] == [date(2026, 12, 9), date(2026, 12, 10)]


def test_download_skips_cached_and_survives_failures(tmp_path, monkeypatch):
    a = DayFile(date(2026, 12, 9), "https://x/a.parquet", 3)
    b = DayFile(date(2026, 12, 10), "https://x/b.parquet", 3)
    (tmp_path / "a.parquet").write_bytes(b"abc")  # already cached, same size
    calls = []

    def fake_get(url):
        calls.append(url)
        raise OSError("boom")

    monkeypatch.setattr(fetch, "_get", fake_get)
    monkeypatch.setattr(fetch, "_RETRY_SLEEP_S", 0)
    assert download([a, b], tmp_path) == [tmp_path / "a.parquet"]
    assert calls == ["https://x/b.parquet"] * 3  # A never fetched, B retried 3 times then skipped


def test_download_writes_new_file(tmp_path, monkeypatch):
    a = DayFile(date(2026, 12, 9), "https://x/a.parquet", 3)
    monkeypatch.setattr(fetch, "_get", lambda url: b"xyz")
    assert download([a], tmp_path) == [tmp_path / "a.parquet"]
    assert (tmp_path / "a.parquet").read_bytes() == b"xyz"
    assert not (tmp_path / "a.parquet.part").exists()
