/** A calm stylized sea with soft waves and shallow water around each island. */
import { useFrame } from "@react-three/fiber";
import { useMemo } from "react";
import { Color, ShaderMaterial, Vector2 } from "three";
import { LAYOUT } from "../config";
import { PALETTES } from "../lib/palette";
import { useApp } from "../store";
import { rig } from "./rig";
import { shared } from "./shaders";

const MAX_ISLANDS = 8;

export function Sea() {
  const mat = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uTime: shared.uTime,
          uCurve: shared.uCurve,
          uCurveCenter: shared.uCurveCenter,
          uMotion: shared.uMotion,
          uShallow: { value: new Color() },
          uDeep: { value: new Color() },
          uIslands: { value: Array.from({ length: MAX_ISLANDS }, () => new Vector2(1e6, 1e6)) },
          uRadius: { value: LAYOUT.worldRadius },
        },
        vertexShader: /* glsl */ `
          uniform float uTime; uniform float uCurve; uniform vec2 uCurveCenter; uniform float uMotion;
          varying vec2 vXZ; varying float vWave;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            float w = uMotion * (sin(wp.x * 0.035 + uTime * 0.8) + sin(wp.z * 0.043 - uTime * 0.6)) * 0.35;
            wp.y += w;
            vec2 d = wp.xz - uCurveCenter;
            wp.y -= uCurve * dot(d, d);
            vXZ = wp.xz; vWave = w;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uShallow; uniform vec3 uDeep; uniform vec2 uIslands[${MAX_ISLANDS}]; uniform float uRadius; uniform float uTime;
          varying vec2 vXZ; varying float vWave;
          void main() {
            float dmin = 1e9;
            for (int i = 0; i < ${MAX_ISLANDS}; i++) dmin = min(dmin, length(vXZ - uIslands[i]));
            float shallow = 1.0 - smoothstep(uRadius * 0.98, uRadius * 1.35, dmin);
            vec3 c = mix(uDeep, uShallow, shallow);
            float foam = smoothstep(0.75, 1.0, sin((dmin - uTime * 6.0) * 0.08) * 0.5 + 0.5) * (1.0 - smoothstep(uRadius * 1.0, uRadius * 1.12, dmin));
            c = mix(c, vec3(1.0), foam * 0.25 + vWave * 0.04);
            gl_FragColor = vec4(c, 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    [],
  );

  useFrame(() => {
    const st = useApp.getState();
    const pal = PALETTES[st.settings.palette];
    mat.uniforms.uShallow.value.set(pal.sea);
    mat.uniforms.uDeep.value.set(pal.seaDeep);
    const arr = mat.uniforms.uIslands.value as Vector2[];
    for (let i = 0; i < MAX_ISLANDS; i++) {
      const w = st.worlds[i];
      arr[i].set(w ? w.offset[0] : 1e6, w ? w.offset[1] : 1e6);
    }
  });

  const span = Math.max(LAYOUT.worldRadius * 12, (rig.bounds.maxX - rig.bounds.minX) * 3);
  return (
    <mesh rotation-x={-Math.PI / 2} position={[0, 0, 0]} material={mat} frustumCulled={false}>
      <planeGeometry args={[span, span, 160, 160]} />
    </mesh>
  );
}
