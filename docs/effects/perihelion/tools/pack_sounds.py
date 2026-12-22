"""Copy the takes that sound.js uses into the lab: python3 pack_sounds.py CLIPS_DIR

Mono keeps the files small. Every take gets its place in the scene at run time.
"""
import hashlib
import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

here = Path(__file__).resolve().parent
source, dest = Path(sys.argv[1]), here.parents[2] / "audio-pack-eleven" / "perihelion"
code = (here.parent / "src" / "sound.js").read_text()
names = re.findall(r'"([a-z_]+-\d)"', code[code.index("export const takes"):code.index("];")])
prompts = {}
table = (here / "make_sounds.py").read_text()
exec(table[table.index("SOUNDS = {"):table.index("\n}\n") + 3], prompts)
dest.mkdir(exist_ok=True)
for old in dest.glob("*.mp3"):
    if old.stem not in names:
        old.unlink()
voices = {"radio_driver-1": ("ktostam-tomasz-3", "Tomasz - Deep and Raspy", "eleven_v4", "Widzę światło w oknie. Ktoś tam jest."),
          "radio_base-1": ("dwojka-iwona-3", "IwonaK - Professional radio voice", "eleven_v4", "Dwójka, został tam ktoś jeszcze?")}
manifest = {}
for name in sorted(names):
    if name in voices:
        take, voice, model, text = voices[name]
        out, line = dest / f"{name}.mp3", source.parent / "perihelion-voice" / f"{take}.mp3"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", line, "-ac", "1", "-ar", "44100", "-b:a", "112k", out], check=True)
        made = datetime.fromtimestamp(line.stat().st_mtime, timezone.utc)
        manifest[out.name] = {"vendor": "elevenlabs", "kind": "speech", "model": model, "voice": voice, "subject": text, "language": "pl",
                              "outputFormat": "mp3_44100_192, stored as mono 112 kbit/s", "generatedAt": made.isoformat(timespec="seconds"),
                              "licenseBasis": "ElevenLabs commercial subscription. All rights reserved for playback in FX Lab.",
                              "bytes": out.stat().st_size, "sha256": hashlib.sha256(out.read_bytes()).hexdigest()}
        continue
    out = dest / f"{name}.mp3"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", source / out.name, "-ac", "1", "-ar", "44100", "-b:a", "112k", out], check=True)
    seconds, loop, _, influence, text = prompts["SOUNDS"][name.rsplit("-", 1)[0]]
    made = datetime.fromtimestamp((source / out.name).stat().st_mtime, timezone.utc)
    manifest[out.name] = {"vendor": "elevenlabs", "kind": "sfx", "model": "eleven_text_to_sound_v2", "subject": text,
                          "outputFormat": "mp3_44100_192, stored as mono 112 kbit/s", "generatedAt": made.isoformat(timespec="seconds"),
                          "licenseBasis": "ElevenLabs commercial subscription. All rights reserved for playback in FX Lab.",
                          "bytes": out.stat().st_size, "sha256": hashlib.sha256(out.read_bytes()).hexdigest(),
                          "durationSeconds": seconds, "loop": loop, "promptInfluence": influence}
(dest / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
print(len(names), "takes", sum(m["bytes"] for m in manifest.values()) // 1024, "KiB")
