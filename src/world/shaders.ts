/**
 * Shared shader bits: "rolling horizon" curvature applied in world space to every patched
 * material, plus a morph attribute for terrain (previous → current geometry).
 */
import { DataTexture, NearestFilter, RedFormat, Vector2, type Material } from "three";
import { WORLD } from "../config";

export const shared = {
  uTime: { value: 0 },
  /** Curvature strength (0 = flat); set per frame from the zoom level. */
  uCurve: { value: 0 },
  uCurveCenter: { value: new Vector2() },
  /** 0 → 1 while the terrain morphs from aPrev to position. */
  uMix: { value: 1 },
  /** 1 = bobbing animations on, 0 = reduced motion. */
  uMotion: { value: 1 },
};

/** JS mirror of the curvature, for labels/picking: how far a point at (x, z) drops. */
export function curveDrop(x: number, z: number): number {
  const dx = x - shared.uCurveCenter.value.x;
  const dz = z - shared.uCurveCenter.value.y;
  return shared.uCurve.value * (dx * dx + dz * dz);
}

const PROJECT = /* glsl */ `
  vec4 gw_wp = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    gw_wp = instanceMatrix * gw_wp;
  #endif
  gw_wp = modelMatrix * gw_wp;
  // Bend only beyond the flat radius: big low-poly terrain faces stay planar and never
  // intersect each other, while the far sea still rolls away to a horizon.
  float gw_r = max( length( gw_wp.xz - uCurveCenter ) - ${WORLD.curveFlatRadius.toFixed(1)}, 0.0 );
  gw_wp.y -= uCurve * gw_r * gw_r;
  vec4 mvPosition = viewMatrix * gw_wp;
  gl_Position = projectionMatrix * mvPosition;
`;

export interface PatchOptions {
  morph?: boolean;
  /** Push vertices along the normal (inverted-hull outline), in object units. */
  outline?: number;
  /** Vertical bobbing by instance (status markers). */
  bob?: number;
  /** Per-material morph progress uniform (defaults to the shared one). */
  mix?: { value: number };
}

export function patchMaterial<T extends Material>(m: T, opts: PatchOptions = {}): T {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uCurve = shared.uCurve;
    shader.uniforms.uCurveCenter = shared.uCurveCenter;
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uMix = opts.mix ?? shared.uMix;
    shader.uniforms.uMotion = shared.uMotion;
    let head = "uniform float uCurve;\nuniform vec2 uCurveCenter;\nuniform float uTime;\nuniform float uMix;\nuniform float uMotion;\n";
    let begin = "#include <begin_vertex>\n";
    if (opts.morph) {
      head += "attribute vec3 aPrev;\n";
      begin += "transformed = mix( aPrev, transformed, uMix );\n";
    }
    if (opts.outline) begin += `transformed += normalize( normal ) * ${opts.outline.toFixed(4)};\n`;
    if (opts.bob) {
      begin += `
      #ifdef USE_INSTANCING
        float gw_ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
        transformed.y += uMotion * ${opts.bob.toFixed(4)} * sin( uTime * 2.4 + gw_ph );
      #endif
      `;
    }
    shader.vertexShader = head + shader.vertexShader.replace("#include <begin_vertex>", begin).replace("#include <project_vertex>", PROJECT);
  };
  m.customProgramCacheKey = () => `gl-${opts.morph ? 1 : 0}-${opts.outline ?? 0}-${opts.bob ?? 0}`;
  return m;
}

let toonRamp: DataTexture | null = null;
/** Three-step toon ramp for MeshToonMaterial. */
export function toonGradient(): DataTexture {
  if (toonRamp) return toonRamp;
  const data = new Uint8Array([110, 190, 255]);
  toonRamp = new DataTexture(data, data.length, 1, RedFormat);
  toonRamp.minFilter = NearestFilter;
  toonRamp.magFilter = NearestFilter;
  toonRamp.generateMipmaps = false;
  toonRamp.needsUpdate = true;
  return toonRamp;
}
