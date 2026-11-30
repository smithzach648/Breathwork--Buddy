"""Create the production bank from the pinned audition archive using one common gain."""
import hashlib
import io
import json
import struct
import sys
import wave
from pathlib import Path
from zipfile import ZipFile

archive = Path(sys.argv[1])
output = Path(__file__).resolve().parents[1] / "src/audio/acoustic/r21/authored/pacing-samples"
pin = "a3da20d8179228495c4c945b3ba3f6bf4c4734f631899a58e74a56fe10208f80"
digest = lambda data: hashlib.sha256(data).hexdigest()
assert digest(archive.read_bytes()) == pin
output.mkdir(parents=True, exist_ok=True)
manifest = {
    "profile": "bbw.preparation-felt-pentatonic/1.0.0",
    "referenceZipSha256": pin,
    "gain": 0.4,
    "sampleRate": 44100,
    "samples": {},
}
with ZipFile(archive) as source:
    assert source.testzip() is None
    manifest["synthesisSourceSha256"] = digest(source.read("make_previews.py"))
    for pitch, source_pitch in {"d": "D3", "e": "E3", "fs": "Fsharp3", "a": "A3", "b": "B3"}.items():
        for kind, label, frames in (("onset", "accent", 30870), ("count", "count", 25622)):
            key = f"felt.melodic.{pitch}.{kind}"
            member = f"samples/{source_pitch}_{label}.wav"
            original = source.read(member)
            with wave.open(io.BytesIO(original), "rb") as wav:
                assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth(), wav.getnframes()) == (44100, 1, 2, frames)
                samples = list(struct.unpack(f"<{frames}h", wav.readframes(frames)))
            assert samples[0] == samples[-1] == 0
            final = [round(value * manifest["gain"]) for value in samples]
            data = io.BytesIO()
            with wave.open(data, "wb") as wav:
                wav.setparams((1, 2, 44100, frames, "NONE", "not compressed"))
                wav.writeframes(struct.pack(f"<{frames}h", *final))
            body = data.getvalue()
            (output / f"{key}.wav").write_bytes(body)
            manifest["samples"][key] = {
                "sha256": digest(body), "bytes": len(body), "frames": frames, "sourceMember": member,
                "sourceSha256": digest(original), "peakLinear": max(map(abs, final)) / 32768,
            }
(output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="ascii")
print(digest((output / "manifest.json").read_bytes()))
