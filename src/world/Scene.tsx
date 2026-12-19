import { Canvas } from "@react-three/fiber";
import { useState } from "react";
import { CAMERA } from "../config";
import { PALETTES } from "../lib/palette";
import { useApp } from "../store";
import { Buildings } from "./Buildings";
import { Controls } from "./Controls";
import { Extras } from "./Extras";
import { Interior } from "./Interior";
import { FrameDriver } from "./FrameDriver";
import { Labels } from "./Labels";
import { Quality, useAntialias } from "./Quality";
import { NotePins } from "./NotePins";
import { PullPins } from "./PullPins";
import { TourBus } from "./TourBus";
import { Routes } from "./TradeRoutes";
import { Sea } from "./Sea";
import { Terrain } from "./Terrain";
import { Traffic } from "./Traffic";

export function Scene() {
  const [overlay, setOverlay] = useState<HTMLDivElement | null>(null);
  const palette = useApp((s) => s.settings.palette);
  const sky = PALETTES[palette].sky;
  // Anti-aliasing is fixed when the GL context is made: "smooth" makes a new one without it.
  const graphics = useApp((s) => s.settings.graphics);
  const autoAa = useAntialias((s) => s.on);
  const aa = graphics === "sharp" || (graphics === "auto" && autoAa);
  return (
    <div className="scene">
      <Canvas
        key={aa ? "aa" : "no-aa"}
        frameloop="never"
        dpr={1}
        gl={{ antialias: aa, powerPreference: "high-performance", preserveDrawingBuffer: false }}
        camera={{ fov: CAMERA.fovDeg, near: 0.1, far: 10000, position: [0, 800, 800] }}
        onCreated={(state) => {
          state.gl.setClearColor(sky);
          const dbg = (window as { __gitlands?: Record<string, unknown> }).__gitlands;
          if (dbg) dbg.three = state;
        }}
      >
        <color attach="background" args={[sky]} />
        <fog attach="fog" args={[sky, 2500, 9000]} />
        <hemisphereLight args={["#fff8ee", "#9ab8a0", 1.6]} />
        <directionalLight position={[300, 600, 200]} intensity={1.7} color="#fff2dc" />
        <Quality />
        <FrameDriver />
        <Sea />
        <Terrain />
        <Buildings />
        <Interior container={overlay} />
        <Extras />
        <Traffic />
        <Routes />
        <TourBus />
        <Controls />
        <Labels container={overlay} />
        <NotePins container={overlay} />
        <PullPins container={overlay} />
      </Canvas>
      <div className="overlay" ref={setOverlay} />
    </div>
  );
}
