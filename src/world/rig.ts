/**
 * Camera rig: a target on the ground, distance, limited azimuth and fixed pitch. Mutable
 * singleton (not React state) so per-frame updates don't re-render the UI.
 */
import { PerspectiveCamera, Vector3 } from "three";
import { CAMERA, LAYOUT } from "../config";
import { clamp01, easeInOutCubic } from "../lib/geometry";

const DEG = Math.PI / 180;

interface Pose {
  x: number;
  z: number;
  distance: number;
  azimuth: number;
}

export class CameraRig {
  x = 0;
  z = 0;
  distance = LAYOUT.worldRadius * 2.3;
  azimuth = 0;
  flat = false;
  reducedMotion = false;
  width = 1;
  height = 1;
  /** Bumped whenever the pose changes. */
  version = 0;
  /** World-space bounds the target is kept within. */
  bounds = { minX: -LAYOUT.worldRadius * 1.4, maxX: LAYOUT.worldRadius * 1.4, minZ: -LAYOUT.worldRadius * 1.4, maxZ: LAYOUT.worldRadius * 1.4 };
  private anim: { from: Pose; to: Pose; t0: number; dur: number; bump: number } | null = null;
  private listeners = new Set<() => void>();

  get pitch(): number {
    return (this.flat ? CAMERA.flatPitchDeg : CAMERA.pitchDeg) * DEG;
  }

  get maxDistance(): number {
    const span = Math.max(this.bounds.maxX - this.bounds.minX, this.bounds.maxZ - this.bounds.minZ);
    // In a narrow view (VS Code's Side Bar), as far as it takes to see everything.
    const all = this.fitBox((this.bounds.maxX - this.bounds.minX) / 2, (this.bounds.maxZ - this.bounds.minZ) / 2);
    return Math.max(Math.max(LAYOUT.worldRadius, span / 2) * CAMERA.maxDistanceFactor, all.distance);
  }

  get animating(): boolean {
    return this.anim !== null;
  }

