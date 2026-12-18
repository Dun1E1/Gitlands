declare module "d3-voronoi-map" {
  // Minimal typing for the parts Gitlands uses.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Any = any;
  export interface VoronoiMapSimulation<T> {
    weight(fn: (d: T) => number): VoronoiMapSimulation<T>;
    clip(poly: Array<[number, number]>): VoronoiMapSimulation<T>;
    convergenceRatio(r: number): VoronoiMapSimulation<T>;
    maxIterationCount(n: number): VoronoiMapSimulation<T>;
    minWeightRatio(r: number): VoronoiMapSimulation<T>;
    prng(fn: () => number): VoronoiMapSimulation<T>;
    initialPosition(fn: (d: T) => [number, number]): VoronoiMapSimulation<T>;
    initialWeight(fn: (d: T) => number): VoronoiMapSimulation<T>;
    stop(): VoronoiMapSimulation<T>;
    tick(): VoronoiMapSimulation<T>;
    state(): { ended: boolean; polygons: Any[]; iterationCount: number; convergenceRatio: number };
  }
  export function voronoiMapSimulation<T>(data: T[]): VoronoiMapSimulation<T>;
}

declare module "d3-weighted-voronoi" {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export function weightedVoronoi(): { clip(poly: Array<[number, number]>): (data: any[]) => any[] };
}
