// swiftc -O main.swift -o cloud && ./cloud SHOTS.json OUT [options]
// Computes the cloud of one megaton once, in step with the film, and draws
// every frame from it. SHOTS.json comes from poses.mjs.
//   --dx 32        grid pitch in metres
//   --size 1920x1080 --spp 4
//   --only 0,45,90 draw these frames only
//   --grey 1|2     plain smoke check: the grid alone, or with the fine billows
//   --box 9200,11800 width and height of the gas grid in metres
import Foundation
import CoreGraphics
import ImageIO
import Metal
import MetalPerformanceShaders
import simd

struct Sim {
  var dx: Float = 32, dt: Float = 0, tau: Float = 0, buoyancy: Float = 9
  var origin = SIMD3<Float>(), confine: Float = 0
  var radius: Float = 0, seed: Float = 0.29, skin: Float = 0.065, dustRate: Float = 0.8
  var reset: UInt32 = 0, step: UInt32 = 0, lean = SIMD2<Float>(0.8, 0.3), kick: Float = 120, ring: Float = 0.5, rough: Float = 1, stir: Float = 0, churn: Float = 0, pad: Float = 0
}
struct Frame: Decodable { let tau: Double; let position: [Double]; let yaw, pitch, fov: Double; let light: Double; let open: Double; let fade: Double }
struct Shot: Decodable { let fps: Double; let frames: [Frame] }

var args = Array(CommandLine.arguments.dropFirst())
func option(_ name: String) -> String? {
  guard let i = args.firstIndex(of: name) else { return nil }
  let v = args[i+1]; args.removeSubrange(i...i+1); return v
}
let dx = Float(option("--dx") ?? "32")!
let size = (option("--size") ?? "1920x1080").split(separator: "x").map { Int($0)! }
let spp = Int(option("--spp") ?? "4")!
let only = option("--only").map { Set($0.split(separator: ",").map { Int($0)! }) }
let simOnly = option("--sim") != nil
let lift = Float(option("--lift") ?? "13")!
let kick = Float(option("--kick") ?? "200")!
let ringArg = Float(option("--ring") ?? "0.8")!, roughArg = Float(option("--rough") ?? "0.4")!, seedArg = Float(option("--seed") ?? "0.12")!, leanArg = Float(option("--lean") ?? "0.4")!
let grey = Float(option("--grey") ?? "0")!   // 1 the grid alone, 2 with fine billows
let box = (option("--box") ?? "9200,11800").split(separator: ",").map { Float($0)! }
let swirl = Float(option("--swirl") ?? "0.05")!
let stirArg = Float(option("--stir") ?? "0")!   // eddies of every size at the start
let churnArg = Float(option("--churn") ?? "0")!   // push of the unresolved eddies while the cloud grows
let billow = (option("--billow") ?? "1500,520").split(separator: ",").map { Float($0)! }   // size of the two sets of fine billows, metres
let shot = try JSONDecoder().decode(Shot.self, from: Data(contentsOf: URL(fileURLWithPath: args[0])))
let out = args[1]

try FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)

