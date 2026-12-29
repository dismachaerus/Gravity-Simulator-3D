#!/usr/bin/env python3
"""Build the 64-body Solar System state from direct JPL physical centres.

The Sun and all eight physical planet centres are fetched directly from JPL
Horizons in the Solar-System-barycentric frame. Every modelled moon is fetched
relative to its physical host-planet centre. The absolute moon state is formed
by adding that relative state to the directly fetched physical planet-centre
state. No planetary-system barycentre is used to reconstruct or shift a planet.

After all 64 physical states are assembled, one common translation and boost
places the complete model in its global centre-of-mass inertial frame.

All vectors use geometric J2000 ecliptic coordinates. Physical masses and
orbital distances are not visually scaled; only rendered radii are enlarged.
"""
from __future__ import annotations

import csv
import json
import math
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

EPOCH_UTC = "2026-12-24 14:24:55"
EPOCH_ISO = "2026-12-24T14:24:55Z"
EPOCH_GENEVA = "2026-12-24T15:24:55+01:00"
HORIZONS_URL = "https://ssd.jpl.nasa.gov/api/horizons.api"

AU_KM = 149597870.7
AU_M = AU_KM * 1000.0
SIM_UNITS_PER_AU = 5000.0
GM_SUN_KM3_S2 = 132712440041.279419
GM_SUN_M3_S2 = GM_SUN_KM3_S2 * 1.0e9
SECONDS_PER_SIM_UNIT = math.sqrt((AU_M / SIM_UNITS_PER_AU) ** 3 /
                                 (GM_SUN_M3_S2 / 8000000.0))
VELOCITY_FACTOR = SIM_UNITS_PER_AU * SECONDS_PER_SIM_UNIT / 86400.0
VISUAL_RADIUS_FACTOR = 20.0

SAT415_SPK_URL = "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/satellites/sat415.bsp"
SAT415_LSK_URL = "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/lsk/naif0012.tls"
SAT415_TARGETS = {"Janus": "610", "Epimetheus": "611", "Atlas": "615", "Prometheus": "616", "Pandora": "617", "Pan": "618"}

# JPL planetary-system barycentre IDs and physical planet-centre IDs.
SYSTEM_BARYCENTRE_IDS = {
    "Mercury": "1", "Venus": "2", "Earth": "3", "Mars": "4",
    "Jupiter": "5", "Saturn": "6", "Uranus": "7", "Neptune": "8",
}
PLANET_CENTRE_IDS = {
    "Mercury": "199", "Venus": "299", "Earth": "399", "Mars": "499",
    "Jupiter": "599", "Saturn": "699", "Uranus": "799", "Neptune": "899",
}
SYSTEM_HOST_BY_ID_PREFIX = {
    "3": "Earth", "4": "Mars", "5": "Jupiter", "6": "Saturn",
    "7": "Uranus", "8": "Neptune",
}

