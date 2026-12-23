"""Check Buildx's local multi-platform output without starting the images."""

import hashlib
import json
import re
import sys
from pathlib import Path

from tools.ops.release_registry import decode

ROOT = Path(__file__).resolve().parents[2]
MACHINES = {"linux_amd64": 62, "linux_arm64": 183}
# Keep this inventory compatible with the Backend preparation console.
ASSET_TYPES = {".html", ".js", ".css", ".svg", ".png", ".ico", ".woff2"}
REQUIRED = {
    "index.html",
    "favicon.ico",
    "licenses/LICENSE",
    "licenses/NOTICE",
    "licenses/THIRD_PARTY_NOTICES.md",
}


def regular(root, name):
    path = root / name
    if path.resolve() != path or not path.is_file():
        raise ValueError(f"Missing or unsafe file: {name}")
    return path


def check_platform(folder, machine, version, revision):
    for name in ("bin/busybox", "usr/sbin/nginx"):
        with regular(folder, name).open("rb") as stream:
            header = stream.read(20)
        # Both targets use little-endian ELF64. e_machine starts at byte 18.
        if header[:6] != b"\x7fELF\x02\x01" or header[18:] != machine.to_bytes(
            2, "little"
        ):
            raise ValueError(f"{folder.name}: wrong {name} architecture")

    site = folder / "usr/share/nginx/html"
    manifest = regular(site, "policy-preparation.json")
    if manifest.stat().st_size > 262144:
        raise ValueError("Oversized Web manifest")
    raw = manifest.read_bytes()
    data = decode(raw)
    if (
        not isinstance(data, dict)
        or set(data) != {"protocol", "version", "sourceCommit", "files"}
        or data["protocol"] != "field-management/2"
        or data["version"] != version
        or data["sourceCommit"] != revision
    ):
        raise ValueError(f"{folder.name}: wrong console identity")
    files = data["files"]
    if not isinstance(files, dict) or not REQUIRED < files.keys() or len(files) > 4096:
        raise ValueError("Incomplete console inventory")
    inventory = set()
    for path in site.rglob("*"):
        if path.is_symlink():
            raise ValueError("Unexpected link in Web files")
        if not path.is_dir():
            inventory.add(path.relative_to(site).as_posix())
    # The stock Nginx error page and the manifest itself are not Vite assets.
    if files.keys() != inventory - {"policy-preparation.json", "50x.html"}:
        raise ValueError("Unexpected or missing console asset")
    total = 0
    for name, expected in files.items():
        if name not in REQUIRED and (
            not re.fullmatch(r"assets/[A-Za-z0-9_./-]{1,233}", name)
            or Path(name).suffix not in ASSET_TYPES
        ):
            raise ValueError("Unsupported console asset")
        path = regular(site, name)
        size = path.stat().st_size
        total += size
        if (
            size > 8 * 1024 * 1024
            or total > 64 * 1024 * 1024
            or hashlib.sha256(path.read_bytes()).hexdigest() != expected
        ):
            raise ValueError(f"{folder.name}: invalid console asset {name}")
    return hashlib.sha256(raw).hexdigest(), len(files)


def verify(root, revision):
    root = root.resolve()
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise ValueError("Expected a full Git commit")
    if {p.name for p in root.iterdir()} != MACHINES.keys():
        raise ValueError("Expected only linux/amd64 and linux/arm64")
    version = json.loads((ROOT / "package.json").read_text("utf-8"))["version"]
    results = {
        check_platform(root / name, machine, version, revision)
        for name, machine in MACHINES.items()
    }
    if len(results) != 1:
        raise ValueError("Web manifests differ across architectures")
    digest, count = results.pop()
    print(
        f"Verified AMD64 and ARM64 for {version} at {revision}: {count} files, manifest sha256:{digest}"
    )


if __name__ == "__main__":
    verify(Path(sys.argv[1]), sys.argv[2])
