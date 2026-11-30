"""Verify and extract a checksum-approved Breathward Pages artifact."""
import hashlib
import json
import re
import stat
import sys
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

BASE = "/Breathwork--Buddy/"
PRODUCTION = "https://smithzach648.github.io"
ELDER_PIN = "4fc5321365907b60766e55efef1e46b3e3d2706958b2852869263e14f759ef03"
MP3S = {"listen/breathward-settle-into-support-guided.mp3", "listen/breathward-warmth-returns-guided.mp3"}
ROOT_FILES = {"index.html", "manifest.webmanifest", "sw.js"}
MEDIA_DIRS = {"voice", "breath", "signals", "ambience"}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def permitted(name):
    path = PurePosixPath(name)
    if path.as_posix() != name or any(part in (".", "..") or part.startswith(".") or "\\" in part or ":" in part
                                     or any(ord(char) < 32 for char in part) for part in path.parts):
        return False
    if len(path.parts) == 1:
        return name in ROOT_FILES or bool(re.fullmatch(r"workbox-[a-zA-Z0-9_-]+\.js", name))
    if path.parts[0] == "assets" and len(path.parts) == 2:
        return path.suffix in {".js", ".css", ".wav", ".svg", ".png"}
    if path.parts[0] == "icons" and len(path.parts) == 2:
        return path.suffix in {".png", ".svg", ".ico"}
    if path.parts[0] == "audio" and len(path.parts) == 3 and path.parts[1] in MEDIA_DIRS:
        return path.suffix in {".mp3", ".wav"}
    if path.parts[0] == "elder-preview" and len(path.parts) == 3 and path.parts[1] == "3.0.0":
        return path.name == "manifest.json" or bool(re.fullmatch(
            r"(?:bbw\.elder\.authorship\.v[23]\.[a-f0-9]{20}|bbw\.elder\.preparation\.v1\.[a-f0-9]{24})\.flac", path.name))
    return name in MP3S


def validate(archive, expected, variant, output=None):
    if not re.fullmatch(r"[a-f0-9]{64}", expected) or sha(archive.read_bytes()) != expected:
        raise ValueError("Archive SHA-256 mismatch")
    if variant not in ("full", "rollback"):
        raise ValueError("Unknown Pages artifact variant")
    with ZipFile(archive) as package:
        entries = package.infolist()
        if len({item.filename for item in entries}) != len(entries) or sum(item.file_size for item in entries) > 600 * 1024 * 1024:
            raise ValueError("Invalid Pages archive contents")
        pins = {}
        for line in package.read("SHA256SUMS.txt").decode("utf-8").splitlines():
            digest, path = line.split("  ", 1)
            if not re.fullmatch(r"[a-f0-9]{64}", digest) or not permitted(path) or path in pins:
                raise ValueError(f"Invalid payload path or pin: {path}")
            pins[path] = digest
        if set(package.namelist()) != {"site/" + path for path in pins} | {"SHA256SUMS.txt"} or not ROOT_FILES <= pins.keys():
            raise ValueError("Pages archive members do not match the checksum list")
        for item in entries:
            if item.is_dir() or stat.S_IFMT(item.external_attr >> 16) not in (0, stat.S_IFREG):
                raise ValueError("Only regular site files may be published")
        for path, digest in pins.items():
            if sha(package.read("site/" + path)) != digest:
                raise ValueError(f"Payload SHA-256 mismatch: {path}")
        manifest = json.loads(package.read("site/manifest.webmanifest"))
        worker = package.read("site/sw.js").decode()
        if any(manifest.get(key) != BASE for key in ("scope", "id", "start_url")) or manifest.get("name") != "Breathward":
            raise ValueError("Production installation identity changed")
        if BASE + "index.html" not in worker or "precacheAndRoute" not in worker:
            raise ValueError("Offline shell is missing")
        pack_path = "elder-preview/3.0.0/manifest.json"
        voice_paths = {path for path in pins if path.startswith("elder-preview/")}
        mixes = {path for path in pins if path.startswith("listen/")}
        if variant == "full":
            if pins.get(pack_path) != ELDER_PIN or len(voice_paths) != 140 or mixes != MP3S:
                raise ValueError("Full build must include the trusted pack and both finished mixes")
            pack = json.loads(package.read("site/" + pack_path))
            if pack["id"] != "bbw.authored-collections.elder.preview" or len(pack["assets"]) != 139:
                raise ValueError("Wrong narrator pack")
            for recording in pack["assets"].values():
                if pins.get("elder-preview/3.0.0/" + recording["file"]) != recording["sha256"]:
                    raise ValueError("Narration identity mismatch")
            if any(path in worker for path in voice_paths | mixes):
                raise ValueError("Optional narration or MP3 payload entered the default precache")
            if sum("felt.melodic." in path and path in worker for path in pins) != 10:
                raise ValueError("The ten melodic felt samples are required offline")
            if not any(PRODUCTION in package.read("site/" + path).decode() for path in pins if path.startswith("assets/index-") and path.endswith(".js")):
                raise ValueError("The application is not bound to its production HTTPS origin")
        elif voice_paths or mixes:
            raise ValueError("The captured public rollback excludes the new audio")
        if output:
            output.mkdir(parents=True, exist_ok=False)
            for path in pins:
                full = output / path
                full.parent.mkdir(parents=True, exist_ok=True)
                full.write_bytes(package.read("site/" + path))
    return {"variant": variant, "sha256": expected, "files": len(pins), "narrationRecordings": max(0, len(voice_paths) - 1),
            "standaloneFiles": len(mixes)}


if __name__ == "__main__":
    archive, digest, variant, *output = sys.argv[1:]
    print(json.dumps(validate(Path(archive), digest, variant, Path(output[0]) if output else None), indent=2))