# Horizons target IDs, standard gravitational parameters (km^3/s^2),
# mean radii (km), display hue, and body class.
TARGETS = [
    {"name": "Sun", "id": "10", "gm": GM_SUN_KM3_S2, "radius": 695700.0, "hue": 40, "kind": "star"},
    {"name": "Mercury", "id": "199", "gm": 22031.868551, "radius": 2439.7, "hue": 35, "kind": "planet"},
    {"name": "Venus", "id": "299", "gm": 324858.592, "radius": 6051.8, "hue": 48, "kind": "planet"},
    {"name": "Earth", "id": "399", "gm": 398600.435507, "radius": 6371.0, "hue": 200, "kind": "planet"},
    {"name": "Mars", "id": "499", "gm": 42828.37362, "radius": 3389.5, "hue": 15, "kind": "planet"},
    {"name": "Jupiter", "id": "599", "gm": 126686531.9, "radius": 69911.0, "hue": 210, "kind": "planet"},
    {"name": "Saturn", "id": "699", "gm": 37931206.23, "radius": 58232.0, "hue": 45, "kind": "planet"},
    {"name": "Uranus", "id": "799", "gm": 5793951.3, "radius": 25362.0, "hue": 180, "kind": "planet"},
    {"name": "Neptune", "id": "899", "gm": 6835099.97, "radius": 24622.0, "hue": 225, "kind": "planet"},

    {"name": "Moon", "id": "301", "gm": 4902.800000000000, "radius": 1737.4, "hue": 50, "kind": "moon"},
    {"name": "Phobos", "id": "401", "gm": 0.0007087000000000000, "radius": 11.2667, "hue": 25, "kind": "moon"},
    {"name": "Deimos", "id": "402", "gm": 0.00009619999999999999, "radius": 6.2, "hue": 28, "kind": "moon"},
    {"name": "Amalthea", "id": "505", "gm": 0.1645600000000000, "radius": 83.5, "hue": 200, "kind": "moon"},
    {"name": "Io", "id": "501", "gm": 5959.915470000000, "radius": 1821.6, "hue": 35, "kind": "moon"},
    {"name": "Europa", "id": "502", "gm": 3202.712100000000, "radius": 1560.8, "hue": 195, "kind": "moon"},
    {"name": "Ganymede", "id": "503", "gm": 9887.832750000000, "radius": 2634.1, "hue": 215, "kind": "moon"},
    {"name": "Callisto", "id": "504", "gm": 7179.283400000000, "radius": 2410.3, "hue": 225, "kind": "moon"},

    {"name": "Mimas", "id": "601", "gm": 2.503490000000000, "radius": 198.2, "hue": 48, "kind": "moon"},
    {"name": "Enceladus", "id": "602", "gm": 7.210370000000000, "radius": 252.1, "hue": 55, "kind": "moon"},
    {"name": "Tethys", "id": "603", "gm": 41.21353000000000, "radius": 531.1, "hue": 52, "kind": "moon"},
    {"name": "Dione", "id": "604", "gm": 73.11606999999999, "radius": 561.4, "hue": 45, "kind": "moon"},
    {"name": "Rhea", "id": "605", "gm": 153.9417500000000, "radius": 763.8, "hue": 50, "kind": "moon"},
    {"name": "Titan", "id": "606", "gm": 8978.137100000000, "radius": 2574.7, "hue": 30, "kind": "moon"},
    {"name": "Hyperion", "id": "607", "gm": 0.3704900000000000, "radius": 135.0, "hue": 36, "kind": "moon"},
    {"name": "Iapetus", "id": "608", "gm": 120.5151100000000, "radius": 734.5, "hue": 42, "kind": "moon"},
    {"name": "Phoebe", "id": "609", "gm": 0.5547900000000000, "radius": 106.5, "hue": 38, "kind": "moon"},
    # JPL NAIF SAT415 (SATORBINT), exact common-epoch vectors.
    {"name": "Janus", "id": "610", "gm": 0.1266171470048143, "radius": 89.2, "hue": 48, "kind": "moon"},
    {"name": "Epimetheus", "id": "611", "gm": 0.03513573795476823, "radius": 58.2, "hue": 52, "kind": "moon"},

    {"name": "Miranda", "id": "705", "gm": 4.300000000000000, "radius": 235.8, "hue": 180, "kind": "moon"},
    {"name": "Ariel", "id": "701", "gm": 83.50000000000000, "radius": 578.9, "hue": 185, "kind": "moon"},
    {"name": "Umbriel", "id": "702", "gm": 85.09999999999999, "radius": 584.7, "hue": 195, "kind": "moon"},
    {"name": "Titania", "id": "703", "gm": 226.9000000000000, "radius": 788.9, "hue": 175, "kind": "moon"},
    {"name": "Oberon", "id": "704", "gm": 205.3000000000000, "radius": 761.4, "hue": 190, "kind": "moon"},
    {"name": "Triton", "id": "801", "gm": 1428.495460000000, "radius": 1353.4, "hue": 225, "kind": "moon"},
    {"name": "Thebe", "id": "514", "gm": 0.03015, "radius": 49.30, "hue": 200, "kind": "moon"},
    {"name": "Himalia", "id": "506", "gm": 0.15155, "radius": 85.00, "hue": 220, "kind": "moon"},
    {"name": "Nereid", "id": "802", "gm": 2.002290000000000, "radius": 170.00, "hue": 240, "kind": "moon", "massEstimated": True, "massEstimateNote": "NASA/NSSDC fact-sheet estimate: 0.3 × 10^20 kg."},
    {"name": "Larissa", "id": "807", "gm": 0.25484, "radius": 96.00, "hue": 210, "kind": "moon"},
    {"name": "Proteus", "id": "808", "gm": 2.58342, "radius": 208.00, "hue": 235, "kind": "moon"},
    # Elara's mass is estimated from its adopted radius and an assumed bulk density of 1.0 g/cm^3.
    {"name": "Metis", "id": "516", "gm": 0.00250, "radius": 21.50, "hue": 205, "kind": "moon"},
    {"name": "Adrastea", "id": "515", "gm": 0.00014, "radius": 8.20, "hue": 210, "kind": "moon"},
    {"name": "Elara", "id": "507", "gm": 0.02222796476569808, "radius": 43.00, "hue": 220, "kind": "moon", "massEstimated": True, "massEstimateNote": "Estimated from the model's adopted 43 km mean radius and assumed bulk density 1.0 g/cm³."},
    # Additional Saturnian moons. Four inner moons use the SAT415 SPK; Helene uses SAT441/Horizons.
    {"name": "Atlas", "id": "615", "gm": 0.0003706118176942448, "radius": 15.10, "hue": 45, "kind": "moon"},
    {"name": "Prometheus", "id": "616", "gm": 0.01070895671085887, "radius": 43.10, "hue": 42, "kind": "moon"},
    {"name": "Pandora", "id": "617", "gm": 0.009257606767398299, "radius": 40.60, "hue": 48, "kind": "moon"},
    {"name": "Pan", "id": "618", "gm": 0.00028, "radius": 14.00, "hue": 50, "kind": "moon"},
    {"name": "Helene", "id": "612", "gm": 0.00048, "radius": 18.00, "hue": 55, "kind": "moon"},
    # Uranian inner-moon masses: French et al. (2024), converted from 10^16 kg with G.
    {"name": "Cordelia", "id": "706", "gm": 0.0040579744, "radius": 21.00, "hue": 180, "kind": "moon"},
    {"name": "Ophelia", "id": "707", "gm": 0.0023827251, "radius": 23.00, "hue": 182, "kind": "moon"},
    {"name": "Bianca", "id": "708", "gm": 0.0042582034, "radius": 27.00, "hue": 184, "kind": "moon"},
    {"name": "Cressida", "id": "709", "gm": 0.0122740377, "radius": 41.00, "hue": 186, "kind": "moon"},
    {"name": "Desdemona", "id": "710", "gm": 0.0082561091, "radius": 35.00, "hue": 188, "kind": "moon"},
    {"name": "Juliet", "id": "711", "gm": 0.0258362153, "radius": 53.00, "hue": 190, "kind": "moon"},
    {"name": "Portia", "id": "712", "gm": 0.0778957553, "radius": 70.00, "hue": 192, "kind": "moon"},
    {"name": "Rosalind", "id": "713", "gm": 0.0117400937, "radius": 36.00, "hue": 194, "kind": "moon"},
    {"name": "Belinda", "id": "714", "gm": 0.0164921953, "radius": 45.00, "hue": 196, "kind": "moon"},
    {"name": "Puck", "id": "715", "gm": 0.1275, "radius": 81.00, "hue": 198, "kind": "moon"},
    # Caliban and Sycorax masses are estimated from adopted radii and an assumed bulk density of 1.0 g/cm^3.
    {"name": "Caliban", "id": "716", "gm": 0.01304373104391324, "radius": 36.00, "hue": 205, "kind": "moon", "massEstimated": True, "massEstimateNote": "Estimated from the model's adopted 36 km mean radius and assumed bulk density 1.0 g/cm³."},
    {"name": "Sycorax", "id": "717", "gm": 0.1179446166441808, "radius": 75.00, "hue": 210, "kind": "moon", "massEstimated": True, "massEstimateNote": "Estimated from the model's adopted 75 km mean radius and assumed bulk density 1.0 g/cm³."},
    # Neptune's inner moons use published JPL physical parameters; Hippocamp uses the NASA/NSSDC fact-sheet mass estimate.
    {"name": "Naiad", "id": "803", "gm": 0.00853, "radius": 29.00, "hue": 220, "kind": "moon"},
    {"name": "Thalassa", "id": "804", "gm": 0.02359, "radius": 40.00, "hue": 222, "kind": "moon"},
    {"name": "Despina", "id": "805", "gm": 0.11673, "radius": 74.00, "hue": 224, "kind": "moon"},
    {"name": "Galatea", "id": "806", "gm": 0.18990, "radius": 79.00, "hue": 226, "kind": "moon"},
    {"name": "Hippocamp", "id": "814", "gm": 0.002002290000000000, "radius": 17.00, "hue": 230, "kind": "moon", "massEstimated": True, "massEstimateNote": "NASA/NSSDC fact-sheet estimate: 0.0003 × 10^20 kg."},
]

