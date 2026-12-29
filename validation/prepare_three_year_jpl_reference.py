#!/usr/bin/env python3
"""Append an exact three-year JPL checkpoint to the immutable five-year reference set."""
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
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODULE_PATH = ROOT / "scripts" / "fetch_solar_system_ephemeris.py"
SPEC = importlib.util.spec_from_file_location("solar_system_ephemeris", MODULE_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Could not load production Solar System target metadata.")
EPHEMERIS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(EPHEMERIS)

HORIZONS_URL = EPHEMERIS.HORIZONS_URL
AU_KM = EPHEMERIS.AU_KM
SECONDS_PER_DAY = 86400.0
OUTER_TIMESTEP = 0.01
EXPECTED_OUTER_STEPS = 235669


def fetch_vector(target: dict, epoch_utc: str) -> tuple[float, ...]:
    """Fetch one geometric SSB state in J2000 ecliptic axes at FRACSEC precision."""
    params = {
        "format": "json",
        "COMMAND": "'" + str(target["id"]) + "'",
        "OBJ_DATA": "'NO'",
        "MAKE_EPHEM": "'YES'",
        "EPHEM_TYPE": "'VECTORS'",
        "CENTER": "'@0'",
        "TLIST": "'" + epoch_utc + "'",
        "TLIST_TYPE": "'CAL'",
        "TIME_TYPE": "'UT'",
        "TIME_DIGITS": "'FRACSEC'",
        "OUT_UNITS": "'AU-D'",
        "VEC_TABLE": "'2'",
        "VEC_LABELS": "'NO'",
        "REF_PLANE": "'ECLIPTIC'",
        "VEC_CORR": "'NONE'",
        "EXTRA_PREC": "'YES'",
        "CSV_FORMAT": "'YES'",
    }
    url = HORIZONS_URL + "?" + urllib.parse.urlencode(params)
    expected_stamp = datetime.strptime(epoch_utc, "%Y-%m-%d %H:%M:%S.%f").strftime(
        "%Y-%b-%d %H:%M:%S"
    )
    last_error = None

    for attempt in range(4):
        try:
            request = urllib.request.Request(
                url, headers={"User-Agent": "Gravity-Simulator-3D/three-year-JPL-validation"}
            )
            with urllib.request.urlopen(request, timeout=90) as response:
                payload = json.loads(response.read().decode("utf-8"))
            result = payload.get("result", "")
            if "$$SOE" not in result or "$$EOE" not in result:
                raise RuntimeError(payload.get("error") or result[:1200] or "No Horizons result.")
            block = result.split("$$SOE", 1)[1].split("$$EOE", 1)[0].strip()
            rows = list(csv.reader(line for line in block.splitlines() if line.strip()))
            for row in rows:
                if len(row) < 8:
                    continue
                stamp_index = next(
                    (i for i, field in enumerate(row[:2]) if expected_stamp in field),
                    None,
                )
                if stamp_index is None:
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
                vector = tuple(numeric[-6:])
                if all(math.isfinite(value) for value in vector):
                    return vector
            raise RuntimeError("No matching FRACSEC state-vector row: " + block[:600])
        except Exception as exc:  # noqa: BLE001
            last_error = exc
            if attempt < 3:
                time.sleep(5 * (attempt + 1))
    raise RuntimeError(
        "Horizons vector request failed for " + str(target.get("name")) +
        " (ID " + str(target.get("id")) + "): " + str(last_error)
    )


def fetch_sat415_relative_states(epoch_utc: str) -> dict[str, tuple[float, ...]]:
    """Fetch the six Saturnian inner-moon states from NAIF SAT415 relative to Saturn."""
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
                url, headers={"User-Agent": "Gravity-Simulator-3D three-year SAT415 validation"}
            )
            with urllib.request.urlopen(request, timeout=180) as response:
                data = response.read()
                if response.status != 200:
                    raise RuntimeError("Could not download " + url)
            destination.write_bytes(data)

        spice.furnsh(str(lsk))
        spice.furnsh(str(spk))
        try:
            et_string = datetime.strptime(
                epoch_utc, "%Y-%m-%d %H:%M:%S.%f"
            ).strftime("%Y %b %d %H:%M:%S.%f UTC").upper()
            et = spice.utc2et(et_string)
            for name, target in EPHEMERIS.SAT415_TARGETS.items():
                coverage = spice.cell_double(2000)
                spice.spkcov(str(spk), int(target), coverage)
                covered = any(
                    spice.wnfetd(coverage, index)[0] <= et <= spice.wnfetd(coverage, index)[1]
                    for index in range(spice.wncard(coverage))
                )
                if not covered:
                    raise RuntimeError("SAT415 does not cover " + name + " at " + epoch_utc)
                state, _ = spice.spkezr(target, et, "ECLIPJ2000", "NONE", "699")
                position = [float(value) / AU_KM for value in state[:3]]
                velocity = [float(value) * SECONDS_PER_DAY / AU_KM for value in state[3:]]
                relative[name] = tuple(position + velocity)
        finally:
            spice.kclear()
    return relative


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(
            "Usage: python validation/prepare_three_year_jpl_reference.py <reference-dir> <outer-steps>"
        )
    reference_dir = Path(sys.argv[1])
    outer_steps = int(sys.argv[2])
    if outer_steps != EXPECTED_OUTER_STEPS:
        raise SystemExit("This three-year reference is defined for exactly " +
                         str(EXPECTED_OUTER_STEPS) + " outer steps.")

    epoch = datetime.fromisoformat(EPHEMERIS.EPOCH_ISO.replace("Z", "+00:00"))
    target_endpoint = epoch.replace(year=epoch.year + 3)
    requested_simulated_days = (target_endpoint - epoch).total_seconds() / SECONDS_PER_DAY
    seconds_per_time_unit = EPHEMERIS.SECONDS_PER_SIM_UNIT
    expected_outer_steps = round(
        (target_endpoint - epoch).total_seconds() /
        (OUTER_TIMESTEP * seconds_per_time_unit)
    )
    if outer_steps != expected_outer_steps:
        raise SystemExit("The three-year endpoint must be the nearest supported outer step to the calendar anniversary.")
    endpoint = epoch + timedelta(seconds=outer_steps * OUTER_TIMESTEP * seconds_per_time_unit)
    # Horizons FRACSEC tables report milliseconds, so request the nearest millisecond.
    endpoint_milliseconds = round(endpoint.microsecond / 1000)
    endpoint = endpoint.replace(microsecond=0) + timedelta(milliseconds=endpoint_milliseconds)
    endpoint_query = endpoint.strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]

    checkpoints_path = reference_dir / "checkpoints.txt"
    body_path = reference_dir / "reference_vectors.json"
    system_path = reference_dir / "direct_system_barycentre_reference_vectors.json"
    checkpoints = [int(value) for value in checkpoints_path.read_text().split()]
    if outer_steps in checkpoints:
        raise SystemExit("Three-year endpoint is already present in the reference checkpoints.")
    eligible = [step for step in checkpoints if step < outer_steps]
    if not eligible or eligible[-1] != 232236:
        raise SystemExit("Unexpected five-year reference cadence before the three-year endpoint.")

    body_references = json.loads(body_path.read_text(encoding="utf-8"))
    system_references = json.loads(system_path.read_text(encoding="utf-8"))
    expected_body_names = {item["name"] for item in EPHEMERIS.TARGETS}
    if set(body_references) != expected_body_names:
        raise SystemExit("The stored JPL body-reference set does not match the production 64 bodies.")
    if any(len(values) != len(checkpoints) for values in body_references.values()):
        raise SystemExit("The existing per-body JPL reference arrays do not match checkpoints.")
    if set(system_references) != set(EPHEMERIS.SYSTEM_BARYCENTRE_IDS):
        raise SystemExit("The stored direct planetary-system barycentre reference set is incomplete.")
    if any(len(values) != len(checkpoints) for values in system_references.values()):
        raise SystemExit("The existing system-barycentre reference arrays do not match checkpoints.")

    print("Fetching 64-body JPL/NAIF absolute states at " + endpoint_query + " UTC.")
    body_vectors = {}
    for target in EPHEMERIS.TARGETS:
        if target["name"] in EPHEMERIS.SAT415_TARGETS:
            continue
        body_vectors[target["name"]] = fetch_vector(target, endpoint_query)
        print("  JPL Horizons body: " + target["name"])

    system_vectors = {}
    for host, target_id in EPHEMERIS.SYSTEM_BARYCENTRE_IDS.items():
        system_vectors[host] = fetch_vector(
            {"name": host + " system barycentre", "id": target_id}, endpoint_query
        )
        print("  JPL Horizons system barycentre: " + host)

    relative_satellites = fetch_sat415_relative_states(endpoint_query)
    if set(relative_satellites) != set(EPHEMERIS.SAT415_TARGETS):
        raise SystemExit("SAT415 did not return all six Saturnian satellite states.")
    saturn_state = body_vectors["Saturn"]
    for name, relative in relative_satellites.items():
        body_vectors[name] = tuple(saturn_state[index] + relative[index] for index in range(6))
        print("  NAIF SAT415 + Horizons Saturn: " + name)

    if set(body_vectors) != expected_body_names:
        missing = sorted(expected_body_names - set(body_vectors))
        raise SystemExit("Missing three-year JPL body vectors: " + ", ".join(missing))

    # Keep only the initial point and checkpoints through the last monthly checkpoint before the three-year endpoint, then append
    # the exact three-year endpoint. This avoids reading any reference after the run ends.
    retained_count = len(eligible)
    for name in body_references:
        body_references[name] = body_references[name][:retained_count] + [
            list(body_vectors[name])
        ]
    for host in system_references:
        system_references[host] = system_references[host][:retained_count] + [
            list(system_vectors[host])
        ]
    final_checkpoints = eligible + [outer_steps]
    if len(final_checkpoints) != 38:
        raise SystemExit("Expected 37 retained monthly checkpoints plus the exact three-year endpoint.")

    (reference_dir / "checkpoints.txt").write_text(
        "\n".join(str(step) for step in final_checkpoints) + "\n", encoding="utf-8"
    )
    body_path.write_text(json.dumps(body_references, separators=(",", ":")) + "\n",
                         encoding="utf-8")
    system_path.write_text(json.dumps(system_references, separators=(",", ":")) + "\n",
                            encoding="utf-8")
    metadata = {
        "validationYears": 3,
        "validationSpan": "three calendar years, rounded to the nearest supported outer step",
        "epochUTC": EPHEMERIS.EPOCH_ISO,
        "requestedEndpointUTC": target_endpoint.isoformat(timespec="microseconds").replace("+00:00", "Z"),
        "requestedSimulatedDays": requested_simulated_days,
        "outerSteps": outer_steps,
        "outerTimeStepSimulatorUnits": OUTER_TIMESTEP,
        "simulatedDays": outer_steps * OUTER_TIMESTEP * seconds_per_time_unit / SECONDS_PER_DAY,
        "simulatedEndpointUTC": (
            epoch + timedelta(seconds=outer_steps * OUTER_TIMESTEP * seconds_per_time_unit)
        ).isoformat(timespec="microseconds").replace("+00:00", "Z"),
        "jplReferenceEpochUTC": endpoint_query + "Z",
        "referenceFrame": "J2000 ecliptic, Solar System barycentric @0",
        "bodyReferences": "NASA/JPL Horizons geometric barycentric vectors; six Saturnian moons use NAIF SAT415 relative to Saturn plus the Horizons Saturn barycentric state.",
        "systemBarycentreReferences": "Direct NASA/JPL Horizons planetary-system barycentre targets 1-8.",
        "checkpointSteps": final_checkpoints,
        "bodyCount": len(body_vectors),
        "planetarySystemBarycentreCount": len(system_vectors),
    }
    (reference_dir / "three-year-reference-metadata.json").write_text(
        json.dumps(metadata, indent=2) + "\n", encoding="utf-8"
    )
    print("Prepared " + str(len(final_checkpoints)) + " checkpoints for 64 bodies.")
    print("Integrated three-year endpoint: " + metadata["simulatedEndpointUTC"])
    print("JPL endpoint vectors: " + metadata["jplReferenceEpochUTC"])


if __name__ == "__main__":
    main()
