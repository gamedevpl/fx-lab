# Evolution of Ocean

[Open the ocean](https://gamedevpl.github.io/fx-lab/ocean/) · [Compare a sine wave and SOTA](https://gamedevpl.github.io/fx-lab/ocean/?split=1) · [Polski](https://gamedevpl.github.io/fx-lab/ocean/?lang=pl)

## Open ocean on WebGPU

[Dive through the crest](https://gamedevpl.github.io/fx-lab/ocean/?view=film&weather=sunset) · [Swim beside the buoy](https://gamedevpl.github.io/fx-lab/ocean/?view=swim&weather=sunset) · [Watch from the side](https://gamedevpl.github.io/fx-lab/ocean/) · [Ride the waterline](https://gamedevpl.github.io/fx-lab/ocean/?view=surface) · [Look up at the buoy](https://gamedevpl.github.io/fx-lab/ocean/?view=under) · [Freeze the lip](https://gamedevpl.github.io/fx-lab/ocean/?mode=sea&frame=228) · [Freeze the buoy impact](https://gamedevpl.github.io/fx-lab/ocean/?mode=sea&view=front&frame=276) · [Inspect the section](https://gamedevpl.github.io/fx-lab/ocean/?mode=lab&view=slice&frame=46)

Ocean opens on **SOTA**, the eighth chapter, both from the gallery and at `/ocean/`. WebGPU runs the open sea and its breaking waves. If the adapter, device or renderer fails, the same chapter switches to the [WebGL2 storm](https://gamedevpl.github.io/fx-lab/ocean/?renderer=webgl2), including the buoy, spray, diving and waterline views. The renderer buttons let you choose either supported version. The first seven chapters use WebGL2. **Split** compares SOTA with the original sine wave.

Old `/ocean/breaker/` links forward to `/ocean/` with the original query. **Single wave** opens the isolated section on this same route. Both WebGPU views use the FX Lab sound, language, pause and reset controls.

### Make waves

In WebGPU, choose **Interactions** or open [Above with Push selected](https://gamedevpl.github.io/fx-lab/ocean/?view=overhead&tool=push&weather=sunset). Press the visible water near the buoy, hold to keep a depression, then release to let it rebound. Drag across the surface to pull a wake along with your hand. **Lift** reverses the pressure. The **F** key cycles through **Camera**, **Push** and **Lift**.

Camera controls are active by default. A plain click leaves the water alone. Hold **Shift** and drag for a temporary push. Choose **Camera** or press **Escape** to close the tools. In either water tool, use the right mouse button to orbit. Pinch or use the wheel to zoom. Pen pressure controls the strength. While paused, a press with a water tool applies one impulse. Advance with **→** or resume to watch it travel. The URL remembers your tool. Restarting clears the disturbances, and opening a link starts without recorded gestures.

The GPU picks the visible surface from the camera and depth buffer, rejecting the sky, solid objects and water outside the local patch. A discrete Laplacian displaces water into a rim. Sustained pressure loads the horizontal velocity components and dragging adds momentum. The persistent shallow-water field carries the waves and feeds the float pose, chain, surface foam and local 3D solve. Droplets share the existing spray draw. Audio uses the contact position and the underwater filter. On the real-time grid an active stroke adds two compute dispatches with 73 workgroups in total. Idle frames skip both.

### Weather and simulation

**W** cycles through automatic weather, sunset, storm, night and day. The 72-second automatic cycle changes lighting, cloud cover, rain and wind chop. Gusts affect the short waves and surface normals. The large FFT spectrum and the incoming breaker schedule stay independent of the selected weather. The storm includes brief lightning flashes. Use [daylight](https://gamedevpl.github.io/fx-lab/ocean/?weather=day) for constant daylight without flashes.

**M** toggles stereo sound. The first user gesture unlocks audio. Impact intensity and position come from the simulated particles. The camera basis determines pan. Chain strikes follow the travel of the visible shackle and changes in line tension. A small asynchronous GPU read samples those values and the medium at the centre of the lens. Immersion filters the mix and adds bubbles. The sound is synthesised locally using Web Audio. Pausing or hiding the tab silences it.

**Open ocean** runs continuously. Two 128 × 128 spectra supply long swells and short wind waves. The live player runs both inverse FFTs on WebGPU. The full grid keeps the CPU path as a reference. Narrow directional trains interfere and disperse. Local compression and the decaying foam history share a normalized coverage budget. The open swells can shed small sheets of water. The main overturning jet carries its own material coordinates. The main arrival times use bounded offsets from a regular clock, with no repeating list of gaps.

**Crossing breakers** arrive singly or in pairs from either side of the buoy. Each set has its own heading, impulse, width and focus along the crest. The incoming flanks broaden into the surrounding swell. The approach is prescribed until the inclined faces enter the local 3D fluid simulation. Faster water at the top overtakes the base, rolls over and falls into the trough.

For a pair, horizontal compression on the opposite side raises a second crest. The height of each column changes inversely with its horizontal compression to preserve volume. The two fronts start with opposing velocities and share particles, pressure, buoy contact and spray in one solve. Weaker cross seas arrive later. Stronger opposing fronts can meet and throw water upwards. The local grid and particle budget stay the same. In WebGPU, open [the converging fronts](https://gamedevpl.github.io/fx-lab/ocean/?mode=sea&weather=day&view=overhead&frame=1784) and resume playback to see the collision.

**Between sets**, the local wake fades into the moving ocean before the volume is reused. A separate shallow-water grid matching the horizontal pressure grid receives height, horizontal momentum and aeration from the local solve. This field keeps propagating between breakers, displaces the visible surface and affects the next particle patch. The FFT spectrum runs independently. The 3D particle volume and local foam grid are recycled. Rewinding clears the history. Distant links reconstruct at most the preceding packet and the current one.

**Small breaking crests** use a 704 × 704 grid covering 22 × 22 m around the buoy. Local slope, curvature and compression of the wind sea feed the rising crest. Each column can contain a sloping water surface, an air gap and a second interval of water. The sheet travels downwind faster than its foot and falls under gravity. Both surfaces affect the primary ray intersection and shading. Contact with the moving face emits ballistic droplets and leaves a short bright splash and a slower fading trail. Orbital motion, local currents and wind transport the trail.

This approximation uses characteristic horizontal speeds and one sheet per column. It does not feed the pressure solve or change the buoy forces. It fades near the glass, in the main breaking volume and at the grid edges. Distant crests use averaged coverage. Pausing holds the state fixed. Rewinding or skipping more than 0.25 s clears the sheets, spray and trail. Play through the last second of the first cinema shot to see the small breaker develop in the foreground.

Eight strips around the buoy sample immersion and flow to drive pitch, roll and heave. Each strip contributes the incoming normal momentum relative to the moving float, including its moment about the centre. Added mass varies with immersion and the ballast adds rotational inertia. A compliant line pulls at the shackle when it runs out of slack, adding both force and torque. The visible chain uses 50 links between two pinned endpoints. A GPU position-based solver integrates inertia, gravity and drag in the residual current, then projects distance constraints in both directions. The buoy receives aggregate tension from the compliant line. Individual links do not feed forces back to the hull. The model includes an access ladder, bolts, seams, ribbed fender, lantern rings, paint chips, rust and growth along the waterline. The moving float, tower and lantern displace water during the pressure solve. Particle contacts then follow a finer tapered profile, including the gallery below the light. The collision geometry wraps across the periodic seam. The open railings and individual links have no collision volume. An averaged spectral height and slope carry the buoy between impacts.

A 64 × 64 surface grid tracks thin sheets of water on the buoy. Nearby liquid feeds the grid. Tangential flow carries water around the tower, gravity drains it across the shoulder, and drops detach at the edge. Shallow channels collect rivulets and the lower edge of the tilted deck sheds short streams of droplets. Paint stays wet as the sheet thins. This layer provides shading and spray below the volume resolution and does not add mass to the pressure solve.

**Cinema** follows a cubic camera path keyed to each release. The lens travels beneath the curling lip, looks up at the ballast, emerges beside the moving buoy and pulls back over the wake. Drag to turn, zoom to change the field of view and double-click to return to the shot. Each packet starts and ends at the same camera pose.

**Swimmer** places the eye just above the local surface. The GPU measures five water columns around the shoulders, stopping at the first connected surface to exclude spray and detached sheets. The filtered slope drives pitch and roll. The swimmer rises and drifts with inertia, so a wave can wash over the lens. Drag to look around without moving the swimmer and zoom to change the distance from the buoy. This is a separate preset from **Waterline**, which rides the spectral surface. Rays start on the front glass, so air and water can appear in the same frame. A 64 × 36 GPU contact map stores residual film and moving refracting droplets. Larger drops slide down the glass and merge when they enter the same cell. The thinning film bends the image and briefly softens focus on emergence. Rain and nearby spray can also feed the drops. Underwater, integration along the ray accounts for depth, colour-dependent attenuation and varying concentrations of entrained air. The caustics are procedural, modulated by the wind-wave elevation. A paused link restores the wave and camera preset. Transient lens droplets and foam history depend on the route through the water.

**Single wave** isolates a 3.2-second break and adds a vertical density section with metre grid lines. The camera tracks the break. Existing paused links without a mode still open this experiment.

In the orbital views, drag to orbit through both poles and use the wheel or pinch to zoom. Double-click to reset the view. **V** switches cameras, **Space** pauses, **→** advances one physical step, **T** cycles between 1×, 0.5×, 0.25× and 0.125×, **R** restarts and **H** hides the controls. The URL records the weather preset, selected speed and the step number when paused. Playback targets 60 frames per second. It remembers the affordable render scale across plunges at normal speed. Under load it reduces internal resolution and lighting samples and switches to four barycentric taps for optical deposition. Pausing restores full shading resolution while retaining the current simulation. Both grids advance at 90 Hz. High-load shots can run below the display target.

The player selects the grid once on load. Use [quality=60](https://gamedevpl.github.io/fx-lab/ocean/?quality=60&view=film) for the default real-time ocean and [quality=full](https://gamedevpl.github.io/fx-lab/ocean/?quality=full&view=film) for the original simulation. The single-wave lab and standalone module imports default to full. Both cover 17.92 × 7.28 × 8.4 m with a rest depth of 2.24 m. The coarser grid changes fine details of individual impacts, the swimmer eye height and the variation in impulse between packets. A frame number reproduces the same physical time across grids, but spray and crest shapes will differ.

| Open ocean | Real-time | Full |
| --- | ---: | ---: |
| FLIP grid | 96 × 39 × 45 | 128 × 52 × 60 |
| Base particles | 236,000 | 559,285 |
| Pressure iterations per step | 12 | 20 |
| Crest reconstruction spacing | 9.33 cm | 7 cm |
| Air grid | 96 × 26 × 45 | 128 × 34 × 60 |
| Surface foam field | 384 × 180 | 512 × 240 |
| Spray and bubble slots | 81,920 | 147,456 |

The [GPU spectrum](flip/fft.js) uses one workgroup per row or column and packs horizontal displacement into the second complex transform. Two more dispatches compute parcel motion, foam lifetime and the inverse displacement for each sample. The four texture layers stay on the GPU. The waterline camera samples the height at the front glass directly. This removes the per-frame CPU transforms and texture uploads. The test compares elevation, whitecap coverage and signed travel against the CPU implementation across continuous frames, clock rebasing and seeks.

The WebGPU FLIP/PIC solver uses a staggered grid with gravity. The isolated section advances 548,807 base particles on the full grid. The tank is periodic along the crest. Damping near the edges limits the return of reflected waves. The open ocean uses mirrored tetrahedral cells for matched four-node transfers to and from each staggered face grid. The solver transposes groups of 128 markers during deposition to reduce contention for shared cells. It shares the main scatter path across split and unsplit particles, computes transfer indices from three strides and clears air pressure once per substep. The isolated section keeps its eight-node trilinear transfers. The solver preserves more velocity differences in the fast sheet than in the bulk.

In the open ocean a bounded companion pool refines fast crests, impacts and the region around the hull. Up to one in three parent particles can split. A pair deposits two half masses with separate velocities into both the pressure solve and the optical volume. The finer marker samples the projected flow and collides with the hull. The pair recombines at its centre of mass when it leaves the refinement region or reaches its lifetime.

A local reconstruction at half the pressure cell spacing resolves thin jets in the upper part of the breaking crest. The air grid receives impact energy from the particles. Projected velocity transports air between cells. Trapped bubbles rise, lose energy and dissipate. Each unforced channel drains by at least one 8-bit step per tick. Above the surface, scattering fades with the fresh spray so the previous impact cannot leave a stationary stripe. The renderer integrates their scattering and local shadowing along the ray. This volume and the secondary tracers have no independent pressure. The water carries a separate foam field along the surface. It receives fresh air from impacts, follows the flow on the upper connected layer and curls behind the moving float. A second field transports the fresh and drained foam fractions along with their displacements. Shear and spreading thin the older rafts. The shader resolves individual bubble rims near the camera and filters them with distance. After the local solver stops, the residual foam drifts briefly with the last current and fades before the next packet.

The buoy pass stores linear colour and depth, including wear, wet paint and the lantern. A refracted ray can hit the immersed hull or pass through a sheet, bend again and reach the exposed tower. Absorption depends on distance through liquid and local aeration. Separate extinction on the sun and viewing paths lets a thin backlit crest transmit green light while a thick face stays dark. Secondary rays test neighbouring waves, including the spectral height field. Rays against the moving hull use the same tapered profile as the collider, with detailed colour and depth from the mesh pass where visible. The approximation omits thin fittings and links on hidden faces. Ray reach, sampling and the number of interfaces are bounded.

A shared 512 × 144 angular map integrates cloud density, sunlight and light shafts over the hemisphere for direct, reflected and refracted views. Low haze varies with elevation and wind. Temporal reconstruction combines subpixel samples before the wet lens pass. It reprojects the previous image by camera pose and distance, clamps colour to the local neighbourhood and rejects changes of medium and depth. Changes of view, resolution, discontinuous time or weather reset accumulation. Moving surfaces use depth and colour rejection in place of per-particle motion vectors.

The renderer reconstructs density, entrained foam and two alternating material coordinate maps on the GPU. It traces both sides of the surface. Loose water emits spray. A plunging surface that decelerates sharply can entrain air. Separate pools of spray and bubble tracers keep new bursts from displacing older bubbles. Drag and gravity act on the spray. Submerged bubbles follow the projected flow and rise according to their size. The renderer integrates their concentrations along the camera ray. These secondary tracers have no effect on pressure. Air pockets are empty space in the liquid domain, so there is no simulation of compressed air.

Run the CPU checks with `node --test tools/ocean.test.mjs`. With Chrome and Playwright installed, serve `docs/` on localhost and run `node tools/ocean-webgpu.mjs http://127.0.0.1:8643/`. Set `PLAYWRIGHT_MODULE` to an absolute Playwright entry point if installed elsewhere. The browser test checks the raw particle distribution for an overhang, samples the reconstructed 3D density, follows spray and submerged bubbles into the wake, checks buoy motion, particle exclusion, runoff, adaptive refinement and persistent currents through two impacts, then tracks water from both sides of the third encounter into shared 50 cm cells and checks the upward jet. It also verifies small-crest lift, overhang, impact and foam drift, 3D air transport, both chain attachments, the cinema dive, swimmer motion, wet-lens recovery, stereo filtering, playback across the packet boundary and the WebGL2 fallback. Set `OCEAN_BENCH=1` for a 16-second real-time playback benchmark in a 1440 × 810 window with audio enabled. It counts animation frames with a changed simulation clock in two-second windows.

Run `node tools/ocean-renderers.mjs` against the same server to test the gallery, switching chapters and renderers, and recovery from missing WebGPU, a missing adapter, failed device creation, a missing canvas context, a pipeline error and device loss during playback.

### Measuring the 60 FPS budget

Run `node tools/ocean-playback.mjs` for a 30-second cinema run in a 1440 × 810 Chrome viewport with sound. Use `OCEAN_INTERACT=1` for repeated presses, sweeps, orbits and zooms from above, or set `OCEAN_VIEW=film` as well for the moving camera. Set `OCEAN_CSV=frames.csv` to save each interval, internal render size and input state. The benchmark reports the 95th and 99th percentiles, maximum interval and counts above 25 ms. It samples changes in simulation time on animation frames. Display scanout and the frame rate of a separately encoded movie are independent.

For the camera flight with audio, run `OCEAN_VIEW=film OCEAN_BENCH=1 node tools/ocean-webgpu.mjs`. The default view for this benchmark is `side`. Set `OCEAN_QUALITY=full` to check the original grid.

Run `node tools/ocean-frame.mjs http://127.0.0.1:8643/` for a fixed-resolution benchmark. It warms up for eight frames and alternates one and two physics steps per frame, matching 90 Hz simulation at 60 FPS. Defaults are `OCEAN_WIDTH=896`, `OCEAN_VIEW=side`, `OCEAN_START=228`, `OCEAN_FRAMES=80` and `OCEAN_QUALITY=60`. Use `OCEAN_VIEW=film` for the dive. Set `OCEAN_JSON=1` for per-frame data. Set `OCEAN_INTERACT=1` to sweep the pressure tool over the view. A baseline from before this feature ignores the supplied input.

Real-time playback checks queue completion latency before increasing resolution. The slowly moving cloud map can be reused for 50 ms during adaptive playback. Lighting, water, camera motion and contact still update each frame. At low resolution short ray intervals away from the glass can use four refinements, with six retained near the eye and on thin jets.

The benchmark counts draws, submitted vertices including instances, passes, compute dispatches and workgroups. These counts are independent of machine load for the same configuration. CPU timing includes instrumentation and command encoding up to submission. With `timestamp-query`, GPU span runs from the first pass to the last on an offscreen texture. It excludes presentation and audio. Other applications can still affect GPU time. Measure interactive cadence separately with `OCEAN_BENCH=1`.

For a paired comparison, set `OCEAN_BASELINE` to an exported earlier `docs/effects/ocean/flip/` directory. Both versions use the current shared modules outside that folder. Each advances independently at identical ticks. Order reverses every two frames so both versions run first equally often at each step count. The following example compares the original ocean release with the current checkout using the local server.

```sh
baseline=$(mktemp -d)
git archive 18d296b docs/effects/ocean/flip | tar -x -C "$baseline"
OCEAN_BASELINE="$baseline/docs/effects/ocean/flip" OCEAN_WIDTH=720 OCEAN_FRAMES=120 node tools/ocean-frame.mjs
```

Run `node tools/ocean-profile.mjs http://127.0.0.1:8643/` with the same Playwright configuration on adapters supporting `timestamp-query`. It measures 32 frames during impact at 896 × 504 with two substeps per frame. The GPU span covers the first through last timestamp. Per-pass medians can overlap on tile GPUs and should not be added together. Profiling splits compute passes only when requested. Interactive playback requires no timestamp feature.

During adaptive playback below 93% scale, the ray marcher reuses a 768 × 576 map of the local sea level, horizontal offset, packet weight and height scale. The map covers 36 × 27 m. The cache also serves samples along the refracted ray. The final surface intersection, normals, lens contact and rays within 70 cm of the eye still sample the original fields. The fluid solver runs independently of this rendering choice. Set `OCEAN_COLUMNS=0` for the profiler to measure the same scene without the map.

## WebGL2 ocean

![A navigation buoy riding a breaking wave](../../og-ocean.png)

Drag to orbit the buoy through a full circle in either direction. Scroll or pinch to zoom. **V** cycles through the three camera buttons.

- **Above** follows the storm from above the breaking crests.
- **[Waterline](https://gamedevpl.github.io/fx-lab/ocean/?renderer=webgl2&view=surface)** rides a moving patch of water. Watch the nearest crest sweep across the glass. A sheet of water drains away as you emerge. The remaining drops bend the view and slide down the lens.
- **[Dive](https://gamedevpl.github.io/fx-lab/ocean/?renderer=webgl2&view=under)** looks up past the chain and the ballast. Watch for the tower and lamp through the ripples.

**F** or **Look 360°** lets you turn in place and zoom without orbiting. Press **F** again to face the buoy. A floating camera still moves with the water. Enable sound to hear the wind and breakers fade underwater.

Use the arrow keys to step through the techniques. Press **S** and drag the divider to compare two stages. Click the water or press **Rogue wave** in steps 7 and 8. The waves focus at the buoy in about three seconds. A plunging crest breaks beside it. Try **Waterline** to meet the wave head-on. The wave lasts seven seconds, then you can send another. **R** resets the camera and the sea.

| Step | What to watch |
| --- | --- |
| 1. Sine | A single travelling wave lifts the buoy. The left side of the comparison stays flat. |
| 2. Cross seas | Three directions and wavelengths produce interference. |
| 3. Gerstner | Sideways displacement sharpens crests and carries the buoy in loops. |
| 4. Tessendorf | A directional Phillips spectrum evolves with deep-water dispersion. Two complex inverse FFTs recover elevation and horizontal displacement on a 128 × 128 grid. Three long swells cross the repeating 96 m patch at different angles and speeds. |
| 5. Sun glitter | An independent 23 m FFT patch adds shorter, faster wind waves to the geometry. Fine ripples break up the reflection. The grazing angle controls Fresnel reflection. |
| 6. Whitecaps | The determinant of the horizontal displacement map detects compression. Foam trails follow the displaced parcels. Their decay times are 1.45 s on the swell and 0.78 s on the shorter wind waves. |
| 7. Breakers | The crest curls over a hollow and plunges into the trough. Follow the spray along the crest as it breaks from one end to the other. The wind carries the drops as they fall under gravity. |
| 8. SOTA (WebGL2 storm) | Higher swell, raindrops on the glass, a moving cloud layer, flashes and delayed thunder. Split goes back to the original sine wave. |

## Implementation

- [spectrum.js](spectrum.js) computes both seeded wave fields on the CPU. The two views share the displacement, slope and foam maps. The GPU keeps a short history of both fields and the corresponding breaker shape for each batch of spray.
- [breaker.js](breaker.js) moves a finite patch through the swell. A parametric cross section folds back on itself, with a different time of impact along the crest. The lip thins as it falls under gravity and the profile blends into a foaming surge. Each section records its position, local break time and launch velocity. Spray leaves the moving edge, and a second fan rises from the trough on impact. Foam, fine ripples and the spray streaks on the falling sheet share a moving coordinate system. Its origin follows the crest and accelerates over the lip. The shader blends these details with the wind-driven sea at the shoulders. This is a visual model of a plunging breaker. It does not solve fluid flow or conserve volume.
- [glass.js](glass.js) tracks water contact on a 64 × 36 grid for each view. It seeds droplets on newly exposed glass and moves them under gravity. Gradients of the droplet map and a short-lived draining film refract the rendered scene.
- [camera.js](camera.js) shares wave parameters with the vertex shader. Five samples determine the buoy’s position and tilt. Another sample places the near plane at a moving parcel when riding the surface. [controls.js](controls.js) handles presets and free look.
- [geometry.js](geometry.js) builds the buoy, ballast, alternating chain links and a tile of procedural noise and foam cells.
- [shaders.js](shaders.js) displaces a view-aligned mesh. Two surface tangents determine how the folded crest catches light. Attached foam follows the moving surface while detached drops keep their launch velocity and fall under gravity. A local surface fitted to nine samples around the camera separates wet and dry parts of the lens. Centimetre-scale ripples and the curved rim follow that surface. The same test gates the sky, buoy, bubbles, rain, spray and underwater sound. Distant crests can fold over without putting a second rim on the image. A second render target first supplies a refracted view of the tower, then holds transparent spray. The lens pass bends the image along the wet edge and through droplets. Close bubbles stay visible as the plunging crest churns water around the camera. Refraction uses a screen-space approximation. Contact foam, crest overturning and the motion of the mooring are modeled visually.
- [index.js](index.js) selects the renderer and handles recovery. [webgl.js](webgl.js) handles the WebGL2 camera, timing, resources and sound cues. [lesson.js](lesson.js) supplies the English and Polish chapters.

Run `node --test tools/ocean.test.mjs` from the repository root. Serve `docs/` over HTTP and open `/ocean/?step=7&lang=pl` to try the interactive breaker without the rain.
