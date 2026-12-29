#!/usr/bin/env python3
"""Compare JPL physical planet centres, host-relative moons and system barycentres
at the exact 2026 December solstice. This is diagnostic only: it never changes
the production preset or integrates the equations of motion.
"""
from __future__ import annotations

import csv
import importlib.util
import json
import math
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "scripts" / "fetch_solar_system_ephemeris.py"
SPEC = importlib.util.spec_from_file_location("solar_system_ephemeris", SOURCE)
assert SPEC and SPEC.loader
EPHEMERIS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(EPHEMERIS)

EPOCH_UTC = "2026-12-21 20:50:15.39"
EPOCH_ISO = "2026-12-21T20:50:15.390Z"
EPOCH_SPICE = "2026 DEC 21 20:50:15.390 UTC"
STAMP_PREFIX = "2026-Dec-21 20:50:15"
HORIZONS_URL = EPHEMERIS.HORIZONS_URL
AU_KM = EPHEMERIS.AU_KM
SECONDS_PER_DAY = 86400.0
OUTPUT_DEFAULT = ROOT / "validation-results" / "jpl-solstice" / "jpl-solstice.json"


def fetch_horizons_vector(target: dict, center: str) -> tuple[float, ...]:
    """Fetch one geometric J2000-ecliptic vector at the exact solstice epoch."""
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
        "TIME_DIGITS": "'FRACSEC'",
        "OUT_UNITS": "'AU-D'",
        "VEC_TABLE": "'2'",
        "VEC_LABELS": "'NO'",
        "REF_PLANE": "'ECLIPTIC'",
        "VEC_CORR": "'NONE'",
        "CSV_FORMAT": "'YES'",
    }
    url = HORIZONS_URL + "?" + urllib.parse.urlencode(params)
    request = urllib.request.Request(
        url, headers={"User-Agent": "Gravity-Simulator-3D JPL solstice audit"}
    )
    last_error = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                payload = json.loads(response.read().decode("utf-8"))
            result = payload.get("result", "")
            if "$$SOE" not in result or "$$EOE" not in result:
                raise RuntimeError(result[:1600] or json.dumps(payload)[:1600])
            block = result.split("$$SOE", 1)[1].split("$$EOE", 1)[0].strip()
            rows = list(csv.reader(line for line in block.splitlines() if line.strip()))
            for row in rows:
                if not row:
                    continue
                stamp_index = next(
                    (i for i, field in enumerate(row[:2])
                     if STAMP_PREFIX in field),
                    None,
                )
                if stamp_index is None:
                    continue
                numeric = []
                for index, field in enumerate(row):
                    if index == stamp_index:
                        continue
                    try:
                        numeric.append(float(field.strip()))
                    except ValueError:
                        continue
                if len(numeric) < 6:
                    continue
                vector = tuple(numeric[-6:])
                if all(math.isfinite(value) for value in vector):
                    return vector
            raise RuntimeError(
                "No vector row for requested solstice instant in Horizons response: "
                + block[:600]
            )
        except Exception as exc:  # noqa: BLE001 - record API/transient failures
            last_error = exc
            if attempt < 3:
                time.sleep(4 * (attempt + 1))
    raise RuntimeError(
        f"Horizons request failed for {target['name']} ({target['id']}) "
        f"relative to {center}: {last_error}"
    )


def fetch_sat415_relative_states() -> dict[str, tuple[float, ...]]:
    """Fetch the six Saturnian relative states from the same NAIF SAT415 kernel."""
    import spiceypy as spice

    relative = {}
    with tempfile.TemporaryDirectory() as temporary:
        root = Path(temporary)
        spk = root / "sat415.bsp"
        lsk = root / "naif0012.tls"
        for url, destination in (
            (EPHEMERIS.SAT415_LSK_URL, lsk),
            (EPHEMERIS.SAT415_SPK_URL, spk),
        ):
            request = urllib.request.Request(
                url, headers={"User-Agent": "Gravity-Simulator-3D solstice SAT415 audit"}
            )
            with urllib.request.urlopen(request, timeout=180) as response:
                data = response.read()
                if response.status != 200:
                    raise RuntimeError(f"Could not download {url}: HTTP {response.status}")
            destination.write_bytes(data)

        spice.furnsh(str(lsk))
        spice.furnsh(str(spk))
        try:
            et = float(spice.str2et(EPOCH_SPICE))
            for name, target in EPHEMERIS.SAT415_TARGETS.items():
                coverage = spice.cell_double(2000)
                spice.spkcov(str(spk), int(target), coverage)
                covered = any(
                    spice.wnfetd(coverage, index)[0] <= et <=
                    spice.wnfetd(coverage, index)[1]
                    for index in range(spice.wncard(coverage))
                )
                if not covered:
                    raise RuntimeError(
                        f"SAT415 does not cover {name} at {EPOCH_ISO}"
                    )
                state, _ = spice.spkezr(
                    str(target), et, "ECLIPJ2000", "NONE", "699"
                )
                relative[name] = tuple(
                    [float(value) / AU_KM for value in state[:3]] +
                    [float(value) * SECONDS_PER_DAY / AU_KM
                     for value in state[3:]]
                )
        finally:
            spice.kclear()
    return relative


