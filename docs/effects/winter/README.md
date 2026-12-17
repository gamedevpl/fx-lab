# Winter Front

Serve `docs/` with `python3 -m http.server 3000 --directory docs` from the repository root.
Open [free play](http://localhost:3000/winter/?shot=play) for a wide view with the
squad disembarking. The carrier waits for your shot. The
[24-second sequence](http://localhost:3000/winter/) starts with a moving carrier.
Jump to the [ramp](http://localhost:3000/winter/?shot=ramp),
[impact](http://localhost:3000/winter/?shot=hit) or
[wreck](http://localhost:3000/winter/?shot=wreck). Add `lang=pl` for Polish,
`split=1` for comparison or `hud=0` for an unobstructed view.

## Controls

- Click or tap the field, a character, the vehicle or any part of the defences.
  The first shot stops automatic strikes, the camera path and the loop. Physics
  and character motion continue. Damage persists until reset.
- Aim at the remaining object, including fallen trunks, detached wheels and
  loose equipment. Hold **Hit vehicle** to target the remaining hull sections.
- Drag to orbit and scroll or pinch to zoom. **Space** pauses motion while
  keeping the camera and picking active. **R** or **Restart** restores the
  opening state of the selected mode. **S** toggles the comparison.
- Use **M** or the speaker to hear the scene without firing. A first tap on
  the field also enables sound when the speaker is armed. Use **M** again to
  mute. The clean view (`hud=0`) and `mute=1` start silent.

## Sound

The [Web Audio mix](audio.js) uses the current camera to place sounds in stereo.
Listen for the diesel slowing down, the ramp opening, then boots on snow. The
gun reports follow the flashes. When the carrier blows up, the engine stops,
the wreck catches fire and heavy parts hit the ground as they land.

In free play, hit the snow, a tree and the hull. The blast changes with the
material. Detached parts keep their material when they break up. Pause, reset
or leave the scene to stop the sound. Both sides of a comparison share one mix.

The [13 effects](../../audio-pack-eleven/winter/manifest.json) are bundled
locally under the [audio pack terms](../../audio-pack-eleven/LICENSE).
Playback needs no API key. The lab soundtrack stays off in this scene.

## Simulation

[Battle](battle.js) advances at 90 Hz. Manual shots and the timed sequence use
the same impulse and contact code. The first hit on the carrier ejects the
turret, wheels and armour. Further hits tear out the nearest surviving bays.
The hull disappears from both drawing and picking when all eight bays are gone.

[Squad](squad.js) uses two-link IK to plant boots on uneven ground and guide
hands. A nearby burst can trigger a crouch and recovery step. A stronger one
hands the current pose to a 15-joint Verlet solver. The arms reach for the ground
before landing. Further hits strip equipment and eventually break the figure
into stylised fragments. This is a custom approximation of active ragdolls.

[Solids](solids.js) tests a world-space ray against oriented instance bounds and
the terrain. Trees pivot, then split into logs and branches on another impact.
Heavy airborne parts and falling trunks can knock down characters or break light
cover. Timber, wire, canvas and steel split into smaller pieces. Contacts use
simplified shapes. The simulation recycles fine debris first at 640 pieces
and keeps six manual particle bursts at once.

[Geometry](geometry.js) builds the instanced field, props and carrier. Shots
deform the height grid and update surface normals. The feet, ragdolls and
projectiles sample the same triangles. [Sequence](sequence.js) controls the
camera, braking and ramp. [Scars](scars.js) bakes the initial field markings.
[Effects](effects.js) evaluates bursts and sorts the particles. [Shaders](shaders.js)
and the [WebGL2 renderer](index.js) share one camera and clock across both halves.

## Rendering layers

| Chapter | What the comparison adds |
| --- | --- |
| Terrain | An orthographic view of procedural terrain and instanced props |
| Tracks | A world-space scar mask, tyre tracks, dirt and weathered paint |
| Shadows | A cached sun depth map for intact scenery plus moving geometry, sampled with PCF |
| Flash | Brief point lights, tracers, scorch marks and a burning wreck |
| Debris | Ballistic fragments and sparks |
| Smoke | Seven samples through each hot billow using 3D noise, with powder sprites and approximate plume shadows |
| Snowfall | Falling flakes with wind and distance-dependent softness |
| Tilt-shift | Linear depth and screen position drive an inclined focus band, with highlight glow and a vignette |

Run `node --test tools/winter*.test.mjs` from the repository root.