let device = MTLCreateSystemDefaultDevice()!, queue = device.makeCommandQueue()!
let here = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
let sourceText = try String(contentsOf: URL(fileURLWithPath: ProcessInfo.processInfo.environment["CLOUD_METAL"] ?? here.appendingPathComponent("cloud.metal").path), encoding: .utf8)
let library = try device.makeLibrary(source: sourceText, options: nil)
var pipes: [String: MTLComputePipelineState] = [:]
func pipe(_ name: String) -> MTLComputePipelineState {
  if let p = pipes[name] { return p }
  let p = try! device.makeComputePipelineState(function: library.makeFunction(name: name)!); pipes[name] = p; return p
}
typealias Dim = (Int, Int, Int)
func volume(_ n: Dim, _ format: MTLPixelFormat = .rgba16Float) -> MTLTexture {
  let d = MTLTextureDescriptor(); d.textureType = .type3D; d.pixelFormat = format
  d.width = n.0; d.height = n.1; d.depth = n.2; d.usage = [.shaderRead, .shaderWrite]; d.storageMode = .private
  return device.makeTexture(descriptor: d)!
}
func image(_ w: Int, _ h: Int, _ format: MTLPixelFormat, _ mode: MTLStorageMode = .private) -> MTLTexture {
  let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: format, width: w, height: h, mipmapped: false)
  d.usage = [.shaderRead, .shaderWrite]; d.storageMode = mode; return device.makeTexture(descriptor: d)!
}
var command = queue.makeCommandBuffer()!
func flush(wait: Bool = false) {
  command.commit(); if wait { command.waitUntilCompleted() }
  if let e = command.error { print("GPU error", e); exit(1) }
  command = queue.makeCommandBuffer()!
}
func bytes<T>(_ v: T) -> [UInt8] { withUnsafeBytes(of: v) { Array($0) } }
func run(_ name: String, _ textures: [MTLTexture], _ buffers: [[UInt8]] = [], buffer: MTLBuffer? = nil, grid: MTLTexture) {
  let e = command.makeComputeCommandEncoder()!, p = pipe(name)
  e.setComputePipelineState(p)
  for (i, t) in textures.enumerated() { e.setTexture(t, index: i) }
  for (i, b) in buffers.enumerated() { e.setBytes(b, length: b.count, index: i) }
  if let buffer { e.setBuffer(buffer, offset: 0, index: 0) }
  let flat = grid.textureType == .type2D
  e.dispatchThreads(MTLSize(width: grid.width, height: grid.height, depth: grid.depth),
    threadsPerThreadgroup: flat ? MTLSize(width: 8, height: 8, depth: 1) : MTLSize(width: 8, height: 4, depth: 4))
  e.endEncoding()
}

// ---- Gas grid. Sides are multiples of 32 cells for the pressure levels.
func cells(_ metres: Float) -> Int { Int((metres/dx/32).rounded(.up))*32 }
let n: Dim = (cells(box[0]), cells(box[1]), cells(box[0]))
var scal = volume(n), scal2 = volume(n), scal3 = volume(n)
var vel = volume(n), vel2 = volume(n), vel3 = volume(n)
var disp = volume(n), wave1 = volume(n), wave2 = volume(n), spare = volume(n)
let levels = 5
let dimsAt = (0..<levels).map { l in (n.0 >> l, n.1 >> l, n.2 >> l) }
var press = dimsAt.map { volume($0, .r32Float) }, press2 = dimsAt.map { volume($0, .r32Float) }
let rhs = dimsAt.map { volume($0, .r32Float) }, rest = dimsAt.map { volume($0, .r32Float) }
let noise = volume((192, 192, 192), .rgba16Unorm)
run("makeNoise", [noise], grid: noise)
print("grid", n, "cells", n.0*n.1*n.2/1_000_000, "M", device.currentAllocatedSize/1_000_000, "MB")

var sim = Sim(); sim.dx = dx; sim.buoyancy = lift; sim.confine = swirl
sim.kick = kick; sim.ring = ringArg; sim.rough = roughArg; sim.stir = stirArg; sim.churn = churnArg; sim.seed = seedArg; sim.lean *= leanArg
sim.origin = SIMD3(18 - Float(n.0)*dx/2, 5, -780 - Float(n.2)*dx/2)
func simBytes() -> [UInt8] {
  // Matches struct Sim in cloud.metal: float3 is followed by its own padding.
  struct Packed { var dx, dt, tau, buoyancy: Float; var origin: SIMD3<Float>; var confine, radius, seed, skin, dustRate: Float; var reset, step: UInt32; var lean: SIMD2<Float>; var kick, ring, rough, stir, churn, pad: Float }
  return bytes(Packed(dx: sim.dx, dt: sim.dt, tau: sim.tau, buoyancy: sim.buoyancy, origin: sim.origin, confine: sim.confine,
    radius: sim.radius, seed: sim.seed, skin: sim.skin, dustRate: sim.dustRate, reset: sim.reset, step: sim.step, lean: sim.lean, kick: sim.kick, ring: sim.ring, rough: sim.rough, stir: sim.stir, churn: sim.churn, pad: 0))
}
func smooth(_ a: Float, _ b: Float, _ x: Float) -> Float { let k = min(1, max(0, (x-a)/(b-a))); return k*k*(3-2*k) }