# Ring-plane normals are expressed in the same J2000 ecliptic frame as
# Horizons vectors.  Inner/outer radii describe the principal visible systems.
RINGS = {
    "Jupiter": {
        "innerKm": 92000.0, "outerKm": 129000.0,
        "normal": [-0.0145935238121, -0.0357896971494, 0.999252784155],
        "color": "rgba(190,165,122,0.48)",
    },
    "Saturn": {
        "innerKm": 66900.0, "outerKm": 136775.0,
        "normal": [0.0855054594768, 0.4624387086600, 0.882518700727],
        "color": "rgba(221,199,151,0.62)",
    },
    "Uranus": {
        "innerKm": 38000.0, "outerKm": 51149.0,
        "normal": [-0.211999581538, -0.967989001880, 0.134363200568],
        "color": "rgba(170,208,220,0.48)",
    },
    "Neptune": {
        "innerKm": 41900.0, "outerKm": 62933.0,
        "normal": [0.360420672111, -0.313266692646, 0.878613065231],
        "color": "rgba(134,165,218,0.45)",
    },
}


def host_for_moon(target: dict) -> str:
    """Resolve the JPL satellite-ID prefix to its physical host planet."""
    if target.get("kind") != "moon":
        raise ValueError(f"{target.get('name')} is not a moon target")
    host = SYSTEM_HOST_BY_ID_PREFIX.get(str(target["id"])[0])
    if host is None:
        raise ValueError(f"No planetary system is mapped for moon {target['name']} ({target['id']})")
    return host


