// Fixed-camera motion comparisons and the director's cut share one simulation.
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const takes = [
  ["scena", 0, 47, null],
  ["jezioro", 1, 5, { eye: [23, 7, 30], target: [10, -0.3, 12], fov: 48 }],
  [
    "strop",
    16.5,
    20.5,
    { eye: [-38, 10.5, 24], target: [-17, 16, -17], fov: 59 },
  ],
  ["fala", 25.65, 28.45, { eye: [32, 14, 34], target: [8, -3, 10], fov: 48 }],
  ["jezor", 25.9, 28.7, { eye: [23, 12, 8], target: [4.6, 2, -7], fov: 50 }],
  [
    "kowadlo",
    25.7,
    30,
    { eye: [2.45, 8.05, 2.5], target: [0.35, 7.23, 0], fov: 39 },
  ],
  [
    "ciaglosc",
    24.9,
    30.5,
    { eye: [14, 11, 13], target: [2.5, 3.8, -3], fov: 48 },
  ],
];

// Only the local diagnostic server supplies these camera overrides. The build
// under test (including historical git revisions) keeps its physics and shaders.
export function diagnosticCameras(source) {
  for (const [from, to] of [
    [
      "const eye = [eyeX, eyeY, eyeZ]",
      "const eye = window.reviewRig?.eye || [eyeX, eyeY, eyeZ]",
    ],
    [
      "const target = [tx, ty, tz]",
      "const target = window.reviewRig?.target || [tx, ty, tz]",
    ],
    [
      "(cam.fovDeg * Math.PI)",
      "((window.reviewRig?.fov || cam.fovDeg) * Math.PI)",
    ],
  ]) {
    if (!source.includes(from))
      throw Error("Camera override no longer matches " + from);
    source = source.replace(from, to);
  }
  // The host setCamera only copies orbit scalars. Restore the authored
  // world-space pivot on revisions that support it, before computing the eye.
  return source.replace(/const aim=directorCutEnabled[^;]*;/, "const aim=window.reviewRig?.target;");
}

export async function recordMotion(output, loadTake, evaluate) {
  const dir = await mkdtemp(join(output, ".motion-")),
    counts = new Map(),
    log = [];
  try {
    for (const [name] of takes) {
      await mkdir(join(dir, name));
      counts.set(name, 0);
    }
    await loadTake("motion");
    await evaluate("d.resetEffect();seedCapture();v.setDirectorCut(false)");
    for (let i = 0; i < 47 * 24; i++) {
      const ticks = Math.floor((i + 1) * 2.5) - Math.floor(i * 2.5),
        time = (i + 1) / 24;
      const active = takes.filter(
        ([, start, end]) => time >= start && time <= end,
      );
      const rows = await evaluate(`(async()=>{
        resetCounts();
        for(let j=0;j<${ticks};j++)await d.step(1/60,false);
        const gl=document.querySelector('#c').getContext('webgl2'),rows=[];
        for(const [name,,,rig] of ${JSON.stringify(active)}){
          const shot=v.getForgeCamera();
          window.reviewRig=rig || (shot.pivot && {target:shot.pivot});
          d.setCamera(shot);await d.step(0,true);
          rows.push({name,metrics:v.getPerfStats(),counts:{...counts},state:v.getContactStats(),
            smith:v.getSmithState(),jpeg:gl.canvas.toDataURL('image/jpeg',.90).split(',')[1]});
          resetCounts();
        }
        if(gl.getError())throw Error('WebGL at '+${time});
        return rows;
      })()`);
      for (const { name, jpeg, ...row } of rows) {
        const index = counts.get(name);
        counts.set(name, index + 1);
        await writeFile(
          join(dir, name, String(index).padStart(4, "0") + ".jpg"),
          Buffer.from(jpeg, "base64"),
        );
        if (name === "scena") log.push({ frame: i, t: time, ...row });
      }
    }
    for (const [name] of takes) {
      const temp = join(dir, name + ".mp4");
      execFileSync("ffmpeg", [
        "-hide_banner",
        "-loglevel",
        "error",
        "-threads",
        "1",
        "-framerate",
        "24",
        "-i",
        join(dir, name, "%04d.jpg"),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "17",
        "-threads",
        "1",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        temp,
      ]);
      const info = JSON.parse(
        execFileSync(
          "ffprobe",
          [
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=nb_frames",
            "-of",
            "json",
            temp,
          ],
          { encoding: "utf8" },
        ),
      );
      if (Number(info.streams[0]?.nb_frames) !== counts.get(name))
        throw Error("Incomplete video " + name);
      await rename(temp, join(output, name + ".mp4"));
      await rm(join(dir, name), { recursive: true });
    }
    await writeFile(join(output, "metryki.json"), JSON.stringify(log));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