def add_vectors(left: tuple[float, ...], right: tuple[float, ...]) -> tuple[float, ...]:
    return tuple(a + b for a, b in zip(left, right))


def weighted_state(
    members: list[tuple[float, tuple[float, ...]]]
) -> tuple[float, ...]:
    total_mass = math.fsum(mass for mass, _ in members)
    if total_mass <= 0:
        raise ValueError("A planetary subsystem has non-positive total GM.")
    return tuple(
        math.fsum(mass * state[axis] for mass, state in members) / total_mass
        for axis in range(6)
    )


def vector_norm_km(vector: tuple[float, ...]) -> float:
    return math.sqrt(math.fsum(value * value for value in vector[:3])) * AU_KM


def vector_norm_km_s(vector: tuple[float, ...]) -> float:
    return (
        math.sqrt(math.fsum(value * value for value in vector[3:]))
        * AU_KM / SECONDS_PER_DAY
    )


def vector_components_km(vector: tuple[float, ...]) -> list[float]:
    return [value * AU_KM for value in vector[:3]]


def vector_components_km_s(vector: tuple[float, ...]) -> list[float]:
    return [value * AU_KM / SECONDS_PER_DAY for value in vector[3:]]


def main() -> None:
    output = Path(sys.argv[1]) if len(sys.argv) > 1 else OUTPUT_DEFAULT
    output.parent.mkdir(parents=True, exist_ok=True)

    planets = [item for item in EPHEMERIS.TARGETS if item["kind"] == "planet"]
    moons = [item for item in EPHEMERIS.TARGETS if item["kind"] == "moon"]
    if len(planets) != 8 or len(moons) != 55:
        raise RuntimeError("The audit expects the production 8-planet/55-moon inventory.")

    planet_centres: dict[str, tuple[float, ...]] = {}
    system_barycentres: dict[str, tuple[float, ...]] = {}
    moon_relative: dict[str, tuple[float, ...]] = {}
    requests = []

    for planet in planets:
        requests.append(("planet", planet, "@0"))
    for host, target_id in EPHEMERIS.SYSTEM_BARYCENTRE_IDS.items():
        requests.append((
            "barycentre",
            {"name": host + " system barycentre", "id": target_id},
            "@0",
        ))
    for moon in moons:
        if moon["name"] in EPHEMERIS.SAT415_TARGETS:
            continue
        host = EPHEMERIS.host_for_moon(moon)
        center = f"500@{EPHEMERIS.PLANET_CENTRE_IDS[host]}"
        requests.append(("moon", moon, center))

    # Keep one API request in flight at a time to avoid overloading Horizons.
    with ThreadPoolExecutor(max_workers=1) as pool:
        futures = {
            pool.submit(fetch_horizons_vector, target, center): (kind, target)
            for kind, target, center in requests
        }
        for future in as_completed(futures):
            kind, target = futures[future]
            vector = future.result()
            if kind == "planet":
                planet_centres[target["name"]] = vector
                print("Fetched JPL physical centre:", target["name"], flush=True)
            elif kind == "barycentre":
                host = target["name"].removesuffix(" system barycentre")
                system_barycentres[host] = vector
                print("Fetched JPL system barycentre:", host, flush=True)
            else:
                moon_relative[target["name"]] = vector
                print("Fetched JPL moon-relative vector:", target["name"], flush=True)

    moon_relative.update(fetch_sat415_relative_states())
    if set(moon_relative) != {item["name"] for item in moons}:
        raise RuntimeError("The complete set of 55 moon-relative vectors was not retrieved.")
    if set(planet_centres) != {item["name"] for item in planets}:
        raise RuntimeError("The complete set of eight physical planet centres was not retrieved.")
    if set(system_barycentres) != set(EPHEMERIS.SYSTEM_BARYCENTRE_IDS):
        raise RuntimeError("The complete set of eight system barycentres was not retrieved.")

    report = {
        "title": "JPL Horizons planetary-centre / moon / system-barycentre comparison",
        "epochUTC": EPOCH_ISO,
        "epochDefinition": "2026 December solstice",
        "source": "NASA/JPL Horizons geometric vectors; Saturn inner moons Janus, Epimetheus, Atlas, Prometheus, Pandora and Pan from NAIF SAT415",
        "frame": "J2000 ecliptic",
        "units": {"position": "AU", "velocity": "AU/day", "gm": "km^3/s^2"},
        "counts": {
            "physicalPlanetCentres": len(planet_centres),
            "moonRelativeVectors": len(moon_relative),
            "systemBarycentres": len(system_barycentres),
        },
        "systems": {},
        "raw": {
            "planetCentresSSB_AU_AUday": planet_centres,
            "moonRelativeToPhysicalHost_AU_AUday": moon_relative,
            "systemBarycentresSSB_AU_AUday": system_barycentres,
        },
    }

    for host, barycentre in system_barycentres.items():
        planet = next(item for item in planets if item["name"] == host)
        members = [(float(planet["gm"]), planet_centres[host])]
        moon_names = []
        for moon in moons:
            if EPHEMERIS.host_for_moon(moon) != host:
                continue
            absolute_moon = add_vectors(
                planet_centres[host], moon_relative[moon["name"]]
            )
            members.append((float(moon["gm"]), absolute_moon))
            moon_names.append(moon["name"])

        subsystem_com = weighted_state(members)
        relative_com = tuple(
            subsystem_com[index] - planet_centres[host][index]
            for index in range(6)
        )
        barycentre_from_planet = tuple(
            barycentre[index] - planet_centres[host][index]
            for index in range(6)
        )
        subsystem_minus_barycentre = tuple(
            subsystem_com[index] - barycentre[index]
            for index in range(6)
        )

        report["systems"][host] = {
            "includedMoons": moon_names,
            "includedBodyCount": len(members),
            "includedSubsystemGM": math.fsum(mass for mass, _ in members),
            "modelledSubsystemCOM_relativeToPhysicalPlanetCentre": {
                "positionKm": vector_components_km(relative_com),
                "positionMagnitudeKm": vector_norm_km(relative_com),
                "velocityKmS": vector_components_km_s(relative_com),
                "velocityMagnitudeKmS": vector_norm_km_s(relative_com),
            },
            "JPLSystemBarycentre_relativeToPhysicalPlanetCentre": {
                "positionKm": vector_components_km(barycentre_from_planet),
                "positionMagnitudeKm": vector_norm_km(barycentre_from_planet),
                "velocityKmS": vector_components_km_s(barycentre_from_planet),
                "velocityMagnitudeKmS": vector_norm_km_s(barycentre_from_planet),
            },
            "modelledSubsystemCOM_minus_JPLSystemBarycentre": {
                "positionKm": vector_components_km(subsystem_minus_barycentre),
                "positionMagnitudeKm": vector_norm_km(subsystem_minus_barycentre),
                "velocityKmS": vector_components_km_s(subsystem_minus_barycentre),
                "velocityMagnitudeKmS": vector_norm_km_s(subsystem_minus_barycentre),
            },
        }

    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    summary_path = output.with_suffix(".md")
    lines = [
        "# JPL solstice system-barycentre audit",
        "",
        f"Epoch: **{EPOCH_ISO}** (2026 December solstice)",
        "",
        "All vectors are geometric J2000-ecliptic states. Moon states are relative to their physical host centres. Six Saturnian states use NAIF SAT415.",
        "",
        "| System | Included moons | Barycentre from physical centre (km) | Modelled COM minus JPL barycentre (km) |",
        "|---|---:|---:|---:|",
    ]
    for host, values in report["systems"].items():
        offset = values["JPLSystemBarycentre_relativeToPhysicalPlanetCentre"]["positionMagnitudeKm"]
        discrepancy = values["modelledSubsystemCOM_minus_JPLSystemBarycentre"]["positionMagnitudeKm"]
        lines.append(
            f"| {host} | {len(values['includedMoons'])} | {offset:.6f} | {discrepancy:.6f} |"
        )
    lines.extend([
        "",
        "This is an epoch-only source-consistency diagnostic. It does not integrate the system and does not modify the production preset.",
    ])
    summary_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("Wrote:", output, flush=True)
    print("Wrote:", summary_path, flush=True)


if __name__ == "__main__":
    main()