def fetch_vector(target: dict, center: str = "@0") -> tuple[dict, tuple[float, ...]]:
    """Fetch one geometric Cartesian state in J2000 ecliptic axes."""
    params = {
        "format": "json",
        "COMMAND": f"'{target['id']}'",
        "OBJ_DATA": "'NO'",
        "MAKE_EPHEM": "'YES'",
        "EPHEM_TYPE": "'VECTORS'",
        "CENTER": f"'{center}'",
        "TLIST": f"'{EPOCH_UTC}'",
        "TLIST_TYPE": "'CAL'",
        "TIME_TYPE": "'UT'",
        "TIME_DIGITS": "'SECONDS'",
        "OUT_UNITS": "'AU-D'",
        "VEC_TABLE": "'2'",
        "VEC_LABELS": "'NO'",
        "REF_PLANE": "'ECLIPTIC'",
        "VEC_CORR": "'NONE'",
        "CSV_FORMAT": "'YES'",
    }
    url = HORIZONS_URL + "?" + urllib.parse.urlencode(params)
    request = urllib.request.Request(
        url, headers={"User-Agent": "Gravity-Simulator-3D/solar-system-preset"}
    )
    last_error = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = json.loads(response.read().decode("utf-8"))
            result = payload.get("result", "")
            if "$$SOE" not in result or "$$EOE" not in result:
                raise RuntimeError(result[:1600] or json.dumps(payload)[:1600])
            block = result.split("$$SOE", 1)[1].split("$$EOE", 1)[0].strip()
            rows = list(csv.reader(line for line in block.splitlines() if line.strip()))
            for row in rows:
                if not row:
                    continue
                if len(row) < 8:
                    continue
                # Horizons CSV VEC_TABLE=2 carries a calendar stamp and
                # a Julian date before the six state-vector components. The
                # two leading fields can appear in either order, so identify
                # the calendar field rather than assuming a column position.
                stamp_index = next(
                    (i for i, field in enumerate(row[:2])
                     if "2026-Dec-24 14:24:55" in field),
                    None,
                )
                if stamp_index is None:
                    continue
                stamp = row[stamp_index].strip().strip('"').removeprefix("A.D.").strip()
                if not stamp.startswith("2026-Dec-24 14:24:55"):
                    continue
                numeric = []
                for i, field in enumerate(row):
                    if i == stamp_index:
                        continue
                    try:
                        numeric.append(float(field.strip()))
                    except ValueError:
                        continue
                if len(numeric) < 6:
                    continue
                values = tuple(numeric[-6:])
                if all(math.isfinite(x) for x in values):
                    return target, values
            raise RuntimeError("Horizons returned no parseable Cartesian vector row: " + block[:600])
        except Exception as exc:  # noqa: BLE001 - include API and transient network failures
            last_error = exc
            if attempt < 3:
                time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"Horizons vector request failed for {target['name']} (ID {target['id']}): {last_error}")


