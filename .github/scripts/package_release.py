import json
import os
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[2]
INSTALL_FILES = ("manifest.json", "main.js", "styles.css")
STRING_FIELDS = ("id", "name", "version", "minAppVersion", "description", "author")
VERSION_PATTERN = r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}"
PLUGIN_ID_PATTERN = r"[a-z0-9]+(?:-[a-z0-9]+)*"


def validate_manifest(manifest_bytes):
    manifest = json.loads(manifest_bytes)
    if not isinstance(manifest, dict):
        raise ValueError("manifest.json must contain a JSON object")

    for field in STRING_FIELDS:
        value = manifest.get(field)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"Missing or invalid manifest field: {field}")

    if not isinstance(manifest.get("isDesktopOnly"), bool):
        raise ValueError("isDesktopOnly must be true or false")
    if not re.fullmatch(PLUGIN_ID_PATTERN, manifest["id"]):
        raise ValueError("Plugin ID must be a lowercase, dash-separated directory name")
    for field in ("version", "minAppVersion"):
        if not re.fullmatch(VERSION_PATTERN, manifest[field]):
            raise ValueError(f"{field} must use major.minor.patch")

    tag = os.environ.get("GITHUB_REF", "").removeprefix("refs/tags/")
    if os.environ.get("GITHUB_REF_TYPE") == "tag" and tag != f"v{manifest['version']}":
        raise ValueError("Git tag must match the manifest version")
    return manifest


def main():
    payloads = {name: (ROOT / name).read_bytes() for name in INSTALL_FILES}
    for name, data in payloads.items():
        if not data.strip():
            raise ValueError(f"Empty install file: {name}")

    manifest = validate_manifest(payloads["manifest.json"])
    output = ROOT / "dist" / f"Toast-Obsidian-Learning-Tracker-v{manifest['version']}.zip"
    output.parent.mkdir(exist_ok=True)
    entries = {f"{manifest['id']}/{name}": data for name, data in payloads.items()}

    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        for path, data in entries.items():
            archive.writestr(path, data)
        archive.write(ROOT / "LICENSE", f"{manifest['id']}/LICENSE")

    with ZipFile(output) as archive:
        license_path = f"{manifest['id']}/LICENSE"
        if archive.namelist() != [*entries, license_path] or archive.testzip() is not None:
            raise ValueError("Install ZIP file list or CRC check failed")
        for path, data in entries.items():
            if archive.read(path) != data:
                raise ValueError(f"Install ZIP differs from the repository file: {path}")

    print(f"Validated manifest and install ZIP: {output.name} ({manifest['id']})")


if __name__ == "__main__":
    main()
