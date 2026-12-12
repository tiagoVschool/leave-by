from reliability.stations import STATIONS, stations_for


def test_counts():
    assert len(stations_for("orange")) == 20
    assert len(stations_for("green")) == 25


def test_campus_flags():
    campus = {(s.line, s.station_id) for s in STATIONS if s.is_campus}
    assert campus == {
        ("orange", "place-rugg"), ("orange", "place-masta"),
        ("green", "place-prmnl"), ("green", "place-symcl"), ("green", "place-nuniv"),
        ("green", "place-mfa"), ("green", "place-lngmd"),
    }


def test_terminals():
    assert {s.station_id for s in STATIONS if s.is_terminal} == {
        "place-forhl", "place-ogmnl", "place-hsmnl", "place-mdftf",
    }


def test_positions_contiguous_and_ids_unique_per_line():
    for line in ("orange", "green"):
        st = stations_for(line)
        assert [s.position for s in st] == list(range(len(st)))
        assert len({s.station_id for s in st}) == len(st)