def fetch_sat415_satellite_states(relative_states: dict[str, tuple[float, ...]]) -> None:
    """Fetch six Saturnian satellite planet-relative states from NAIF SAT415."""
    import spiceypy as spice

    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        spk = root / "sat415.bsp"
        lsk = root / "naif0012.tls"
        for url, path in ((SAT415_LSK_URL, lsk), (SAT415_SPK_URL, spk)):
            request = urllib.request.Request(
                url, headers={"User-Agent": "Gravity-Simulator-3D SAT415 ephemeris"}
            )
            with urllib.request.urlopen(request, timeout=180) as response:
                data = response.read()
                if response.status != 200:
                    raise RuntimeError(f"Could not download {url}: HTTP {response.status}")
            path.write_bytes(data)
            print(f"Downloaded {url} ({len(data):,} bytes)")

        spice.furnsh(str(lsk))
        spice.furnsh(str(spk))
        try:
            et = spice.utc2et("2026 DEC 24 14:24:55 UTC")
            for name, target in SAT415_TARGETS.items():
                coverage = spice.cell_double(2000)
                spice.spkcov(str(spk), int(target), coverage)
                if not any(
                    spice.wnfetd(coverage, i)[0] <= et <= spice.wnfetd(coverage, i)[1]
                    for i in range(spice.wncard(coverage))
                ):
                    raise RuntimeError(f"SAT415 does not cover {name} at {EPOCH_UTC} UTC")

                state, _ = spice.spkezr(target, et, "ECLIPJ2000", "NONE", "699")
                relative_position_au = [float(v) / AU_KM for v in state[:3]]
                relative_velocity_au_day = [
                    float(v) * 86400.0 / AU_KM for v in state[3:]
                ]
                relative_states[name] = tuple(relative_position_au) + tuple(relative_velocity_au_day)
                print(
                    f"Fetched {name} from NAIF SAT415 at {EPOCH_ISO}; "
                    f"Saturn-relative position (km): {[round(float(v), 6) for v in state[:3]]}"
                )
        finally:
            spice.kclear()


def construct_body_states(
    planet_centre_states: dict[str, tuple[float, ...]],
    moon_relative_states: dict[str, tuple[float, ...]],
) -> dict[str, tuple[float, ...]]:
    """Use direct JPL planet centres and add each moon's host-relative state."""
    expected_planets = {
        item["name"] for item in TARGETS if item["kind"] == "planet"
    }
    if set(planet_centre_states) != expected_planets:
        missing = sorted(expected_planets - set(planet_centre_states))
        extra = sorted(set(planet_centre_states) - expected_planets)
        raise ValueError(
            f"Direct JPL planet-centre set mismatch; missing={missing}, extra={extra}"
        )

    expected_moons = {
        item["name"] for item in TARGETS if item["kind"] == "moon"
    }
    if set(moon_relative_states) != expected_moons:
        missing = sorted(expected_moons - set(moon_relative_states))
        extra = sorted(set(moon_relative_states) - expected_moons)
        raise ValueError(
            f"Planet-relative moon-state set mismatch; missing={missing}, extra={extra}"
        )

    states: dict[str, tuple[float, ...]] = {}
    for planet in TARGETS:
        if planet["kind"] != "planet":
            continue
        name = planet["name"]
        direct = planet_centre_states[name]
        if len(direct) != 6 or not all(math.isfinite(x) for x in direct):
            raise ValueError(f"Invalid direct JPL physical-centre state for {name}")
        # Preserve the physical planet-centre vector exactly as fetched.
        states[name] = tuple(direct)

    for moon in TARGETS:
        if moon["kind"] != "moon":
            continue
        name = moon["name"]
        host = host_for_moon(moon)
        relative = moon_relative_states[name]
        if len(relative) != 6 or not all(math.isfinite(x) for x in relative):
            raise ValueError(f"Invalid planet-relative state for {name}")
        states[name] = tuple(
            states[host][axis] + relative[axis] for axis in range(6)
        )

        for axis in range(6):
            reconstructed_relative = states[name][axis] - states[host][axis]
            if not math.isclose(
                reconstructed_relative, relative[axis], rel_tol=0.0, abs_tol=2e-14
            ):
                raise RuntimeError(
                    f"{name} host-relative state was not preserved on component {axis}"
                )

    expected_names = {item["name"] for item in TARGETS if item["name"] != "Sun"}
    if set(states) != expected_names:
        missing = sorted(expected_names - set(states))
        extra = sorted(set(states) - expected_names)
        raise RuntimeError(
            f"Planetary state construction mismatch; missing={missing}, extra={extra}"
        )
    return states


