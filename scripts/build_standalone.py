#!/usr/bin/env python3
"""Build a standalone HTML copy by inlining the simulator's local script files."""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
SCRIPT_TAG = re.compile(
    r"""<script\b(?P<attrs>[^>]*)\bsrc=(?P<quote>["'])(?P<src>[^"']+)(?P=quote)(?P<tail>[^>]*)>\s*</script>""",
    re.IGNORECASE,
)



BOOTSTRAP_MANIFEST = re.compile(
    r"window\\.GRAVITY_SIMULATOR_SCRIPT_FILES\\s*=\\s*(\\[[\\s\\S]*?\\]);"
)


def inline_bootstrap_modules() -> str:
    bootstrap_path = ROOT / "bootstrap.js"
    source = bootstrap_path.read_text(encoding="utf-8")
    match = BOOTSTRAP_MANIFEST.search(source)
    if not match:
        raise RuntimeError("bootstrap.js does not expose a readable module manifest")

    module_paths = json.loads(match.group(1))
    if not isinstance(module_paths, list) or not module_paths:
        raise RuntimeError("bootstrap.js module manifest must be a non-empty array")
    if module_paths[-1] != "engine/engine.js":
        raise RuntimeError("engine/engine.js must remain the final bootstrap module")

    blocks = []
    for relative in module_paths:
        if not isinstance(relative, str):
            raise RuntimeError("Every bootstrap module path must be a string")
        script_path = (ROOT / relative).resolve()
        if ROOT not in script_path.parents or not script_path.is_file():
            raise FileNotFoundError(f"Bootstrap module was not found: {relative}")
        content = script_path.read_text(encoding="utf-8")
        safe_name = relative.replace("*/", "* /")
        blocks.append(
            "<script>\\n"
            f"/* BEGIN INLINED: {safe_name} */\\n"
            f"{content}\\n"
            f"/* END INLINED: {safe_name} */\\n"
            "</script>"
        )
    return "\\n".join(blocks)


def inline_local_scripts(html: str) -> str:
    def replace(match: re.Match[str]) -> str:
        src = match.group("src")
        parsed = urlparse(src)
        if parsed.scheme or src.startswith("//"):
            return match.group(0)

        relative = src.split("?", 1)[0].split("#", 1)[0]
        if relative == "bootstrap.js":
            return inline_bootstrap_modules()
        script_path = (ROOT / relative).resolve()
        if ROOT not in script_path.parents or not script_path.is_file():
            raise FileNotFoundError(f"Local script referenced by index.html was not found: {src}")

        source = script_path.read_text(encoding="utf-8")
        safe_name = src.replace("*/", "* /")
        return (
            "<script>\n"
            f"/* BEGIN INLINED: {safe_name} */\n"
            f"{source}\n"
            f"/* END INLINED: {safe_name} */\n"
            "</script>"
        )

    result = SCRIPT_TAG.sub(replace, html)
    remaining = [
        src for src in re.findall(
            r"""<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>\s*</script>""",
            result,
            re.IGNORECASE,
        )
        if not urlparse(src).scheme and not src.startswith("//")
    ]
    if remaining:
        raise RuntimeError("Standalone build still contains local script references: " + ", ".join(remaining))
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output",
        default="dist/Gravity-Simulator-3D-standalone.html",
        help="Output HTML path (default: dist/Gravity-Simulator-3D-standalone.html)",
    )
    args = parser.parse_args()

    source_path = ROOT / "index.html"
    if not source_path.is_file():
        raise FileNotFoundError(f"Simulator entry point not found: {source_path}")

    html = source_path.read_text(encoding="utf-8")
    standalone = inline_local_scripts(html)
    output_path = Path(args.output)
    if not output_path.is_absolute():
        output_path = ROOT / output_path
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(standalone, encoding="utf-8")
    print(f"Built standalone simulator: {output_path}")
    print(f"Output size: {output_path.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
