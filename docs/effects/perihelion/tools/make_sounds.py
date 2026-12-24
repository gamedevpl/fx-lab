"""Generate candidate sounds with ElevenLabs: python3 make_sounds.py OUT_DIR [name...]

Needs ELEVENLABS_API_KEY. Existing files are kept, so a rerun only fills gaps.
"""
import json
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

URL = "https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_192"
# name: seconds, loop, takes, prompt influence, prompt
SOUNDS = {
    # The road
    "forest_night": (18, True, 3, .4, "Quiet winter spruce forest at night. Soft cold wind in needles, faint creak of a frozen trunk, deep snow silence. Natural field recording, no birds, no music."),
    "carrier_pass": (11, False, 5, .45, "Heavy eight-wheeled armoured personnel carrier drives slowly past the microphone very close on a snowy road. Deep diesel engine, big tyres crunching packed snow, steel rattle, then it moves away. Realistic field recording."),
    "flash_sizzle": (7, False, 4, .4, "Snow and ice flash boiling under extreme heat. Sudden hiss of steam, frost popping, tree bark sizzling and crackling all around. No explosion, no music."),
    "pressure": (7, False, 4, .35, "Ominous slow motion pressure build-up. Sub bass swelling, air being drawn in, the ground humming, tension rising steadily, then it cuts off dead. No impact, no music."),
    "shock_near": (6, False, 6, .5, "One gigantic nuclear shock wave striking at point blank range. A brutal whip-like crack, then a crushing deep pressure blast that shakes the ground. A single hit, extremely powerful, realistic."),
    "blast_wind": (10, True, 4, .4, "Violent supersonic wind behind an explosion. Deafening hurricane roar full of snow, sand and splinters rushing past the microphone."),
    "forest_break": (6, False, 5, .5, "A whole row of large pine trees snapping at once. Trunks cracking loudly, wood splintering, branches tearing, heavy timber crashing down."),
    "planks_fly": (4, False, 4, .5, "Wooden fence ripped apart by a blast. Planks breaking and whooshing past the microphone, tumbling and clattering."),
    "hull_thrown": (6, False, 5, .5, "A thirteen ton armoured vehicle is struck by a blast and lifted off the road. Massive hollow steel clang, long groaning bending metal, chains and hatches rattling."),
    "fire_wall": (10, False, 4, .4, "A gigantic wall of fire closing in. Deep roaring firestorm like many jet engines, growing louder and louder until it swallows everything."),
    "carrier_far": (10, True, 3, .4, "Heavy armoured truck diesel engine approaching slowly from thirty metres away on a snowy forest road at night. Low steady chug, muffled by snow. Realistic."),
    # The ridge
    "ridge_wind": (16, True, 3, .4, "Cold wind over an open mountain ridge at night. Gusts moving across snow, wide and lonely. Field recording, no music."),
    "avalanche": (9, False, 5, .45, "A colossal powder snow avalanche rushing towards the listener from far away. It starts as a faint rumble and grows into an overwhelming roar of snow, ending at full force."),
    "shock_mid": (9, False, 5, .45, "An enormous explosion one and a half kilometres away in a mountain valley. A hard heavy boom arrives, then long echoes roll between the mountains."),
    "snow_engulf": (4, False, 4, .45, "Being hit and buried by a wave of powder snow. A heavy whoosh, dense soft impact, then everything is muffled and dull."),
    # Above the clouds
    "high_air": (16, True, 3, .35, "Thin wind at very high altitude above the clouds. Airy, cold, empty and quiet. No aircraft, no music."),
    "fireball": (14, False, 4, .35, "A colossal fireball churning and boiling in slow motion. Immense deep turbulent roar, rolling low flames, heavy and slow, seen from a distance."),
    "shock_high": (12, False, 5, .4, "A gigantic deep boom arriving through open sky. One dull heavy blow, then very low rolling thunder that slowly fades for a long time."),
    # Far away
    "thunder_far": (18, False, 6, .4, "The sound of a huge explosion fourteen kilometres away. A deep double boom, then dark rolling thunder wandering across the horizon for a long time and fading into silence."),
    # Layers with a clear middle range, so the blows also work on a phone
    "sky_tear": (5, False, 5, .5, "The sky tearing open. A long violent ripping crack like a giant canvas torn apart, sharp and bright, rolling into a boom. Loud, dry, realistic, midrange heavy."),
    "flames_close": (9, False, 5, .5, "Huge open flames roaring very close. Fluttering, tearing, crackling fire with strong gusts, bright and midrange heavy, growing louder. No bass drone."),
    "powder_rush": (8, False, 5, .5, "A wall of powder snow rushing past. Loud hissing, breathy roar of ice crystals and air, bright and wide, growing to full force. No bass."),
    "steel_groan": (6, False, 4, .5, "Thick armour plate bending under huge force. Long high screeching metal groan, bolts snapping, close and dry."),
    "crown_churn": (12, False, 4, .45, "Slow heavy turbulence of an enormous burning cloud. Muffled tearing flames and rolling gusts heard through the air, midrange, no sub bass drone."),
    # Steady loops for sources that get their distance and motion from the scene
    "engine_steady": (10, True, 4, .5, "Heavy eight-wheeled armored personnel carrier diesel engine running at constant speed. Steady growl and mechanical clatter recorded close on the hull. No passing by, no change in volume or pitch, no music."),
    "tyres_snow": (8, True, 3, .5, "Eight big truck tyres rolling steadily over packed snow and ice. Constant crunch and squeak, close and dry, no engine, no change in volume."),
    "flames_steady": (10, True, 4, .5, "Huge open flames roaring very close. Constant fluttering, tearing and crackling fire, bright and midrange heavy. No change in volume, no bass drone."),
    # What is left
    "embers": (18, True, 4, .4, "A burnt forest smouldering after a fire. Sparse crackles, glowing wood ticking, faint hiss of ash. Quiet, close, desolate."),
    "return_wind": (18, True, 4, .4, "Low mournful wind blowing steadily in one direction across an empty burned plain, dragging ash and dust along the ground. Desolate, slow, no music."),
    "stem_rumble": (18, True, 4, .35, "Constant very deep rumble of a distant volcanic smoke column. Dark, slow, almost below hearing."),
    "tree_falls": (7, False, 5, .5, "One burnt tree far away in a silent landscape. A slow wooden creak, a crack, then a soft heavy fall into ash."),
    "lament": (22, False, 5, .3, "Dark ambient drone of mourning. Very low bowed strings and a distant breath-like choir, slow swell, no melody, no rhythm, vast and empty."),
}

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
wanted = sys.argv[2:] or list(SOUNDS)