  onChange(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private changed() {
    this.version++;
    for (const l of this.listeners) l();
  }

  private clampPose() {
    this.distance = Math.min(this.maxDistance, Math.max(CAMERA.minDistance, this.distance));
    const max = CAMERA.maxAzimuthDeg * DEG;
    this.azimuth = Math.max(-max, Math.min(max, this.azimuth));
    this.x = Math.min(this.bounds.maxX, Math.max(this.bounds.minX, this.x));
    this.z = Math.min(this.bounds.maxZ, Math.max(this.bounds.minZ, this.z));
  }

  /** Advance animations; returns true if the pose changed. */
  update(now: number): boolean {
    if (!this.anim) return false;
    const { from, to, t0, dur, bump } = this.anim;
    const t = dur <= 0 ? 1 : clamp01((now - t0) / dur);
    const e = easeInOutCubic(t);
    this.x = from.x + (to.x - from.x) * e;
    this.z = from.z + (to.z - from.z) * e;
    this.azimuth = from.azimuth + (to.azimuth - from.azimuth) * e;
    const logD = Math.log(from.distance) + (Math.log(to.distance) - Math.log(from.distance)) * e + bump * Math.sin(Math.PI * e);
    this.distance = Math.exp(logD);
    if (t >= 1) this.anim = null;
    this.changed();
    return true;
  }

  apply(camera: PerspectiveCamera) {
    const p = this.pitch;
    const horiz = this.distance * Math.cos(p);
    camera.position.set(this.x + horiz * Math.sin(this.azimuth), this.distance * Math.sin(p), this.z + horiz * Math.cos(this.azimuth));
    camera.up.set(0, 1, 0);
    if (this.flat) camera.up.set(-Math.sin(this.azimuth), 0, -Math.cos(this.azimuth));
    camera.lookAt(new Vector3(this.x, 0, this.z));
    camera.near = Math.max(0.05, this.distance * 0.02);
    camera.far = this.distance * 8 + 4000;
    camera.updateProjectionMatrix();
  }

  /** Distance at which a ground disc of `radius` fills CAMERA.flyFill of the view. */
  distanceFor(radius: number): number {
    return Math.max(CAMERA.minDistance, radius * this.distancePerRadius);
  }

  private get distancePerRadius(): number {
    const aspect = this.width / Math.max(1, this.height);
    return Math.max(Math.sin(this.pitch), 1 / aspect) / (CAMERA.flyFill * Math.tan((CAMERA.fovDeg * DEG) / 2));
  }

  /**
   * The nearest pose that shows a whole ground box (half-sizes, along x and z): the tilted view
   * makes the near side bigger, so it needs more room and a target pulled toward the camera.
   */
  private fitBox(halfW: number, halfH: number): { distance: number; toward: number } {
    const c = Math.abs(Math.cos(this.azimuth));
    const s = Math.abs(Math.sin(this.azimuth));
    const w = halfW * c + halfH * s;
    const h = halfW * s + halfH * c;
    const m = CAMERA.boxFill * Math.tan((CAMERA.fovDeg * DEG) / 2);
    const sin = Math.sin(this.pitch);
    const cos = Math.cos(this.pitch);
    // The far and near edges sit equally far from the middle of the view.
    const vert = (h * (sin * sin - m * m * cos * cos)) / (m * sin);
    const toward = (h * m * cos) / sin;
    // The near corners are the widest part.
    const horiz = w / ((m * this.width) / Math.max(1, this.height)) + (h - toward) * cos;
    return { distance: Math.max(CAMERA.minDistance, vert, horiz), toward };
  }

  /** Fly to frame a ground box around (x, z). */
  flyToBox(x: number, z: number, halfW: number, halfH: number, opts?: { instant?: boolean }) {
    const { distance, toward } = this.fitBox(halfW, halfH);
    this.flyTo(x + toward * Math.sin(this.azimuth), z + toward * Math.cos(this.azimuth), distance / this.distancePerRadius, opts);
  }

  /**
   * Fly to frame a disc of `radius` around (x, z). `height`: the disc is raised that far above
   * the ground (an interior's floor), so aim through it rather than at the ground below it.
   */
  flyTo(x: number, z: number, radius: number, opts: { instant?: boolean; height?: number; shiftPx?: number } = {}) {
    const h = opts.height ?? 0;
    const back = h / Math.tan(this.pitch);
    const distance = this.distanceFor(radius) + h / Math.sin(this.pitch);
    // `shiftPx`: put the spot that many pixels left of center (a panel covers the right side).
    const right = ((opts.shiftPx ?? 0) * 2 * distance * Math.tan((CAMERA.fovDeg * DEG) / 2)) / Math.max(1, this.height);
    const c = Math.cos(this.azimuth);
    const s = Math.sin(this.azimuth);
    const to: Pose = {
      // The camera sits on the +(sin az, cos az) side; aim at the ground beyond the floor.
      x: x - back * s + right * c,
      z: z - back * c - right * s,
      distance,
      azimuth: this.azimuth,
    };
    const from: Pose = { x: this.x, z: this.z, distance: this.distance, azimuth: this.azimuth };
    if (opts.instant || this.reducedMotion) {
      Object.assign(this, { x: to.x, z: to.z, distance: to.distance });
      this.anim = null;
      this.clampPose();
      this.changed();
      return;
    }
    const travel = Math.hypot(to.x - from.x, to.z - from.z);
    const bump = Math.max(0, Math.log(Math.max(1, travel / Math.max(from.distance, to.distance)))) * 0.6;
    this.anim = { from, to, t0: performance.now(), dur: CAMERA.flyDurationMs * (1 + Math.min(1, bump * 0.4)), bump };
  }

  stop() {
    this.anim = null;
  }

  /** Put the camera on a moving target right away (the tour bus); cancels any fly-to. */
  follow(x: number, z: number, distance: number) {
    this.anim = null;
    this.x = x;
    this.z = z;
    this.distance = distance;
    this.clampPose();
    this.changed();
  }

  /** Pan by a ground-space delta. */
  panBy(dx: number, dz: number) {
    this.anim = null;
    this.x += dx;
    this.z += dz;
    this.clampPose();
    this.changed();
  }

  /** Move the view by screen pixels: +dx = right, +dy = down (keyboard panning). */
  panPixels(dxPx: number, dyPx: number) {
    const worldPerPx = (2 * this.distance * Math.tan((CAMERA.fovDeg * DEG) / 2)) / Math.max(1, this.height);
    const c = Math.cos(this.azimuth);
    const s = Math.sin(this.azimuth);
    const dyWorld = (dyPx * worldPerPx) / Math.max(0.3, Math.sin(this.pitch));
    const dxWorld = dxPx * worldPerPx;
    // right = (cos a, -sin a); screen-down = toward the camera = (sin a, cos a)
    this.panBy(dxWorld * c + dyWorld * s, -dxWorld * s + dyWorld * c);
  }

  /** Zoom by `factor` keeping the ground point under the cursor fixed (if given). */
  zoom(factor: number, anchor?: { x: number; z: number }) {
    this.anim = null;
    const d0 = this.distance;
    this.distance = Math.min(this.maxDistance, Math.max(CAMERA.minDistance, d0 * factor));
    const k = 1 - this.distance / d0;
    if (anchor) {
      this.x += (anchor.x - this.x) * k;
      this.z += (anchor.z - this.z) * k;
    }
    this.clampPose();
    this.changed();
  }

  rotate(dAz: number) {
    this.anim = null;
    this.azimuth += dAz;
    this.clampPose();
    this.changed();
  }

  setFlat(flat: boolean) {
    this.flat = flat;
    if (flat) this.azimuth = 0;
    this.changed();
  }

  resize(w: number, h: number) {
    this.width = w;
    this.height = h;
    this.changed();
  }
}

export const rig = new CameraRig();

/**
 * Radius to frame a region with: its equal-area disc, but at least half the bbox's shorter
 * side so long thin regions don't land too far in.
 */
export function frameRadius(region: { area: number; bbox: { minX: number; maxX: number; minY: number; maxY: number } }): number {
  const half = Math.min(region.bbox.maxX - region.bbox.minX, region.bbox.maxY - region.bbox.minY) / 2;
  return Math.max(Math.sqrt(region.area / Math.PI), half);
}
