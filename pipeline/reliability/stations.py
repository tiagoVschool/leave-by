"""The stations the app covers, in order along each line.

Hardcoded on purpose: 45 rows are easy to review, and the MBTA's station IDs
(`place-...`) are stable. IDs match the `parent_station` column in LAMP files.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class Station:
    line: str          # "orange" or "green"
    station_id: str    # MBTA parent station ID, e.g. "place-rugg"
    name: str
    position: int      # 0-based order along the line
    is_campus: bool    # featured first in the station picker
    is_terminal: bool  # end of line: trains wait here before leaving


# Which MBTA routes count as trains on each line. On the Green Line, any
# branch's train counts if it stops at both stations (design doc 6.2).
LINE_ROUTES = {
    "orange": ["Orange"],
    "green": ["Green-B", "Green-C", "Green-D", "Green-E"],
}

_CAMPUS = {"place-rugg", "place-masta", "place-prmnl", "place-symcl",
           "place-nuniv", "place-mfa", "place-lngmd"}
_TERMINALS = {"place-forhl", "place-ogmnl", "place-hsmnl", "place-mdftf"}

# South to north.
_ORANGE = [
    ("place-forhl", "Forest Hills"),
    ("place-grnst", "Green Street"),
    ("place-sbmnl", "Stony Brook"),
    ("place-jaksn", "Jackson Square"),
    ("place-rcmnl", "Roxbury Crossing"),
    ("place-rugg", "Ruggles"),
    ("place-masta", "Massachusetts Avenue"),
    ("place-bbsta", "Back Bay"),
    ("place-tumnl", "Tufts Medical Center"),
    ("place-chncl", "Chinatown"),
    ("place-dwnxg", "Downtown Crossing"),
    ("place-state", "State"),
    ("place-haecl", "Haymarket"),
    ("place-north", "North Station"),
    ("place-ccmnl", "Community College"),
    ("place-sull", "Sullivan Square"),
    ("place-astao", "Assembly"),
    ("place-welln", "Wellington"),
    ("place-mlmnl", "Malden Center"),
    ("place-ogmnl", "Oak Grove"),
]

# The E route, Heath Street to Medford/Tufts.
_GREEN = [
    ("place-hsmnl", "Heath Street"),
    ("place-bckhl", "Back of the Hill"),
    ("place-rvrwy", "Riverway"),
    ("place-mispk", "Mission Park"),
    ("place-fenwd", "Fenwood Road"),
    ("place-brmnl", "Brigham Circle"),
    ("place-lngmd", "Longwood Medical Area"),
    ("place-mfa", "Museum of Fine Arts"),
    ("place-nuniv", "Northeastern University"),
    ("place-symcl", "Symphony"),
    ("place-prmnl", "Prudential"),
    ("place-coecl", "Copley"),
    ("place-armnl", "Arlington"),
    ("place-boyls", "Boylston"),
    ("place-pktrm", "Park Street"),
    ("place-gover", "Government Center"),
    ("place-haecl", "Haymarket"),
    ("place-north", "North Station"),
    ("place-spmnl", "Science Park/West End"),
    ("place-lech", "Lechmere"),
    ("place-esomr", "East Somerville"),
    ("place-gilmn", "Gilman Square"),
    ("place-mgngl", "Magoun Square"),
    ("place-balsq", "Ball Square"),
    ("place-mdftf", "Medford/Tufts"),
]


def _build(line: str, rows: list[tuple[str, str]]) -> list[Station]:
    return [
        Station(line, sid, name, i, sid in _CAMPUS, sid in _TERMINALS)
        for i, (sid, name) in enumerate(rows)
    ]


STATIONS: list[Station] = _build("orange", _ORANGE) + _build("green", _GREEN)


def stations_for(line: str) -> list[Station]:
    """Stations of one line, in order."""
    return [s for s in STATIONS if s.line == line]
