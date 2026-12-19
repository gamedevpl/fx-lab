# Winter Front

[**Play in your browser**](https://gamedevpl.github.io/fx-lab/winter/?shot=play) ·
[**Zagraj po polsku**](https://gamedevpl.github.io/fx-lab/winter/?shot=play&lang=pl) ·
[Watch the 24-second camera sequence](https://gamedevpl.github.io/fx-lab/winter/)

A WebGL2 miniature battlefield with eight rendering layers. Follow one shell
from the flash on the snow to the moment a loose wheel lands. Pause at any
point to orbit the debris or compare two layers of the same frame.

| Before | First hit | Five hits |
| --- | --- | --- |
| ![An intact carrier with its ramp open](../../../media/winter/before.jpg) | ![The turret and two wheels fly clear of the burning hull](../../../media/winter/hit.jpg) | ![Hull fragments scatter around the crater](../../../media/winter/wreck.jpg) |

The same carrier appears in [Second Sun](../../tactical-nuke-v3/). [Pause on the road](https://gamedevpl.github.io/fx-lab/tactical-nuke-v3/?cam=film&t=4.39&paused=1) and scrub backwards to see how its eight wheels leave tracks in the snow.

## Try it

1. Open **Play in your browser** and press **M** or tap the speaker. Click
   **Hit vehicle** once. Watch the turret and wheels separate, then hold
   the button to tear the hull apart. Release it to stop firing.
2. Press **R**. Hit a fir beside the road. Wait for it to fall and hit the
   trunk again. Try the timber lining of the trench and the steel obstacles.
   Listen for the change in material.
3. Restart, aim beside a moving soldier and watch the recovery step. Compare
   it with a direct hit. A loose wheel can also knock someone off balance.
4. [Watch the ramp open](https://gamedevpl.github.io/fx-lab/winter/?shot=ramp).
   Two files of passengers duck through the hatch. Look at the left side of
   the ramp when a shell hits nearby. The nearest troops cover their heads
   and check their stride. The lookout stops firing until he recovers.
5. [Get closer to the unloading squad](https://gamedevpl.github.io/fx-lab/winter/?shot=detail).
   Pause as the first soldier turns. Orbit the ramp to see the light on the
   goggles, the boot soles meeting the slope and the print wrapping around
   each sleeve. Press **R** to replay the close approach.
6. [Start just before the near miss](https://gamedevpl.github.io/fx-lab/winter/?shot=react).
   Pause and orbit to compare the poses. Follow a row of footprints and click
   it. The crater erases the prints inside its rim.
7. [Watch the rescue at the ramp](https://gamedevpl.github.io/fx-lab/winter/?shot=aid).
   After the blast, watch a squadmate turn back, kneel and reach for the
   fallen soldier. Slow down with **T**. Pause around 11 seconds and use
   **.** to inspect the grip. Restart to try a second impact during the rescue.
8. Open the [impact shot](https://gamedevpl.github.io/fx-lab/winter/?shot=hit).
   Press **Space** just after the flash. Select **Smoke**, press **S** and
   drag the divider across the plume. Both sides share one simulation.

The default camera sequence loops until you fire. Your first shot stops the automatic
strikes and camera path. The simulation keeps running and damage persists until
you restart. Free play starts at the open ramp and waits for your first shot.
The rescue shot sets up a single blast at 8.45 seconds and stays in free
play afterwards. Firing earlier replaces that blast.

## Controls

| Input | Result |
| --- | --- |
| Click or tap | Fire at the surface under the pointer, including loose parts (works in both Orbit and Pan modes) |
| Left-drag · middle-drag · Alt + drag | Orbit the view (middle-drag and Alt + drag never fire on release) |
| Right-drag · Shift + drag · two-finger drag | Pan directly across the terrain without toggling modes |
| Wheel · two-finger pinch | Zoom toward the pointer (or around the followed soldier) |
| Right-click | Cancel **Pan**, **Follow** or soldier picking |
| **P** · **Pan** · **Przesuń** | Swap left-drag to pan and right-drag to orbit. Press again to restore |
| **F** · **Follow** · **Śledź** | Click a soldier to follow them through a fall. Picking a target consumes the click without firing |
| **Esc** | Stop following, picking or panning |
| **T** · speed button | Cycle through 1×, 0.35× and 0.1× |
| **.** · **Step** · **Krok** | Pause and advance the simulation by 1/90 second at any playback speed |
| **Hit vehicle** · **Traf pojazd** | Target the remaining hull. Available from **Flash** onwards |
| **Space** | Pause or resume. Orbit and aiming still work while paused |
| **←** / **→** · **S** | Change rendering layer · toggle comparison |
| **M** · speaker | Enable or mute the scene without firing |
| **R** · **Restart** | Restore the field and the camera |

## Sound

The [Web Audio mix](audio.js) puts a virtual listener behind the camera’s
focus plane. Orbit during a blast and its tail moves with the view. Zoom out
and distant impacts sound quieter and darker, with a larger proportion of
reflected sound. Two filtered echoes stand in for the surroundings. The
first arrival is delayed by distance, capped at 85 ms. Wind stays in stereo
as you turn. Try **F** on a soldier near the ramp, then pull back with the
wheel to hear how the footsteps recede.

Listen for the diesel slowing down, the ramp opening and boots crunching in
snow. Gun reports follow muzzle flashes. The engine cuts out when the carrier
blows up. Heavy parts make a sound when they land, even outside the frame.
Ricochets, collapsing boards and secondary blasts trigger the metal, timber
and shell samples at their world positions.

The [13 bundled effects](../../audio-pack-eleven/winter/manifest.json) use
the [audio pack terms](../../audio-pack-eleven/LICENSE). Playback needs no
API key. The lab soundtrack stays off in this scene.

## Simulation

[Battle](battle.js) advances at 90 Hz. Manual shots and the timed sequence use
the same impulse and contact code. The first hit on the carrier ejects the
turret, wheels and armour. Further hits tear out the nearest surviving bays.
The turret, wheels and side plates transfer their mounted geometry to the
physics simulation, down to hatch handles, tyre lugs and bolts. The hull
disappears from both drawing and picking when all eight bays are gone.
Nearby hits buckle plates and rock the chassis. Suspension arms can break
free with the wheels. Two delayed blasts can throw loose debris again.
Removing a bay early cancels its secondary blast.

[Squad](squad.js) uses two-link IK to plant boots on uneven ground and guide
hands. All seven passengers ride inside the carrier. They sample the deck,
sloped ramp and terrain under each boot. Gravity controls the drop into a
trench. A near miss delays the stride, shifts weight onto a supporting leg
and brings one hand to the helmet. Reaction timing depends on distance and
the individual. A strong blast transfers the pose and forward momentum to a
15-joint Verlet solver. The arms reach for the ground before landing. Further
hits strip equipment and eventually break the figure into stylised fragments.
This is a custom approximation of active ragdolls, built without Euphoria.

[Tactics](tactics.js) takes over from the dismount path once the soldier has
cleared the ramp and a blast comes close. Each soldier searches a 25 × 25
grid at 46 cm intervals for a reachable position. The search considers banks,
cover between the soldier and the blast, the wreck, fallen trees and other
soldiers’ destinations. A new blast can force a change of route. This is a
local search, so a trapped soldier can stay in place.

A glancing blast can knock someone down temporarily. One nearby squadmate
can return, reach for the casualty and stay through the first part of the
rise. The hand targets follow the two skeletons. The fallen soldier blends
back to a kneeling pose before moving again. A direct hit interrupts recovery.

[Solids](solids.js) tests a world-space ray against oriented instance bounds and
the terrain. Trees pivot, then split into logs and branches on another impact.
Heavy airborne parts and falling trunks can knock down characters or break light
cover. Tyre lugs and turret extremities sample the terrain as the part rotates.
The contact point throws up powder on a hard landing. Another crater can
dislodge a resting part. Small fragments reflect off surviving bays and pass
through holes. A hit on the trench can undermine adjacent boards, which slip
inwards after a short delay. Timber, wire, canvas and steel split into smaller pieces.
Contacts use simplified shapes. The simulation recycles fine debris first at
640 pieces and keeps six manual particle bursts at once.

[Geometry](geometry.js) builds the instanced field, props and carrier. Shots
deform the height grid and update surface normals. The feet, ragdolls and
projectiles sample the same triangles. [Sequence](sequence.js) controls the
camera, braking and ramp. [Scars](scars.js) bakes the initial field markings
and updates a separate footprint map at boot contact.
[Effects](effects.js) evaluates bursts and sorts the particles. [Shaders](shaders.js)
and the [WebGL2 renderer](index.js) share one camera and clock across both halves.

## Close views

The wheel or pinch gesture reaches a three-metre vertical field on a landscape
screen. The focus band widens at this scale. The standard camera route keeps
its wide shots. Add `?shot=detail` for the closer pass between the ramp opening
and the near miss. It rejoins the usual camera path at 8.93 seconds.

The helmet, sleeves and tyres use smooth rings. Camouflage samples the same
3D texture as smoke in the local coordinates of each garment. Metal panels
use a separate wear pattern. The tread angle and spacing follow the wheels.
Firs use tapered sprays with snow on upward-facing surfaces. Their branches
move with the trunk and determine where debris appears after a second hit.
A passing shock wave shakes powder off the branches and exposes needles until
restart. Look for individual breaths, exhaust from the moving tailpipe,
smoke drifting downwind and embers rising from the wreck.

## Rendering layers

| Chapter | What the comparison adds |
| --- | --- |
| Terrain | An orthographic view of procedural terrain and instanced props |
| Tracks | Tyre impressions, boot prints and weathering mapped in each armour plate’s own coordinates |
| Shadows | A cached sun depth map for intact scenery plus moving geometry, sampled with PCF, and short-range contact shadows from screen depth |
| Flash | Headlights on the snow, brief point lights, tracers, scorch marks and a burning wreck |
| Debris | Ballistic fragments and sparks |
| Smoke | Seven samples through each hot billow using 3D noise, with powder sprites and approximate plume shadows |
| Snowfall | Falling flakes with wind and distance-dependent softness |
| Tilt-shift | Linear depth and screen position drive an inclined focus band, with highlight glow and a vignette |

## Run locally

From the repository root, serve the static files with Python 3.

```sh
python3 -m http.server 8080 --directory docs
```

Open [localhost:8080/winter/](http://localhost:8080/winter/) in a browser
with WebGL2. There is no build step. Use a recent Node.js release to run
the simulation, camera, sample integrity and audio tests.

```sh
node --test tools/winter*.test.mjs
```

## Link to a shot

| Start | URL parameter |
| --- | --- |
| [Carrier arriving](https://gamedevpl.github.io/fx-lab/winter/) | Default |
| [Ramp and dismount](https://gamedevpl.github.io/fx-lab/winter/?shot=ramp) | `shot=ramp` |
| [Close dismount](https://gamedevpl.github.io/fx-lab/winter/?shot=detail) | `shot=detail` |
| [Rescue at the ramp](https://gamedevpl.github.io/fx-lab/winter/?shot=aid) | `shot=aid` |
| [Near miss during dismount](https://gamedevpl.github.io/fx-lab/winter/?shot=react) | `shot=react` |
| [Just before impact](https://gamedevpl.github.io/fx-lab/winter/?shot=hit) | `shot=hit` |
| [Burning wreck](https://gamedevpl.github.io/fx-lab/winter/?shot=wreck) | `shot=wreck` |
| [Free play](https://gamedevpl.github.io/fx-lab/winter/?shot=play) | `shot=play` |

Add `lang=pl` for Polish, `split=1` for comparison or `hud=0` for a clean
view. Both `hud=0` and `mute=1` start silent. Press **M** to listen.
