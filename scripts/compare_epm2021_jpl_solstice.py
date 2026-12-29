#!/usr/bin/env python3
"""Compare EPM2021 and JPL at one identical 2026 solstice epoch.

The script keeps physical planet centres distinct from planetary-system
barycentres. It also recomputes the centre of mass of the simulator's currently
represented planet+moon subsystems from direct JPL physical-centre and
host-relative moon states, then compares that subsystem COM with both
independent system-barycentre solutions.
"""
from __future__ import annotations

import csv
import hashlib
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

EPOCH_UTC = "2026-12-21 20:50:15.390"
EPOCH_ISO = "2026-12-21T20:50:15.390Z"
EPOCH_SPICE = "2026 DEC 21 20:50:15.390 UTC"
STAMP_PREFIX = "2026-Dec-21 20:50:15"
EPM_BASE = "https://ftp.iaaras.ru/pub/epm/EPM2021/SPICE/"
EPM_BSP = EPM_BASE + "epm2021.bsp"
EPM_TPC = EPM_BASE + "epm2021.tpc"
LSK_URL = EPHEMERIS.SAT415_LSK_URL
EXPECTED_EPM_BSP_BYTES = 154_278_912
OUTPUT_DEFAULT = ROOT / "validation-results" / "epm2021-jpl-solstice" / "comparison.json"
AU_KM = EPHEMERIS.AU_KM
SECONDS_PER_DAY = 86400.0


def download(url: str, destination: Path, minimum_bytes: int = 1) -> None:
    request = urllib.request.Request(
        url, headers={"User-Agent": "Gravity-Simulator-3D EPM2021/JPL solstice comparison"}
    )
    with urllib.request.urlopen(request, timeout=300) as response:
        if response.status != 200:
            raise RuntimeError(f"Download failed: HTTP {response.status} for {url}")
        data = response.read()
    if len(data) < minimum_bytes:
        raise RuntimeError(f"Unexpectedly small download ({len(data)} bytes): {url}")
    destination.write_bytes(data)