def build_payload(states: dict[str, tuple[float, ...]]) -> dict:
    expected_names = {item["name"] for item in TARGETS}
    if set(states) != expected_names:
        missing = sorted(expected_names - set(states))
        extra = sorted(set(states) - expected_names)
        raise ValueError(f"64-body state mismatch; missing={missing}, extra={extra}")

    total_mass = math.fsum(item["gm"] for item in TARGETS)
    com_position = [
        math.fsum(
            item["gm"] * states[item["name"]][axis] for item in TARGETS
        ) / total_mass
        for axis in range(3)
    ]
    com_velocity = [
        math.fsum(
            item["gm"] * states[item["name"]][axis + 3] for item in TARGETS
        ) / total_mass
        for axis in range(3)
    ]

    bodies = []
    for item in TARGETS:
        x, y, z, vx, vy, vz = states[item["name"]]
        body = {
            "name": item["name"],
            "kind": item["kind"],
            "massUnits": item["gm"] / GM_SUN_KM3_S2 * 8000000.0,
            "x": (x - com_position[0]) * SIM_UNITS_PER_AU,
            "y": (y - com_position[1]) * SIM_UNITS_PER_AU,
            "z": (z - com_position[2]) * SIM_UNITS_PER_AU,
            "vx": (vx - com_velocity[0]) * VELOCITY_FACTOR,
            "vy": (vy - com_velocity[1]) * VELOCITY_FACTOR,
            "vz": (vz - com_velocity[2]) * VELOCITY_FACTOR,
            "visualRadius": item["radius"] * VISUAL_RADIUS_FACTOR * SIM_UNITS_PER_AU / AU_KM,
            "hue": item["hue"],
            "massEstimated": bool(item.get("massEstimated", False)),
            "massEstimateNote": item.get("massEstimateNote", ""),
        }
        if item["kind"] == "moon":
            body["parent"] = host_for_moon(item)
        bodies.append(body)

    rings = {}
    for name, ring in RINGS.items():
        rings[name] = {
            "inner": ring["innerKm"] * VISUAL_RADIUS_FACTOR * SIM_UNITS_PER_AU / AU_KM,
            "outer": ring["outerKm"] * VISUAL_RADIUS_FACTOR * SIM_UNITS_PER_AU / AU_KM,
            "normal": ring["normal"],
            "color": ring["color"],
        }

    # The single common transform must put the complete 64-body state at rest
    # in its own initial global-COM frame.
    mass_sum = math.fsum(body["massUnits"] for body in bodies)
    residual_com_position = [
        math.fsum(body["massUnits"] * body[key] for body in bodies) / mass_sum
        for key in ("x", "y", "z")
    ]
    residual_com_velocity = [
        math.fsum(body["massUnits"] * body[key] for body in bodies) / mass_sum
        for key in ("vx", "vy", "vz")
    ]
    if max(abs(x) for x in residual_com_position) > 1e-8:
        raise RuntimeError(f"Global COM position correction failed: {residual_com_position}")
    if max(abs(x) for x in residual_com_velocity) > 1e-8:
        raise RuntimeError(f"Global COM velocity correction failed: {residual_com_velocity}")

    return {
        "epochUTC": EPOCH_ISO,
        "epochGeneva": EPOCH_GENEVA,
        "center": "Global centre of mass of the 64-body model",
        "referenceFrame": "J2000 ecliptic",
        "source": (
            "Sun and all eight physical planet-centre states fetched directly "
            "from NASA/JPL Horizons as geometric Solar-System-barycentric vectors "
            "(planet IDs 199, 299, 399, 499, 599, 699, 799 and 899); all 55 moons "
            "constructed from geometric planet-relative Horizons vectors plus "
            "the directly fetched physical host-centre state, with six Saturnian "
            "moon-relative states from NAIF SAT415. No planetary-system "
            "barycentre is used to construct or adjust a physical planet centre. "
            "One common 64-body global-COM translation and boost is applied."
        ),
        "planetCentreReferenceIds": {
            name: target_id for name, target_id in PLANET_CENTRE_IDS.items()
        },
        "positionUnits": "simulator units; 5000 per AU",
        "velocityUnits": "simulator units per G=1 time unit",
        "massUnits": "8,000,000 units per solar GM",
        "visualRadiusFactor": VISUAL_RADIUS_FACTOR,
        "comPositionAU": com_position,
        "comVelocityAUPerDay": com_velocity,
        "residualCOMPosition": residual_com_position,
        "residualCOMVelocity": residual_com_velocity,
        "bodies": bodies,
        "rings": rings,
    }


