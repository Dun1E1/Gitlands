/**
 * Every tunable magic number of the web UI lives here (Rust-side ones are in
 * src-tauri/src/config.rs). Keep layout numbers stable: changing them changes every map.
 */

export const LAYOUT = {
  /** Radius of the root continent's layout polygon, in world units. */
  worldRadius: 500,
  /** Vertices of the root continent polygon (convex). */
  rootSides: 40,
  /** File weight: w = max(minW, sqrt(lines ?? bytes / bytesPerLine)). */
  minFileWeight: 2,
  bytesPerLine: 40,
  /** Binary files weigh a capped constant-ish amount (open question #3: lines for text, capped for binaries). */
  binaryWeightCap: 12,
  /** Directory weight = sum(children) * (1 + dirPadding): room for roads and borders. */
  dirPadding: 0.12,
  /** Fixed weight of "fog" (excluded vendor dirs shown as placeholders). */
  fogWeight: 6,
  /** Border gap between sibling regions, as a fraction of sqrt(parent area); clamped. */
  borderGapRatio: 0.032,
  borderGapMin: 0.12,
  borderGapMax: 14,
  /** Coastline noise amplitude as a fraction of the border gap (must stay < 1 for containment). */
  coastNoise: 0.45,
  /** Vertices of each region's rendered outline (fixed so outlines can morph). */
  outlinePoints: 72,
  /**
   * Every region gets at least this share of its level, so a one-file dir next to a huge
   * country stays visible and clickable (the region analogue of minFileWeight).
   */
  minSiblingShare: 0.015,
  /** Voronoi solver. */
  voronoi: {
    convergenceRatio: 0.0005,
    maxIterations: 1500,
    minWeightRatio: 0.002,
    /** Warm start keeps the previous sites unchanged if areas are within this error. */
    warmTolerance: 0.04,
  },
  /** Building placement inside a file district. */
  placement: {
    /** Share of the district covered by building slots. */
    fill: 0.5,
    /** Slot lattice jitter as a fraction of the spacing. */
    jitter: 0.22,
    /** Slot capacity grows in steps of this factor, so one new file rarely moves the others. */
    capacityStep: 1.25,
    /** Max building footprint as a fraction of slot spacing. */
    maxFootprint: 0.78,
    /** Max building footprint as a share of sqrt(district area). */
    maxBuildingShare: 0.09,
  },
} as const;

export const LOD = {
  /** A region reveals its children once it covers this share of the screen (spec: ~25%). */
  revealCoverage: 0.22,
  /** Children layout is requested a bit earlier so it's ready when revealed. */
  prefetchCoverage: 0.08,
  /** Buildings get a name sign once their footprint is this many pixels wide. */
  buildingLabelPx: 26,
  /** Max labels on screen. */
  maxLabels: 160,
  /** Hide region labels smaller than this many pixels (diagonal). */
  minRegionLabelPx: 60,
  /** Max layout levels computed eagerly on open. */
  eagerDepth: 2,
} as const;

export const WORLD = {
  /** Height of each nesting level (terraces). */
  terraceStep: 1.6,
  /** Root continent base height above the sea. */
  baseHeight: 2,
  /** Sea level. */
  seaLevel: 0,
  /** Rolling-horizon curvature strength (per world unit², scaled by distance). */
  curvature: 0.00045,
  /** Distance from the view centre (world units) inside which nothing bends. */
  curveFlatRadius: 560,
  /** Building height per sqrt(line). */
  heightPerWeight: 0.11,
  minBuildingHeight: 0.5,
  maxBuildingHeight: 9,
  /** Spacing between islands in the archipelago, and the most islands shown at once. */
  islandSpacing: 1250,
  maxIslands: 24,
  /** Radius that frames one island. */
  islandFrame: 560,
  /** Submodule islet radius and distance offshore. */
  isletRadius: 40,
  isletOffshore: 110,
} as const;

export const CAMERA = {
  /** Pitch from horizontal, degrees (spec: ~45–55°). */
  pitchDeg: 52,
  flatPitchDeg: 89.5,
  fovDeg: 40,
  /** Rotation is limited to ± this many degrees of azimuth. */
  maxAzimuthDeg: 60,
  minDistance: 4,
  maxDistanceFactor: 2.6,
  /** Fly-to: target region fills this share of the view height. */
  flyFill: 0.86,
  /** Framing several islands: they fill this share of the view. */
  boxFill: 0.92,
  flyDurationMs: 750,
  wheelZoomFactor: 0.0012,
  keyPanSpeed: 0.9,
} as const;

/** Roads, cars and walking villagers (sizes are relative to the local road width). */
export const LIFE = {
  /** Road width as a share of the border gap between sibling regions (gap noise is ≤ 0.45). */
  roadWidth: 0.5,
  /** Roads are drawn inside open regions at this depth or deeper (depth 0 has rivers). */
  minDepth: 1,
  /** Snap tolerance for road junctions, as a share of the road width. */
  snap: 0.05,
  /** One car per this many road widths of street length (before the activity factor). */
  carSpacing: 14,
  maxCarsPerRegion: 24,
  maxCars: 700,
  /** Car length and speed, in road widths (speed per second). */
  carLength: 0.85,
  carSpeed: 1.8,
  /** Lane offset from the centre line, in road widths. */
  lane: 0.22,
  /** Villagers on roads: sidewalk offset, size and walking speed in road widths. */
  sidewalk: 0.44,
  walkerSize: 0.34,
  walkSpeed: 0.35,
  /** Villagers wandering inside a region: speed in body sizes per second, pause range (s). */
  wanderSpeed: 0.9,
  pauseMin: 0.6,
  pauseMax: 2.8,
  maxVillagers: 512,
} as const;

export const ANIM = {
  growMs: 650,
  morphMs: 900,
  bobAmplitude: 0.18,
} as const;

export const HISTORY = {
  sinceDays: 30,
  maxCommits: 2000,
  timelineMax: 500,
} as const;

export const WATCH = {
  /** Coalesce bursts of fs events before re-reading status. */
  refreshDebounceMs: 60,
} as const;

/** Interiors: a file's rooms on its building's floor plan (sizes are shares of the building's size). */
export const INTERIOR = {
  /** Inside: frame a disc this share of the building's size. */
  frame: 0.78,
  /** Zoomed this close (camera distance ÷ building size) the roof comes off by itself. */
  peekDistance: 7,
  /** How far from the view's center (÷ building size) a building may be and still open. */
  peekReach: 1.2,
  openMs: 420,
  wallHeight: 0.16,
  wallThickness: 0.025,
  floorHeight: 0.02,
  roomHeight: 0.035,
} as const;
