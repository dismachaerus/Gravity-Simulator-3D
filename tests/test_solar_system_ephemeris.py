#!/usr/bin/env python3
"""Regression tests for the JPL-anchored Solar System initial state."""
from __future__ import annotations

import importlib.util
import math
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "fetch_solar_system_ephemeris.py"
SPEC = importlib.util.spec_from_file_location("solar_system_ephemeris", SCRIPT)
assert SPEC and SPEC.loader
EPHEMERIS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(EPHEMERIS)


def close(actual: float, expected: float, tolerance: float, label: str) -> None:
    if abs(actual - expected) > tolerance:
        raise AssertionError(f"{label}: {actual} != {expected} (tol {tolerance})")


def main() -> None:
    moon_targets = [item for item in EPHEMERIS.TARGETS if item["kind"] == "moon"]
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

    barycentres = {}
    for index, host in enumerate(EPHEMERIS.SYSTEM_BARYCENTRE_IDS):
        barycentres[host] = (
            1.0 + index * 0.3,
            -2.0 + index * 0.2,
            0.1 - index * 0.01,
            0.01 + index * 0.001,
            -0.02 + index * 0.0005,
            0.003 - index * 0.0001,
        )

    states = EPHEMERIS.construct_body_states(barycentres, relative)
    expected_names = {item["name"] for item in EPHEMERIS.TARGETS if item["name"] != "Sun"}
    assert set(states) == expected_names
    for item in moon_targets:
        assert EPHEMERIS.host_for_moon(item) in grouped

    target_by_name = {item["name"]: item for item in EPHEMERIS.TARGETS}
    for host, moons in grouped.items():
        members = [host] + [moon["name"] for moon in moons]
        total_gm = math.fsum(target_by_name[name]["gm"] for name in members)
        for axis in range(6):
            reconstructed = math.fsum(
                target_by_name[name]["gm"] * states[name][axis] for name in members
            ) / total_gm
            close(reconstructed, barycentres[host][axis], 2e-13 if axis < 3 else 2e-14,
                  f"{host} barycentre component {axis}")

        for moon in moons:
            for axis in range(6):
                close(
                    states[moon["name"]][axis] - states[host][axis],
                    relative[moon["name"]][axis],
                    2e-15,
                    f"{moon['name']} relative component {axis}",
                )

    # Include the Sun and verify that the serialized simulator-frame barycentres
    # are exactly the mass-weighted centres of the generated body coordinates.
    states["Sun"] = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
    payload = EPHEMERIS.build_payload(states, barycentres)
    assert len(payload["bodies"]) == 64
    assert set(payload["systemBarycentres"]) == set(EPHEMERIS.SYSTEM_BARYCENTRE_IDS)
    body_by_name = {body["name"]: body for body in payload["bodies"]}
    for moon in moon_targets:
        assert body_by_name[moon["name"]]["parent"] == EPHEMERIS.host_for_moon(moon)

    for host, moons in grouped.items():
        members = [host] + [moon["name"] for moon in moons]
        total_mass = math.fsum(body_by_name[name]["massUnits"] for name in members)
        metadata = payload["systemBarycentres"][host]
        assert metadata["targetId"] == EPHEMERIS.SYSTEM_BARYCENTRE_IDS[host]
        for axis, key in enumerate(("x", "y", "z", "vx", "vy", "vz")):
            actual = math.fsum(
                body_by_name[name]["massUnits"] * body_by_name[name][key]
                for name in members
            ) / total_mass
            expected = (
                metadata["positionAU"][axis] * EPHEMERIS.SIM_UNITS_PER_AU
                if axis < 3
                else metadata["velocityAUPerDay"][axis - 3] * EPHEMERIS.VELOCITY_FACTOR
            )
            close(actual, expected, 2e-8, f"serialized {host} barycentre {key}")

    print(
        "Solar System ephemeris tests passed: 8 direct JPL system barycentres, "
        "55 planet-relative moons, 64 serialized bodies, and exact initial "
        "mass-weighted system centres."
    )


if __name__ == "__main__":
    main()