def main() -> None:
    output = Path(sys.argv[1] if len(sys.argv) > 1 else "presets/solar-system-ephemeris.js")
    planet_centre_states: dict[str, tuple[float, ...]] = {}
    moon_relative_states: dict[str, tuple[float, ...]] = {}
    sun_state: dict[str, tuple[float, ...]] = {}
    failures = []

    planet_targets = [
        item for item in TARGETS if item["kind"] == "planet"
    ]
    moon_targets = [
        item for item in TARGETS
        if item["kind"] == "moon" and item["name"] not in SAT415_TARGETS
    ]

    # Fetch the Sun and each physical planet centre directly from the SSB.
    # Fetch ordinary moons relative to their actual physical host centres.
    sun_target = next(item for item in TARGETS if item["name"] == "Sun")
    requests = [(sun_target, "@0", sun_state)]
    requests.extend(
        (target, "@0", planet_centre_states)
        for target in planet_targets
    )
    requests.extend(
        (
            target,
            f"500@{PLANET_CENTRE_IDS[host_for_moon(target)]}",
            moon_relative_states,
        )
        for target in moon_targets
    )

    with ThreadPoolExecutor(max_workers=1) as pool:
        futures = {
            pool.submit(fetch_vector, target, center): (target, destination)
            for target, center, destination in requests
        }
        for future in as_completed(futures):
            target, destination = futures[future]
            try:
                item, vector = future.result()
                destination[item["name"]] = vector
                print(f"Fetched {item['name']} ({item['id']})")
            except Exception as exc:  # noqa: BLE001
                failures.append(str(exc))
    if failures:
        raise SystemExit("\n".join(failures))

    expected_planets = {item["name"] for item in planet_targets}
    if set(planet_centre_states) != expected_planets:
        missing = sorted(expected_planets - set(planet_centre_states))
        raise SystemExit(f"Missing direct JPL physical planet centres: {missing}")

    fetch_sat415_satellite_states(moon_relative_states)
    expected_moons = {item["name"] for item in TARGETS if item["kind"] == "moon"}
    if set(moon_relative_states) != expected_moons:
        missing = sorted(expected_moons - set(moon_relative_states))
        raise SystemExit(f"Missing planet-relative moon states: {missing}")

    if set(sun_state) != {"Sun"}:
        raise SystemExit("Did not receive the Sun's direct SSB state.")

    states = construct_body_states(planet_centre_states, moon_relative_states)
    states["Sun"] = sun_state["Sun"]
    payload = build_payload(states)
    encoded = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    generated_js = (
        "/* Generated from NASA/JPL Horizons. Do not edit by hand. */\n"
        "window.SOLAR_SYSTEM_EPHEMERIS = " + encoded + ";\n"
    )
    output.write_text(generated_js, encoding="utf-8")

    print(f"Wrote {len(payload['bodies'])} bodies to {output}")
    print("Physical planet centres: direct JPL Horizons targets 199, 299, 399, 499, 599, 699, 799 and 899.")
    print("Moon states: direct physical-host-relative vectors; no system-barycentre reconstruction.")
    print("Epoch:", payload["epochGeneva"], "(Geneva) /", payload["epochUTC"], "(UTC)")
    print("Global COM position (AU):", payload["comPositionAU"])
    print("Global COM velocity (AU/day):", payload["comVelocityAUPerDay"])
    print("Residual COM position (simulator units):", payload["residualCOMPosition"])
    print("Residual COM velocity (simulator units):", payload["residualCOMVelocity"])


if __name__ == "__main__":
    main()