def fetch_horizons_vector(target: dict, center: str = "@0") -> tuple[float, ...]:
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
    url = EPHEMERIS.HORIZONS_URL + "?" + urllib.parse.urlencode(params)
    request = urllib.request.Request(
        url, headers={"User-Agent": "Gravity-Simulator-3D EPM2021/JPL solstice comparison"}
    )
    last_error = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                payload = json.loads(response.read().decode("utf-8"))
            result = payload.get("result", "")
            if "$$SOE" not in result or "$$EOE" not in result:
                raise RuntimeError(result[:1200] or json.dumps(payload)[:1200])
            block = result.split("$$SOE", 1)[1].split("$$EOE", 1)[0].strip()
            rows = list(csv.reader(line for line in block.splitlines() if line.strip()))
            for row in rows:
                stamp_index = next(
                    (i for i, field in enumerate(row[:2]) if STAMP_PREFIX in field),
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
                if len(numeric) >= 6:
                    vector = tuple(numeric[-6:])
                    if all(math.isfinite(value) for value in vector):
                        return vector
            raise RuntimeError("No row matched exact solstice timestamp: " + block[:600])
        except Exception as exc:  # noqa: BLE001
            last_error = exc
            if attempt < 3:
                time.sleep(4 * (attempt + 1))
    raise RuntimeError(f"Horizons failed for {target['name']} ({target['id']}): {last_error}")


def fetch_sat415_relative_states() -> dict[str, tuple[float, ...]]:
    import spiceypy as spice

    relative = {}
    with tempfile.TemporaryDirectory() as temporary:
        root = Path(temporary)
        spk = root / "sat415.bsp"
        lsk = root / "naif0012.tls"
        download(EPHEMERIS.SAT415_SPK_URL, spk, 1_000_000)
        download(LSK_URL, lsk, 1_000)
        spice.furnsh(str(lsk))
        spice.furnsh(str(spk))
        try:
            et = float(spice.str2et(EPOCH_SPICE))
            for name, target in EPHEMERIS.SAT415_TARGETS.items():
                state, _ = spice.spkezr(str(target), et, "ECLIPJ2000", "NONE", "699")
                relative[name] = tuple(
                    [float(v) / AU_KM for v in state[:3]]
                    + [float(v) * SECONDS_PER_DAY / AU_KM for v in state[3:]]
                )
        finally:
            spice.kclear()
    return relative


def spice_km_km_s_to_au_au_day(state) -> tuple[float, ...]:
    """Convert SPICE's default km and km/s state to AU and AU/day."""
    return tuple(
        [float(value) / AU_KM for value in state[:3]]
        + [float(value) * SECONDS_PER_DAY / AU_KM for value in state[3:]]
    )


def add_vectors(a: tuple[float, ...], b: tuple[float, ...]) -> tuple[float, ...]:
    return tuple(x + y for x, y in zip(a, b))


def weighted_state(members: list[tuple[float, tuple[float, ...]]]) -> tuple[float, ...]:
    total = math.fsum(mass for mass, _ in members)
    return tuple(
        math.fsum(mass * vector[i] for mass, vector in members) / total
        for i in range(6)
    )


def diff_state(a: tuple[float, ...], b: tuple[float, ...]) -> tuple[float, ...]:
    return tuple(x - y for x, y in zip(a, b))


def position_km(vector: tuple[float, ...]) -> list[float]:
    return [x * AU_KM for x in vector[:3]]


def velocity_km_s(vector: tuple[float, ...]) -> list[float]:
    return [x * AU_KM / SECONDS_PER_DAY for x in vector[3:]]


def position_norm_km(vector: tuple[float, ...]) -> float:
    return math.sqrt(math.fsum(x * x for x in vector[:3])) * AU_KM


def velocity_norm_km_s(vector: tuple[float, ...]) -> float:
    return math.sqrt(math.fsum(x * x for x in vector[3:])) * AU_KM / SECONDS_PER_DAY


def main() -> None:
    try:
        import spiceypy as spice
    except ImportError as exc:
        raise SystemExit("Install spiceypy before running this comparison.") from exc

    output = Path(sys.argv[1]) if len(sys.argv) > 1 else OUTPUT_DEFAULT
    output.parent.mkdir(parents=True, exist_ok=True)

    planets = [x for x in EPHEMERIS.TARGETS if x["kind"] == "planet"]
    moons = [x for x in EPHEMERIS.TARGETS if x["kind"] == "moon"]

    # Download and pin the official EPM2021 kernel used for this comparison.
    with tempfile.TemporaryDirectory() as temporary:
        root = Path(temporary)
        bsp, tpc, lsk = root / "epm2021.bsp", root / "epm2021.tpc", root / "naif0012.tls"
        download(EPM_BSP, bsp, 100_000_000)
        if bsp.stat().st_size != EXPECTED_EPM_BSP_BYTES:
            raise RuntimeError(
                f"Unexpected EPM2021 BSP size: {bsp.stat().st_size}; "
                f"expected {EXPECTED_EPM_BSP_BYTES}"
            )
        download(EPM_TPC, tpc, 1_000)
        download(LSK_URL, lsk, 1_000)
        hashes = {
            file.name: {
                "bytes": file.stat().st_size,
                "sha256": hashlib.sha256(file.read_bytes()).hexdigest(),
            }
            for file in (bsp, tpc, lsk)
        }

        spice.furnsh(str(lsk))
        spice.furnsh(str(tpc))
        spice.furnsh(str(bsp))
        try:
            et = float(spice.str2et(EPOCH_SPICE))
            epm_barycentres = {}
            epm_gm = {}
            for host, text_id in EPHEMERIS.SYSTEM_BARYCENTRE_IDS.items():
                body_id = int(text_id)
                state, _ = spice.spkezr(str(body_id), et, "ECLIPJ2000", "NONE", "0")
                epm_barycentres[host] = spice_km_km_s_to_au_au_day(state)
                try:
                    dimension, values = spice.bodvcd(body_id, "GM", 1)
                    epm_gm[host] = float(values[0]) if dimension else None
                except Exception:
                    epm_gm[host] = None

            epm_sun_raw, _ = spice.spkezr("10", et, "ECLIPJ2000", "NONE", "0")
            epm_sun = spice_km_km_s_to_au_au_day(epm_sun_raw)

            epm_earth = {}
            for body_id in (399, 301):
                try:
                    state, _ = spice.spkezr(str(body_id), et, "ECLIPJ2000", "NONE", "0")
                    epm_earth[str(body_id)] = spice_km_km_s_to_au_au_day(state)
                except Exception:
                    epm_earth[str(body_id)] = None
        finally:
            spice.kclear()

    # Fresh, same-epoch JPL geometric SSB and host-relative vectors.
    requests = [("sun", {"name": "Sun", "id": "10"}, "@0")]
    for planet in planets:
        requests.append(("planet", planet, "@0"))
    for host, target_id in EPHEMERIS.SYSTEM_BARYCENTRE_IDS.items():
        requests.append((
            "barycentre", {"name": host + " system barycentre", "id": target_id}, "@0"
        ))
    for moon in moons:
        if moon["name"] in EPHEMERIS.SAT415_TARGETS:
            continue
        host = EPHEMERIS.host_for_moon(moon)
        requests.append((
            "moon",
            moon,
            f"500@{EPHEMERIS.PLANET_CENTRE_IDS[host]}",
        ))

    jpl_sun = None
    planet_centres, jpl_barycentres, moon_relative = {}, {}, {}
    with ThreadPoolExecutor(max_workers=1) as pool:
        futures = {
            pool.submit(fetch_horizons_vector, target, center): (kind, target)
            for kind, target, center in requests
        }
        for future in as_completed(futures):
            kind, target = futures[future]
            vector = future.result()
            if kind == "sun":
                jpl_sun = vector
            elif kind == "planet":
                planet_centres[target["name"]] = vector
            elif kind == "barycentre":
                host = target["name"].removesuffix(" system barycentre")
                jpl_barycentres[host] = vector
            else:
                moon_relative[target["name"]] = vector

    moon_relative.update(fetch_sat415_relative_states())
    if jpl_sun is None or len(planet_centres) != 8 or len(jpl_barycentres) != 8 or len(moon_relative) != 55:
        raise RuntimeError("Incomplete JPL source set at solstice.")
    sun_origin_delta = diff_state(epm_sun, jpl_sun)

    result = {
        "title": "EPM2021 vs JPL at the 2026 December solstice",
        "epochUTC": EPOCH_ISO,
        "epochDefinition": "Exact same UTC epoch supplied to EPM SPICE and JPL Horizons",
        "frame": "J2000 ecliptic / ECLIPJ2000",
        "corrections": "Geometric states (NONE); no light-time or stellar-aberration correction. SPICE km/km-s states converted to AU/AU-day before comparison with Horizons.",
        "epmSource": EPM_BASE,
        "epmKernelHashes": hashes,
        "counts": {"planetarySystemBarycentres": 8, "physicalPlanetCentres": 8, "moonRelativeVectors": 55},
        "coordinateAlignment": {
            "method": "Compare EPM and JPL states after subtracting each ephemeris' own Sun state at the same epoch. This removes a common translational SSB-origin offset without changing relative orbital geometry.",
            "EPM_minus_JPL_Sun_SSB": {
                "positionKm": position_km(sun_origin_delta),
                "positionMagnitudeKm": position_norm_km(sun_origin_delta),
                "velocityKmS": velocity_km_s(sun_origin_delta),
                "velocityMagnitudeKmS": velocity_norm_km_s(sun_origin_delta),
            },
        },
        "systems": {},
        "physicalCentreComparisons": {},
        "earthMoonCrossCheck": {},
    }

    for host in EPHEMERIS.SYSTEM_BARYCENTRE_IDS:
        epm_state = epm_barycentres[host]
        jpl_state = jpl_barycentres[host]
        epm_minus_jpl_ssb = diff_state(epm_state, jpl_state)
        epm_relative_to_own_sun = diff_state(epm_state, epm_sun)
        jpl_relative_to_own_sun = diff_state(jpl_state, jpl_sun)
        epm_minus_jpl_heliocentric = diff_state(
            epm_relative_to_own_sun, jpl_relative_to_own_sun
        )

        planet = next(x for x in planets if x["name"] == host)
        members = [(float(planet["gm"]), planet_centres[host])]
        included_moons = []
        for moon in moons:
            if EPHEMERIS.host_for_moon(moon) != host:
                continue
            absolute_moon = add_vectors(planet_centres[host], moon_relative[moon["name"]])
            members.append((float(moon["gm"]), absolute_moon))
            included_moons.append(moon["name"])
        subsystem_com = weighted_state(members)
        com_minus_jpl = diff_state(subsystem_com, jpl_state)
        subsystem_com_relative_to_jpl_sun = diff_state(subsystem_com, jpl_sun)
        com_minus_epm_heliocentric = diff_state(
            subsystem_com_relative_to_jpl_sun, epm_relative_to_own_sun
        )

        result["systems"][host] = {
            "epmSystemGM_km3s2": epm_gm.get(host),
            "modelledIncludedSystemGM_km3s2": math.fsum(m for m, _ in members),
            "includedMoons": included_moons,
            "EPM_minus_JPL_systemBarycentre_SSBcoordinates": {
                "positionKm": position_km(epm_minus_jpl_ssb),
                "positionMagnitudeKm": position_norm_km(epm_minus_jpl_ssb),
                "velocityKmS": velocity_km_s(epm_minus_jpl_ssb),
                "velocityMagnitudeKmS": velocity_norm_km_s(epm_minus_jpl_ssb),
            },
            "EPM_minus_JPL_systemBarycentre_heliocentric": {
                "positionKm": position_km(epm_minus_jpl_heliocentric),
                "positionMagnitudeKm": position_norm_km(epm_minus_jpl_heliocentric),
                "velocityKmS": velocity_km_s(epm_minus_jpl_heliocentric),
                "velocityMagnitudeKmS": velocity_norm_km_s(epm_minus_jpl_heliocentric),
            },
            "includedSubsystemCOM_minus_JPL_systemBarycentre": {
                "positionKm": position_km(com_minus_jpl),
                "positionMagnitudeKm": position_norm_km(com_minus_jpl),
                "velocityKmS": velocity_km_s(com_minus_jpl),
                "velocityMagnitudeKmS": velocity_norm_km_s(com_minus_jpl),
            },
            "includedSubsystemCOM_minus_EPM_systemBarycentre_heliocentric": {
                "positionKm": position_km(com_minus_epm_heliocentric),
                "positionMagnitudeKm": position_norm_km(com_minus_epm_heliocentric),
                "velocityKmS": velocity_km_s(com_minus_epm_heliocentric),
                "velocityMagnitudeKmS": velocity_norm_km_s(com_minus_epm_heliocentric),
            },
        }

    # Compare physical planet-centre vectors only where EPM supplies a centre.
    # In this EPM kernel, Earth (399) is present; giant-planet targets are
    # system barycentres, not physical-centre states.
    if epm_earth.get("399") is not None:
        earth_delta = diff_state(
            diff_state(epm_earth["399"], epm_sun),
            diff_state(planet_centres["Earth"], jpl_sun),
        )
        result["physicalCentreComparisons"]["Earth"] = {
            "EPM_vs_JPL_physicalEarth_heliocentric": {
                "positionKm": position_km(earth_delta),
                "positionMagnitudeKm": position_norm_km(earth_delta),
                "velocityKmS": velocity_km_s(earth_delta),
                "velocityMagnitudeKmS": velocity_norm_km_s(earth_delta),
            }
        }
    if epm_earth.get("301") is not None:
        jpl_moon_absolute = add_vectors(planet_centres["Earth"], moon_relative["Moon"])
        moon_delta = diff_state(
            diff_state(epm_earth["301"], epm_sun),
            diff_state(jpl_moon_absolute, jpl_sun),
        )
        result["physicalCentreComparisons"]["Moon"] = {
            "EPM_vs_JPL_physicalMoon_heliocentric": {
                "positionKm": position_km(moon_delta),
                "positionMagnitudeKm": position_norm_km(moon_delta),
                "velocityKmS": velocity_km_s(moon_delta),
                "velocityMagnitudeKmS": velocity_norm_km_s(moon_delta),
            }
        }

    output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    summary = output.with_suffix(".md")
    lines = [
        "# EPM2021 versus JPL — 2026 December solstice",
        "",
        f"Epoch: **{EPOCH_ISO}**",
        "",
        f"Common Sun-origin offset removed: **{position_norm_km(sun_origin_delta):.6f} km** (common translation only).",
        "",
        "Both ephemerides are sampled at the identical UTC instant in geometric ECLIPJ2000/J2000-ecliptic axes.",
        "",
        "| System | EPM − JPL barycentre (heliocentric, km) | Modelled subsystem COM − EPM (heliocentric, km) | Modelled subsystem COM − JPL (km) |",
        "|---|---:|---:|---:|",
    ]
    for host, data in result["systems"].items():
        lines.append(
            f"| {host} | {data['EPM_minus_JPL_systemBarycentre_heliocentric']['positionMagnitudeKm']:.6f} "
            f"| {data['includedSubsystemCOM_minus_EPM_systemBarycentre_heliocentric']['positionMagnitudeKm']:.6f} "
            f"| {data['includedSubsystemCOM_minus_JPL_systemBarycentre']['positionMagnitudeKm']:.6f} |"
        )
    lines += ["", "## Physical-centre cross-checks", ""]
    for name, data in result["physicalCentreComparisons"].items():
        key = next(iter(data))
        lines.append(
            f"- {name}: {data[key]['positionMagnitudeKm']:.6f} km ({key})."
        )
    lines += [
        "",
        "Interpretation: an EPM system barycentre is not a physical planet centre. Giant-planet physical centres are not asserted by this kernel comparison. The modelled subsystem COM uses the current inventory and adopted GMs; differences from either full-system barycentre can include omitted bodies and mass-model differences.",
    ]
    summary.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("Wrote", output, flush=True)
    print("Wrote", summary, flush=True)
    for host, data in result["systems"].items():
        print(
            host,
            "EPM-JPL heliocentric", round(data["EPM_minus_JPL_systemBarycentre_heliocentric"]["positionMagnitudeKm"], 6), "km;",
            "subsystem-EPM heliocentric", round(data["includedSubsystemCOM_minus_EPM_systemBarycentre_heliocentric"]["positionMagnitudeKm"], 6), "km;",
            "subsystem-JPL", round(data["includedSubsystemCOM_minus_JPL_systemBarycentre"]["positionMagnitudeKm"], 6), "km",
            flush=True,
        )


if __name__ == "__main__":
    main()
