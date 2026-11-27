"""Extract compact validation fixtures from the verified Phase 5A references."""
import argparse
import base64
import hashlib
import json
import sys
import wave
from pathlib import Path


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def fixtures(research, exact):
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(research / "engine/r2/validation"))
    from r2_dsp import Kernel

    packaged = read(research / "validation/focus-21-checkpoint-fixtures.json")
    results = {}
    for rate in (44100, 48000):
        launch = read(research / f"runtime/focus-21-{rate}.launch.json")
        pcm = exact / f"focus21-full-{rate}.wav"
        expected = read(research / f"validation/full_journey_{rate}_results.json")
        assert digest(pcm) == expected["lossless_pcm_wav_sha256"]
        originals = read(exact / f"focus21-checkpoints-{rate}.json")
        assert originals.keys() == packaged[str(rate)].keys()
        for frame, saved in originals.items():
            assert {**saved, "schema": "bbw.dsp.checkpoint/1.1.0", "fs": rate,
                    "program_frames": launch["frames"]} == packaged[str(rate)][frame]
        program = json.loads(launch["program_json"])
        end = launch["frames"]
        positions = [
            ("initial", 0),
            ("protected entry", 465 * rate - 257),
            ("protected exit", 555 * rate - 257),
            ("stable Threshold", 980 * rate),
            ("directed 15 to 21 transition", 2020 * rate),
            ("late Focus 21 dwell", 3060 * rate - 512),
            ("terminal fade", 3225 * rate - 512),
            ("final partial quantum", end - 1501),
        ]
        rendered = Kernel(program)
        cases = []
        with wave.open(str(pcm), "rb") as stream:
            assert (stream.getframerate(), stream.getnchannels(), stream.getsampwidth(),
                    stream.getnframes()) == (rate, 2, 3, end)
            for label, start in positions:
                if start:
                    nearest = max((int(i) for i in originals if int(i) <= start), default=0)
                    if nearest > rendered.pos:
                        rendered.restore(originals[str(nearest)])
                    while rendered.pos < start:
                        rendered.block(min(start - rendered.pos, 65536))
                    assert rendered.pos == start
                    checkpoint = {
                        **rendered.snapshot(), "schema": "bbw.dsp.checkpoint/1.1.0",
                        "fs": rate, "program_frames": end,
                    }
                    assert checkpoint["program_sha256"] == launch["program_sha256"]
                else:
                    checkpoint = None
                stream.setpos(start)
                cases.append({
                    "label": label, "frame": start, "checkpoint": checkpoint,
                    "pcm24": base64.b64encode(stream.readframes(min(1603, end - start))).decode("ascii"),
                })
                print(f"{rate} {label} {start}", flush=True)
        results[str(rate)] = {
            "wavSha256": expected["lossless_pcm_wav_sha256"],
            "programSha256": launch["program_sha256"],
            "cases": cases,
        }
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("research", type=Path)
    parser.add_argument("exact", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    result = fixtures(args.research.absolute(), args.exact.absolute())
    args.output.write_text(json.dumps(result, indent=2, separators=(",", ": ")) + "\n", encoding="utf-8")