// The front is the visible surface until it breaks away near 700 m.
let growth: [(Float, Float)] = [(0.0001,31),(0.01,225),(0.05,430),(0.15,700),(0.3,830),(0.8,985),(1.6,1060)]
func ballRadius(_ t: Float) -> Float {
  if t <= growth[0].0 { return t <= 0 ? 0 : 31 }
  for i in 1..<growth.count where t < growth[i].0 {
    let (a, p) = growth[i-1], (b, q) = growth[i]; let k = (log(t)-log(a))/(log(b)-log(a))
    return exp(log(p) + (log(q)-log(p))*k)
  }
  return growth.last!.1
}
let front: [(Float, Float)] = [(0.0001,31),(0.01,225),(0.15,700),(1.8,1820),(4.6,3100),(37,15300),(120,43600)]
func shockRadius(_ t: Float) -> Float {
  if t <= 0 { return 0 }
  for i in 1..<front.count where t < front[i].0 {
    let (a, p) = front[i-1], (b, q) = front[i]
    return exp(log(p) + (log(q)-log(p))*(log(max(t, a))-log(a))/(log(b)-log(a)))
  }
  return front.last!.1
}
let release: Float = 1.6
func ignite(_ tau: Float) {
  sim.tau = tau; sim.radius = max(1, ballRadius(tau))
  run("ignite", [scal, vel, disp, wave1, wave2, noise], [simBytes()], grid: scal)
}

func pressure(count: Int = 3) {
  func relax(_ l: Int, _ count: Int) {
    for _ in 0..<count { run("relax", [press[l], rhs[l], press2[l]], [bytes(UInt32(l == 0 ? 1 : 0))], grid: press[l]); swap(&press[l], &press2[l]) }
  }
  func cycle(_ l: Int) {
    if l == levels-1 { relax(l, 40); return }
    relax(l, 3)
    run("residual", [press[l], rhs[l], rest[l]], [bytes(UInt32(l == 0 ? 1 : 0))], grid: rest[l])
    run("restrict_", [rest[l], rhs[l+1]], grid: rhs[l+1])
    run("clearVol", [press[l+1]], grid: press[l+1])
    cycle(l+1)
    run("prolong", [press[l+1], press[l], press2[l]], grid: press[l]); swap(&press[l], &press2[l])
    relax(l, 3)
  }
  run("clearVol", [press[0]], grid: press[0])
  for _ in 0..<count { cycle(0) }
}