def take(job):
    name, i = job
    seconds, loop, _, influence, text = SOUNDS[name]
    dest = out / f"{name}-{i}.mp3"
    if dest.exists():
        return f"{dest.name} kept"
    body = json.dumps({"text": text, "duration_seconds": seconds, "prompt_influence": influence, "loop": loop,
                       "model_id": "eleven_text_to_sound_v2"}).encode()
    # The key goes in through stdin, so it never shows in the process list.
    config = f'header = "xi-api-key: {os.environ["ELEVENLABS_API_KEY"]}"\n'
    part = dest.with_suffix(".part")
    for attempt in range(5):
        run = subprocess.run(["curl", "-s", "-m", "150", "-K", "-", "-o", part, "-w", "%{http_code}", URL,
                              "-H", "Content-Type: application/json", "-d", body.decode()],
                             input=config, capture_output=True, text=True)
        code = run.stdout.strip()
        if code == "200":
            part.rename(dest)
            return f"{dest.name} {dest.stat().st_size}"
        message = part.read_bytes()[:300] if part.exists() else f"curl exit {run.returncode}"
        part.unlink(missing_ok=True)
        if code not in ("429", "500", "502", "503", "000"):
            break
        time.sleep(3 * 2 ** attempt)
    return f"{dest.name} FAILED {code} {message}"


jobs = [(name, i) for name in wanted for i in range(1, SOUNDS[name][2] + 1)]
with ThreadPoolExecutor(5) as pool:
    results = list(pool.map(take, jobs))
print("\n".join(r for r in results if "FAILED" in r) or "all takes done")
print(len(results), "takes")
