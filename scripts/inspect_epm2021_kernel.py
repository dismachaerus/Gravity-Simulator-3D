#!/usr/bin/env python3
"""Inspect the official IAA RAS EPM2021 SPICE kernel before production use.

This is an audit utility only. It does not modify the production Solar System
preset or select physical planet centres from system-barycentre vectors. It records
which SPK targets are system barycentres and whether Earth/Moon centre states are
available as separate geometric vectors.
"""
from __future__ import annotations

import hashlib
import json
import sys
import urllib.request
from pathlib import Path

EPM_BASE = "https://ftp.iaaras.ru/pub/epm/EPM2021/SPICE/"
EPM_BSP = EPM_BASE + "epm2021.bsp"
EPM_TPC = EPM_BASE + "epm2021.tpc"
LSK_URL = "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/lsk/naif0012.tls"
EPOCH_UTC = "2026 DEC 24 14:24:55 UTC"
EXPECTED_BSP_BYTES = 154_278_912

PROBE_IDS = (
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    199, 299, 301, 399, 499, 599, 699, 799, 899, 999,
)


def download(url: str, destination: Path, minimum_bytes: int = 1) -> None:
    request = urllib.request.Request(
        url, headers={"User-Agent": "Gravity-Simulator-3D EPM2021 kernel audit"}
    )
    with urllib.request.urlopen(request, timeout=300) as response:
        if response.status != 200:
            raise RuntimeError(f"Download failed: HTTP {response.status} for {url}")
        data = response.read()
    if len(data) < minimum_bytes:
        raise RuntimeError(
            f"Downloaded file is unexpectedly small ({len(data)} bytes): {url}"
        )
    destination.write_bytes(data)
    print(f"Downloaded {destination.name}: {len(data):,} bytes")


def vector_record(spice, target: int, center: int, et: float, frame: str) -> dict:
    try:
        state, light_time = spice.spkezr(
            str(target), et, frame, "NONE", str(center)
        )
        return {
            "available": True,
            "target": target,
            "center": center,
            "frame": frame,
            "state": [float(x) for x in state],
            "lightTimeSeconds": float(light_time),
        }
    except Exception as exc:  # SPK coverage and missing paths are the audit target.
        return {
            "available": False,
            "target": target,
            "center": center,
            "frame": frame,
            "error": str(exc).splitlines()[0],
        }


def inspect(output: Path) -> None:
    try:
        import spiceypy as spice
    except ImportError as exc:
        raise SystemExit("Install spiceypy before running this inspection.") from exc

    output.parent.mkdir(parents=True, exist_ok=True)
    bsp = output.parent / "epm2021.bsp"
    tpc = output.parent / "epm2021.tpc"
    lsk = output.parent / "naif0012.tls"

    download(EPM_BSP, bsp, minimum_bytes=100_000_000)
    if bsp.stat().st_size != EXPECTED_BSP_BYTES:
        raise RuntimeError(
            "Official EPM2021 BSP size changed: expected "
            f"{EXPECTED_BSP_BYTES:,}, received {bsp.stat().st_size:,} bytes."
        )
    download(EPM_TPC, tpc, minimum_bytes=1_000)
    download(LSK_URL, lsk, minimum_bytes=1_000)

    report: dict = {
        "source": "IAA RAS EPM2021 official SPICE distribution",
        "sourceUrl": EPM_BASE,
        "epochUTC": EPOCH_UTC,
        "files": {},
        "spkObjects": [],
        "queries": {},
        "systemGMKm3s2": {},
    }
    for file_path in (bsp, tpc, lsk):
        digest = hashlib.sha256(file_path.read_bytes()).hexdigest()
        report["files"][file_path.name] = {
            "bytes": file_path.stat().st_size,
            "sha256": digest,
        }

    spice.furnsh(str(lsk))
    spice.furnsh(str(tpc))
    spice.furnsh(str(bsp))
    try:
        et = float(spice.str2et(EPOCH_UTC))
        object_cell = spice.cell_int(1000)
        spice.spkobj(str(bsp), object_cell)
        object_ids = sorted(int(value) for value in object_cell)
        if not object_ids:
            raise RuntimeError("The EPM2021 SPK contains no indexed objects.")
        report["epochET"] = et
        report["spkObjects"] = object_ids

        for body_id in object_ids:
            coverage = spice.cell_double(2000)
            spice.spkcov(str(bsp), body_id, coverage)
            intervals = []
            for index in range(spice.wncard(coverage)):
                start, end = spice.wnfetd(coverage, index)
                intervals.append({
                    "startUTC": spice.et2utc(start, "ISOC", 3),
                    "endUTC": spice.et2utc(end, "ISOC", 3),
                })
            try:
                name = spice.bodc2n(body_id)
            except Exception:
                name = None
            try:
                _, descriptor, segment_id, found = spice.spksfs(body_id, et, 80)
                segment = None
                if found:
                    (
                        target, center, frame_id, data_type,
                        first_et, last_et, begin_address, end_address,
                    ) = spice.spkuds(descriptor)
                    segment = {
                        "segmentId": segment_id.strip(),
                        "target": target,
                        "center": center,
                        "frameId": frame_id,
                        "frameName": spice.frmnam(frame_id).strip(),
                        "dataType": data_type,
                    }
            except Exception:
                segment = None
            report["spkObjects"].append({
                "id": body_id,
                "name": name,
                "coverage": intervals,
                "activeSegmentAtEpoch": segment,
                "stateFromSSB_J2000": vector_record(
                    spice, body_id, 0, et, "J2000"
                ),
                "stateFromSSB_ECLIPJ2000": vector_record(
                    spice, body_id, 0, et, "ECLIPJ2000"
                ),
            })

        for body_id in PROBE_IDS:
            try:
                value = spice.bodvcd(body_id, "GM", 1)
                report["systemGMKm3s2"][str(body_id)] = [
                    float(x) for x in value
                ]
            except Exception:
                pass

        for target, center, label in (
            (3, 0, "EarthMoonBarycenter_from_SSB"),
            (301, 399, "Moon_from_Earth"),
            (301, 3, "Moon_from_EMB"),
            (399, 0, "Earth_from_SSB"),
            (7, 0, "Uranus_system_from_SSB"),
            (799, 0, "Uranus_target_799_from_SSB"),
            (899, 0, "Neptune_target_899_from_SSB"),
            (699, 0, "Saturn_target_699_from_SSB"),
            (599, 0, "Jupiter_target_599_from_SSB"),
        ):
            report["queries"][label] = {
                "J2000": vector_record(spice, target, center, et, "J2000"),
                "ECLIPJ2000": vector_record(
                    spice, target, center, et, "ECLIPJ2000"
                ),
            }
    finally:
        spice.kclear()

    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {output}")
    print("SPK object IDs:", report["spkObjects"])
    print("EPM GM constants:", json.dumps(report["systemGMKm3s2"], sort_keys=True))
    for label, records in report["queries"].items():
        result = records["J2000"]
        print(label + ":", "available" if result["available"] else result["error"])


if __name__ == "__main__":
    destination = Path(sys.argv[1] if len(sys.argv) > 1 else
                       "validation-results/epm2021-kernel-inspection.json")
    inspect(destination)