let period = Float(option("--period") ?? "7")!   // seconds until a set of fine billows starts afresh
var born1: Float = release - period/2, born2: Float = release
func step(_ dt: Float) {
  sim.dt = dt; sim.step += 1
  run("curlOf", [vel, spare], grid: spare)
  run("forces", [vel, scal, spare, vel2, noise], [simBytes()], grid: vel2); swap(&vel, &vel2)
  run("advectFlow", [vel, vel2], [simBytes()], grid: vel2)
  run("sharpenFlow", [vel, vel2, vel3], [simBytes()], grid: vel3); swap(&vel, &vel3)
  run("divergence", [vel, rhs[0]], grid: rhs[0])
  pressure()
  run("project", [vel, press[0], vel2], grid: vel2); swap(&vel, &vel2)
  run("advectGas", [vel, scal, scal2], [simBytes()], grid: scal2)
  run("sharpenGas", [vel, scal, scal2, scal3, noise], [simBytes()], grid: scal3); swap(&scal, &scal3)
  let no = bytes(UInt32(0)), yes = bytes(UInt32(1))
  sim.tau += dt
  run("advectOrigin", [vel, disp, spare], [simBytes(), no], grid: spare); swap(&disp, &spare)
  let r1 = sim.tau - born1 > period, r2 = sim.tau - born2 > period
  if r1 { born1 = sim.tau }; if r2 { born2 = sim.tau }
  run("advectOrigin", [vel, wave1, spare], [simBytes(), r1 ? yes : no], grid: spare); swap(&wave1, &spare)
  run("advectOrigin", [vel, wave2, spare], [simBytes(), r2 ? yes : no], grid: spare); swap(&wave2, &spare)
  flush()
}
func advance(to tau: Float) {
  if tau <= release { ignite(tau); flush(); return }
  if sim.tau < release || sim.step == 0 { ignite(release) }
  let count = max(0, Int(((tau - sim.tau)/0.14).rounded(.up)))
  if count == 0 { return }
  let dt = (tau - sim.tau)/Float(count)
  for i in 0..<count { step(dt); if i % 4 == 3 { flush(wait: true) } }
}
func measured() -> (Float, Float) {
  let b = device.makeBuffer(length: 8, options: .storageModeShared)!
  memset(b.contents(), 0, 8)
  run("measure", [scal], buffer: b, grid: scal); flush(wait: true)
  let p = b.contents().bindMemory(to: UInt32.self, capacity: 2)
  return (Float(p[0])*dx + 5, Float(p[1])/4*dx)
}

func health(_ label: String) {
  let b = device.makeBuffer(length: 12, options: .storageModeShared)!; memset(b.contents(), 0, 12)
  run("divergence", [vel, spare], grid: spare); run("health", [vel, spare], buffer: b, grid: vel); flush(wait: true)
  let p = b.contents().bindMemory(to: UInt32.self, capacity: 3)
  print(String(format: "%@ tau %.2f speed %.0f m/s  divergence %.3f  broken %d", label, sim.tau, Float(p[0])/100*dx, Float(p[1])/1000, p[2]))
}
if option("--health") != nil {
  ignite(release); health("start")
  run("divergence", [vel, rhs[0]], grid: rhs[0])
  for cycles in 0..<6 {
    if cycles > 0 { pressure(count: cycles); run("project", [vel, press[0], vel2], grid: vel2) } else { run("project", [vel, press2[0], vel2], grid: vel2) }
    swap(&vel, &vel2); health("cycles \(cycles)"); swap(&vel, &vel2)
  }
  for _ in 0..<40 { step(0.14); health("step") }
  exit(0)
}
if simOnly {
  for t: Float in [2, 4, 7, 10, 14, 18, 25, 33, 42, 52, 62] {
    let from = Date(); advance(to: t); let (top, wide) = measured()
    print(String(format: "tau %5.1f top %6.0f m  radius %6.0f m  %.1f s", t, top, wide, -from.timeIntervalSinceNow))
  }
  exit(0)
}

// ---- Light and picture
let ln: Dim = (n.0/4, n.1/4, n.2/4), cn: Dim = (128, 20, 128)
let emit = volume(ln), albedo = volume(ln), source = volume(ln), cEmit = volume(cn), cSource = volume(cn)
var L = (0..<3).map { _ in volume(ln) }, L2 = (0..<3).map { _ in volume(ln) }
var C = (0..<3).map { _ in volume(cn) }, C2 = (0..<3).map { _ in volume(cn) }
for t in L + C { run("clearVol", [t], grid: t) }
let W = size[0], H = size[1]
let hdr = image(W, H, .rgba32Float, .shared)
let blur = (0..<3).map { _ in image(W/4, H/4, .rgba16Float) }, small = image(W/4, H/4, .rgba16Float)
let final = image(W, H, .rgba16Unorm, .shared)
let shrink = MPSImageBilinearScale(device: device)
let blurs = [6, 22, 80].map { MPSImageGaussianBlur(device: device, sigma: Float($0)*Float(W)/1920/4*4) }
blurs.forEach { $0.edgeMode = .clamp }

