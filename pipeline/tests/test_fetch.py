from datetime import date

from reliability import fetch
from reliability.fetch import DayFile, download, parse_index, select_days

SAMPLE = """size_bytes,last_modified,service_date,file_url
1773888,2026-12-11 00:22:55+00:00,2026-12-09,https://performancedata.mbta.com/lamp/subway-on-time-performance-v1/2026-12-09-subway-on-time-performance-v1.parquet
1756526,2026-12-11 08:36:30+00:00,2026-12-10,https://performancedata.mbta.com/lamp/subway-on-time-performance-v1/2026-12-10-subway-on-time-performance-v1.parquet
3286,2026-12-11 08:26:22+00:00,2026-12-11,https://performancedata.mbta.com/lamp/subway-on-time-performance-v1/2026-12-11-subway-on-time-performance-v1.parquet
5,2026-12-11 08:26:22+00:00,2026-12-08,https://evil.example.com/2026-12-08.parquet
6,2026-12-11 08:26:22+00:00,2026-12-07,http://performancedata.mbta.com/../../x.parquet
"""


def test_parse_index():
    files = parse_index(SAMPLE)
    assert files[0] == DayFile(
        date(2026, 12, 9),
        "https://performancedata.mbta.com/lamp/subway-on-time-performance-v1/2026-12-09-subway-on-time-performance-v1.parquet",
        1773888,
    )
    assert len(files) == 3  # rows pointing at another host, or not https, are dropped


def test_select_days_inclusive_and_excludes_today():
    files = parse_index(SAMPLE)
    got = select_days(files, date(2026, 12, 9), date(2026, 12, 11), today=date(2026, 12, 11))
    assert [f.service_date for f in got] == [date(2026, 12, 9), date(2026, 12, 10)]


def test_download_skips_cached_and_survives_failures(tmp_path, monkeypatch):
    a = DayFile(date(2026, 12, 9), "https://performancedata.mbta.com/a.parquet", 3)
    b = DayFile(date(2026, 12, 10), "https://performancedata.mbta.com/b.parquet", 3)
    (tmp_path / "2026-12-09.parquet").write_bytes(b"abc")  # already cached, same size
    calls = []

    def fake_get(url):
        calls.append(url)
        raise OSError("boom")

    monkeypatch.setattr(fetch, "_get", fake_get)
    monkeypatch.setattr(fetch, "_RETRY_SLEEP_S", 0)
    assert download([a, b], tmp_path) == [tmp_path / "2026-12-09.parquet"]
    assert calls == ["https://performancedata.mbta.com/b.parquet"] * 3  # A never fetched, B retried 3 times then skipped


def test_download_writes_new_file(tmp_path, monkeypatch):
    a = DayFile(date(2026, 12, 9), "https://performancedata.mbta.com/a.parquet", 3)
    monkeypatch.setattr(fetch, "_get", lambda url: b"xyz")
    assert download([a], tmp_path) == [tmp_path / "2026-12-09.parquet"]
    assert (tmp_path / "2026-12-09.parquet").read_bytes() == b"xyz"
    assert not (tmp_path / "2026-12-09.parquet.part").exists()


def test_select_days_skips_stub_files():
    # A ~3 KB file is a day LAMP hasn't finished writing: using it would count as "no trains ran".
    text = SAMPLE.replace("1756526,2026-12-11 08:36:30", "3286,2026-12-11 08:36:30")
    got = select_days(parse_index(text), date(2026, 12, 9), date(2026, 12, 10), today=date(2026, 12, 12))
    assert [f.service_date for f in got] == [date(2026, 12, 9)]


def test_download_survives_incomplete_read(tmp_path, monkeypatch):
    import http.client
    a = DayFile(date(2026, 12, 9), "https://performancedata.mbta.com/a.parquet", 3)

    def cut_off(url):
        raise http.client.IncompleteRead(b"par")

    monkeypatch.setattr(fetch, "_get", cut_off)
    monkeypatch.setattr(fetch, "_RETRY_SLEEP_S", 0)
    assert download([a], tmp_path) == []  # skipped, not a crash
