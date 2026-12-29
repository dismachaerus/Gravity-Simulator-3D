#!/usr/bin/env python3
"""Regression tests for direct JPL physical-centre Solar System initial states."""
from __future__ import annotations

import math
from pathlib import Path
import importlib.util

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "fetch_solar_system_ephemeris.py"
SPEC = importlib.util.spec_from_file_location("solar_system_ephemeris", SCRIPT)
assert SPEC and SPEC.loader
EPHEMERIS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(EPHEMERIS)


def close(actual: float, expected: float, tolerance: float, label: str) -> None:
    if abs(actual - expected) > tolerance:
        raise AssertionError(f"{label}: {actual} != {expected} (tol {tolerance})")


def main() -> None:
    planet_targets = [item for item in EPHEMERIS.TARGETS if item["kind"] == "planet"]
    moon_targets = [item for item in EPHEMERIS.TARGETS if item["kind"] == "moon"]
    assert len(planet_targets) == 8
    assert len(moon_targets) == 55
    assert len({item["name"] for item in moon_targets}) == 55

    grouped = {host: [] for host in EPHEMERIS.SYSTEM_BARYCENTRE_IDS}
    relative = {}
    for index, item in enumerate(moon_targets, start=1):
        host = EPHEMERIS.host_for_moon(item)
        grouped[host].append(item)
        relative[item["name"]] = (
            1.0e-4 * index,
            -2.0e-5 * (index + 1),
            3.0e-6 * (index + 2),
            1.0e-5 * index,
            -2.0e-6 * (index + 1),
            3.0e-7 * (index + 2),
        )

    assert sum(map(len, grouped.values())) == 55
    assert all(len(grouped[host]) == expected for host, expected in {
        "Mercury": 0, "Venus": 0, "Earth": 1, "Mars": 2,
        "Jupiter": 10, "Saturn": 16, "Uranus": 17, "Neptune": 9,
    }.items())

    # These are deliberately arbitrary direct physical-centre vectors. No
    # barycentre or satellite mass is supplied to the construction function.
    planet_centres = {
        item["name"]: (
            -0.5 + index * 0.31,
            1.2 - index * 0.17,
            0.08 + index * 0.013,
            0.02 - index * 0.001,
            -0.03 + index * 0.0007,
            0.004 - index * 0.0002,
        )
        for index, item in enumerate(planet_targets)
    }

    states = EPHEMERIS.construct_body_states(planet_centres, relative)
    expected_names = {
        item["name"] for item in EPHEMERIS.TARGETS if item["name"] != "Sun"
    }
    assert set(states) == expected_names

    # Physical planet centres must pass through unchanged, component by
    # component. Moon relative states must remain relative to those centres.
    for name, vector in planet_centres.items():
        assert states[name] == vector, f"{name} physical centre was altered"
    for moon in moon_targets:
        host = EPHEMERIS.host_for_moon(moon)
        for axis in range(6):
            close(
                states[moon["name"]][axis] - states[host][axis],
                relative[moon["name"]][axis],
                2e-14,
                f"{moon['name']} host-relative component {axis}",
            )

    states["Sun"] = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
    payload = EPHEMERIS.build_payload(states)
    assert len(payload["bodies"]) == 64
    assert "systemBarycentres" not in payload
    assert payload["planetCentreReferenceIds"] == EPHEMERIS.PLANET_CENTRE_IDS
    body_by_name = {body["name"]: body for body in payload["bodies"]}

    # Undo the one common global-COM transform and verify every physical
    # planet centre still equals its direct input vector.
    for name, vector in planet_centres.items():
        body = body_by_name[name]
        for axis, key in enumerate(("x", "y", "z", "vx", "vy", "vz")):
            com = (
                payload["comPositionAU"][axis]
                if axis < 3
                else payload["comVelocityAUPerDay"][axis - 3]
            )
            scale = (
                EPHEMERIS.SIM_UNITS_PER_AU
                if axis < 3
                else EPHEMERIS.VELOCITY_FACTOR
            )
            close(
                body[key] / scale + com,
                vector[axis],
                3e-12,
                f"global-COM transform of {name}.{key}",
            )

    # The common transform must also preserve every moon's planet-relative state.
    for moon in moon_targets:
        host = moon["parent"] if "parent" in moon else EPHEMERIS.host_for_moon(moon)
        body, planet = body_by_name[moon["name"]], body_by_name[host]
        for axis, (position_key, velocity_key) in enumerate((
            ("x", "vx"), ("y", "vy"), ("z", "vz")
        )):
            close(
                (body[position_key] - planet[position_key]) / EPHEMERIS.SIM_UNITS_PER_AU,
                relative[moon["name"]][axis],
                1e-10,
                f"serialized {moon['name']} relative position {axis}",
            )
            close(
                (body[velocity_key] - planet[velocity_key]) / EPHEMERIS.VELOCITY_FACTOR,
                relative[moon["name"]][axis + 3],
                1e-10,
                f"serialized {moon['name']} relative velocity {axis}",
            )

    for key in ("x", "y", "z", "vx", "vy", "vz"):
        residual = math.fsum(
            body["massUnits"] * body[key] for body in payload["bodies"]
        ) / math.fsum(body["massUnits"] for body in payload["bodies"])
        close(residual, 0.0, 1e-8, f"global COM residual {key}")

    print(
        "Solar System ephemeris tests passed: 8 direct physical planet centres, "
        "55 preserved host-relative moons, 64 bodies, and one global-COM transform."
    )


if __name__ == "__main__":
    main()