var crown: (Float, Float) = (1000, 1000)   // top and radius
func viewBytes(_ f: Frame, frame: Int, sample: Int, exposure: Float, blend: Float) -> [UInt8] {
  var v: [Float] = []
  // MSL float3 takes 16 bytes and the scalar after it starts a new slot.
  func vec(_ a: SIMD3<Float>, _ w: Float) { v += [a.x, a.y, a.z, 0, w, 0, 0, 0] }
  let yaw = Float(f.yaw), pitch = Float(f.pitch), tau = Float(f.tau)
  let forward = SIMD3(-sin(yaw)*cos(pitch), sin(pitch), -cos(yaw)*cos(pitch))
  let right = simd_normalize(simd_cross(forward, SIMD3<Float>(0,1,0))), up = simd_cross(right, forward)
  let tanY = tan(Float(f.fov) * .pi/360), tanX = tanY*Float(W)/Float(H)
  let heat = tau <= 0 ? 300 : min(7600, 7500*pow(max(tau, 0.87)/0.87, -0.25)) * (tau < 0.87 ? 0.80+0.20*smooth(0.05, 0.87, tau) : 1)
  vec(SIMD3(Float(f.position[0]), Float(f.position[1]), Float(f.position[2])), tau)
  vec(right, tanX); vec(up, tanY); vec(forward, heat); vec(sim.origin, dx)
  vec(SIMD3(18 - 64*400, 0, -780 - 64*400), 400)
  v[v.count-2] = billow[0]; v[v.count-1] = billow[1]
  func phase(_ born: Float) -> Float { let u = min(1, max(0, (tau-born)/period)); return max(0.001, 1 - abs(2*u-1)) }
  let a = phase(born1), b = phase(born2)
  v += [a/(a+b), b/(a+b), tau <= 0 ? 0 : 2450*(1 - exp(-tau/1.1)), shockRadius(tau)]
  v += [Float(f.light), exposure, grey, blend]
  var raw = v.withUnsafeBytes { Array($0) }
  raw += bytes(UInt32(frame)); raw += bytes(UInt32(sample))
  let jx = Float((Double(sample)*0.7548776662).truncatingRemainder(dividingBy: 1)) - 0.5, jy = Float((Double(sample)*0.5698402910).truncatingRemainder(dividingBy: 1)) - 0.5
  raw += bytes(SIMD2<Float>(sample == 0 ? 0 : jx, sample == 0 ? 0 : jy))
  raw += bytes(SIMD4<Float>(100, 1/Float(22), max(400, crown.0 - crown.1*0.75), crown.1*1.3))
  return raw
}

func lightPass(_ v: [UInt8]) {
  run("mediaFine", [scal, disp, wave1, wave2, noise, emit, albedo], [v], grid: emit)
  run("mediaCoarse", [noise, emit, cEmit], [v], grid: cEmit)
  let no = bytes(UInt32(0)), yes = bytes(UInt32(1))
  run("source", [emit, albedo] + L + [emit, cEmit, source], [v, no], grid: source)
  run("source", [cEmit, albedo] + C + [emit, cEmit, cSource], [v, yes], grid: cSource)
  run("gather", [source, cSource] + L + L2, [v, no], grid: source); swap(&L, &L2)
  run("gather", [source, cSource] + C + C2, [v, yes], grid: cSource); swap(&C, &C2)
}

// The lens closes for the fire and opens again as it fades.
func brightest() -> (Float, Float) {
  let count = W*H; let stride = max(1, count/40000)
  var row = [SIMD4<Float>](repeating: .zero, count: W); var all: [Float] = []
  for y in Swift.stride(from: 4, to: H, by: max(1, H/150)) {
    hdr.getBytes(&row, bytesPerRow: W*16, from: MTLRegionMake2D(0, y, W, 1), mipmapLevel: 0)
    for x in Swift.stride(from: 3, to: W, by: max(1, W/266)) { let c = row[x]; all.append(0.2126*c.x+0.7152*c.y+0.0722*c.z) }
  }
  _ = stride; all.sort()
  return (all[Int(Double(all.count)*0.996)], exp(all.map { log(max($0, 1e-4)) }.reduce(0, +)/Float(all.count)))
}
func save(_ i: Int) {
  var pixels = [UInt16](repeating: 0, count: W*H*4)
  final.getBytes(&pixels, bytesPerRow: W*8, from: MTLRegionMake2D(0, 0, W, H), mipmapLevel: 0)
  let space = CGColorSpace(name: CGColorSpace.sRGB)!
  let info = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue | CGBitmapInfo.byteOrder16Little.rawValue)
  let data = pixels.withUnsafeBytes { CFDataCreate(nil, $0.bindMemory(to: UInt8.self).baseAddress, $0.count)! }
  let cg = CGImage(width: W, height: H, bitsPerComponent: 16, bitsPerPixel: 64, bytesPerRow: W*8, space: space, bitmapInfo: info,
    provider: CGDataProvider(data: data)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
  let url = URL(fileURLWithPath: out).appendingPathComponent(String(format: "f%05d.png", i))
  let dest = CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil)!
  CGImageDestinationAddImage(dest, cg, nil); CGImageDestinationFinalize(dest)
}
var exposure: Float = -1
var ready = false
let started = Date()
for (i, f) in shot.frames.enumerated() {
  let tau = Float(f.tau)
  advance(to: tau)
  let draw = only?.contains(i) ?? true
  if draw { let c = measured(); crown = (max(300, c.0), max(300, c.1)) }
  if grey > 0 {
    if !draw { continue }
    let v0 = viewBytes(f, frame: i, sample: 0, exposure: 1, blend: 0)
    run("mediaFine", [scal, disp, wave1, wave2, noise, emit, albedo], [v0], grid: emit)
    run("checkShade", [scal, spare], [v0], grid: spare); flush(wait: true)
    for s in 0..<spp {
      run("checkPicture", [scal, disp, wave1, wave2, noise, emit, spare, hdr], [viewBytes(f, frame: i, sample: s, exposure: 1, blend: 0)], grid: hdr); flush(wait: true)
    }
    run("checkDevelop", [hdr, final], grid: final); flush(wait: true); save(i)
    print("grey", i, "tau", tau, "top", crown, Int(-started.timeIntervalSinceNow), "s"); fflush(stdout); continue
  }
  // Frames that are only passed through still carry the light forward.
  let bounces = !ready || (draw && only != nil) ? 14 : draw ? 2 : 0
  for k in 0..<bounces {
    lightPass(viewBytes(f, frame: i*2+k, sample: 0, exposure: 1, blend: !ready && k == 0 ? 1 : bounces > 2 ? 0.45 : 0.40)); flush(wait: true); ready = true
  }
  if !draw { continue }
  for s in 0..<spp {
    let v = viewBytes(f, frame: i, sample: s, exposure: 1, blend: 0)
    // Bands keep each command short, so the desktop stays responsive.
    run("picture", [scal, disp, wave1, wave2, noise, emit, cEmit] + L + C + [hdr], [v], grid: hdr); flush(wait: true)
  }
  let (top, mean) = brightest()
  let want = min(3.2, 3.3/pow(max(top, 0.02), 0.80))
  exposure = exposure < 0 || only != nil ? want : exp(log(exposure) + (log(want)-log(exposure))*(want < exposure ? 0.16 : 0.07))
  shrink.encode(commandBuffer: command, sourceTexture: hdr, destinationTexture: small)
  for (k, b) in blurs.enumerated() { b.encode(commandBuffer: command, sourceTexture: small, destinationTexture: blur[k]) }
  let v = viewBytes(f, frame: i, sample: 0, exposure: exposure*Float(f.open*f.fade), blend: 0)
  run("develop", [hdr] + blur + [final], [v], grid: final); flush(wait: true)
  save(i)
  if only != nil || i % 30 == 0 { print(String(format: "%d tau %.2f top %.2f mean %.4f exposure %.3f  %.0f s", i, tau, top, mean, exposure, -started.timeIntervalSinceNow)); fflush(stdout) }
}
