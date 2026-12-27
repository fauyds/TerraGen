import {
  BIOME_PRESETS,
  getZoneCenter,
  makeZoneKey,
  MUD_WATER_MARGIN,
  ZONE_BLEND_WIDTH,
  ZONE_SIZE,
} from "../data/biomes";
import {
  BiomeId,
  BiomePreset,
  BrushCircle,
  BrushPoint,
  LandformFeature,
  LandformKind,
  PuddleSite,
  RemovedObjectMask,
  RemoverTarget,
  SurfacePaintKind,
  WorldState,
  ZoneConfig,
  ZoneGridCoord,
  ZoneKey,
} from "../types/world";
import {
  fbm2D,
  hash2D,
  hashZoneSeed,
  mulberry32,
  ridgedFbm2D,
  smoothstep,
} from "./noise";

export interface PathPuddleDeflection {
  sAlong: number;
  maxRange: number;
  signedShift: number;
}

export interface ZoneMaskRect {
  cx: number;
  cz: number;
  half: number;
  feather: number;
}

export interface EvaluatedZonePath {
  id: string;
  points: BrushPoint[];
  halfWidth: number;
  cx: number;
  cz: number;
  half: number;
  feather: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function evalZoneFeatherMask(
  x: number,
  z: number,
  cx: number,
  cz: number,
  half: number,
  feather = 5.5
): number {
  const dx = Math.abs(x - cx) - (half - feather);
  const dz = Math.abs(z - cz) - (half - feather);
  if (dx >= feather || dz >= feather) return 0;
  const wx = dx <= 0 ? 1 : 1 - smoothstep(dx / feather);
  const wz = dz <= 0 ? 1 : 1 - smoothstep(dz / feather);
  return wx * wz;
}

export function evalSuppressRects(
  x: number,
  z: number,
  rects: ZoneMaskRect[]
): number {
  let maxS = 0;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (
      Math.abs(x - r.cx) >= r.half ||
      Math.abs(z - r.cz) >= r.half
    ) {
      continue;
    }
    const m = evalZoneFeatherMask(x, z, r.cx, r.cz, r.half, r.feather);
    if (m > maxS) maxS = m;
    if (maxS >= 0.999) return 1;
  }
  return maxS;
}

export interface PathDefinition {
  id: string;
  axis: "x" | "z";
  offset: number;
  slope: number;
  freq1: number;
  amp1: number;
  phase1: number;
  freq2: number;
  amp2: number;
  phase2: number;
  widthMult: number;
  deflections: PathPuddleDeflection[];
  suppressZones: ZoneMaskRect[];
}

export interface WorldBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
  width: number;
  depth: number;
}

export interface BiomeWeight {
  biome: BiomePreset;
  weight: number;
}

export interface EvaluatedBiomeRegion {
  id: string;
  biome: BiomePreset;
  circles: BrushCircle[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface EvaluatedManualPath {
  id: string;
  points: BrushPoint[];
  halfWidth: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface RiverSpineSample {
  x: number;
  z: number;
  nx: number;
  nz: number;
  arcLen: number;
  halfWidth: number;
  bankY: number;
  bedY: number;
  waterY: number;
  endFade: number;
}

export interface EvaluatedRiver {
  id: string;
  isManual: boolean;
  dominantBiome: BiomeId;
  halfWidth: number;
  depth: number;
  samples: RiverSpineSample[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface EvaluatedDrawnWater {
  id: string;
  kind: SurfacePaintKind;
  circles: BrushCircle[];
  color: string;
  depth: number;
  dominantBiome: BiomeId;
  floorY: number;
  waterY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function distToSegmentSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): { distSq: number; t: number } {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-8) {
    const dx = px - ax;
    const dz = pz - az;
    return { distSq: dx * dx + dz * dz, t: 0 };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  const cx = ax + vx * t;
  const cz = az + vz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return { distSq: dx * dx + dz * dz, t };
}

export function smoothPolyline(
  rawPoints: BrushPoint[],
  iterations = 2,
  targetSpacing = 1.6
): BrushPoint[] {
  if (rawPoints.length < 2) return rawPoints.slice();

  // Chaikin corner-cutting smoothing
  let pts = rawPoints.slice();
  for (let iter = 0; iter < iterations; iter++) {
    if (pts.length < 3) break;
    const next: BrushPoint[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      next.push({
        x: a.x * 0.75 + b.x * 0.25,
        z: a.z * 0.75 + b.z * 0.25,
      });
      next.push({
        x: a.x * 0.25 + b.x * 0.75,
        z: a.z * 0.25 + b.z * 0.75,
      });
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }

  // Uniform arc-length resampling
  const resampled: BrushPoint[] = [pts[0]];
  let accum = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    if (segLen < 1e-4) continue;
    let d = targetSpacing - accum;
    while (d <= segLen) {
      const t = d / segLen;
      resampled.push({
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
      });
      d += targetSpacing;
    }
    accum = segLen - (d - targetSpacing);
  }
  const last = pts[pts.length - 1];
  const prev = resampled[resampled.length - 1];
  if (Math.hypot(last.x - prev.x, last.z - prev.z) > 0.35) {
    resampled.push(last);
  }
  return resampled;
}

/**
 * Generates ONE unified mountain spanning each connected group of selected chunks:
 * - 1 chunk -> 1 clean mountain filling that chunk
 * - 2+ connected chunks (2x1, 2x2, 3x2, L-shape, etc.) -> 1 single grand mountain
 *   spanning all selected connected chunks together.
 */
export function generateMountainsForZones(
  zones: ZoneConfig[],
  seed: number,
  options: {
    height: number;
    roughness?: number;
    variant?: number;
  }
): LandformFeature[] {
  if (!zones || zones.length === 0) return [];

  const variant = options.variant ?? 0;
  const baseHeight = Math.max(4, Math.min(36, options.height));

  const sorted = [...zones].sort((a, b) => a.gz - b.gz || a.gx - b.gx);
  const byKey = new Map<string, ZoneConfig>();
  for (let i = 0; i < sorted.length; i++) {
    const z = sorted[i];
    byKey.set(makeZoneKey(z.gx, z.gz), z);
  }

  // Group selected chunks into 4-connected components so each connected selection
  // (whether 1 chunk, 2 chunks, or many chunks) forms ONE single unified mountain.
  const visited = new Set<string>();
  const components: ZoneConfig[][] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    const startKey = makeZoneKey(start.gx, start.gz);
    if (visited.has(startKey)) continue;
    const comp: ZoneConfig[] = [];
    const queue: ZoneConfig[] = [start];
    visited.add(startKey);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      comp.push(cur);
      const dirs: Array<[number, number]> = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (let d = 0; d < dirs.length; d++) {
        const nk = `${cur.gx + dirs[d][0]},${cur.gz + dirs[d][1]}`;
        if (!visited.has(nk) && byKey.has(nk)) {
          visited.add(nk);
          queue.push(byKey.get(nk)!);
        }
      }
    }
    components.push(comp);
  }

  const halfZone = ZONE_SIZE * 0.5;
  const out: LandformFeature[] = [];
  const ts = Date.now();

  components.forEach((comp, compIdx) => {
    let minGx = Infinity;
    let maxGx = -Infinity;
    let minGz = Infinity;
    let maxGz = -Infinity;
    for (let i = 0; i < comp.length; i++) {
      const z = comp[i];
      if (z.gx < minGx) minGx = z.gx;
      if (z.gx > maxGx) maxGx = z.gx;
      if (z.gz < minGz) minGz = z.gz;
      if (z.gz > maxGz) maxGz = z.gz;
    }

    const cols = maxGx - minGx + 1;
    const rows = maxGz - minGz + 1;
    const isRect = comp.length === cols * rows;

    const minWX = minGx * ZONE_SIZE - halfZone;
    const maxWX = maxGx * ZONE_SIZE + halfZone;
    const minWZ = minGz * ZONE_SIZE - halfZone;
    const maxWZ = maxGz * ZONE_SIZE + halfZone;
    const spanX = maxWX - minWX;
    const spanZ = maxWZ - minWZ;

    const rng = mulberry32(
      hashZoneSeed(
        seed,
        minGx,
        minGz,
        9403 + variant * 197 + compIdx * 41 + comp.length * 17
      )
    );

    if (isRect) {
      // Single unified elliptical mountain spanning 1 chunk, 2x1, 1x2, 2x2, 3x2, etc.
      const jitterX = (rng() - 0.5) * Math.min(7.5, spanX * 0.08);
      const jitterZ = (rng() - 0.5) * Math.min(7.5, spanZ * 0.08);
      const cx = (minWX + maxWX) * 0.5 + jitterX;
      const cz = (minWZ + maxWZ) * 0.5 + jitterZ;
      const rx = spanX * (0.455 + rng() * 0.028);
      const rz = spanZ * (0.455 + rng() * 0.028);

      out.push({
        id: `gen_mtn_${ts}_${variant}_c${compIdx}`,
        kind: "mountain",
        height: baseHeight,
        craterDepth: 0,
        roughness: 0,
        fillLevel: 0,
        circles: [{ x: cx, z: cz, radius: Math.max(rx, rz), rx, rz }],
      });
    } else {
      // Non-rectangular connected selection (L-shape, T-shape, etc.):
      // ONE single summit placed on the chunk nearest the component centroid,
      // sweeping smoothly across every selected chunk in the shape.
      let avgX = 0;
      let avgZ = 0;
      for (let i = 0; i < comp.length; i++) {
        const zc = getZoneCenter(comp[i].gx, comp[i].gz);
        avgX += zc.x;
        avgZ += zc.z;
      }
      avgX /= comp.length;
      avgZ /= comp.length;

      let hubZone = comp[0];
      let bestDist = Infinity;
      for (let i = 0; i < comp.length; i++) {
        const zc = getZoneCenter(comp[i].gx, comp[i].gz);
        const d = Math.hypot(zc.x - avgX, zc.z - avgZ);
        if (d < bestDist) {
          bestDist = d;
          hubZone = comp[i];
        }
      }

      const hubCenter = getZoneCenter(hubZone.gx, hubZone.gz);
      const sumX = hubCenter.x + (rng() - 0.5) * 6.0;
      const sumZ = hubCenter.z + (rng() - 0.5) * 6.0;

      let maxSpan = ZONE_SIZE * 0.55;
      const circles: BrushCircle[] = [];
      for (let i = 0; i < comp.length; i++) {
        const zc = getZoneCenter(comp[i].gx, comp[i].gz);
        const r = 34.0;
        circles.push({ x: zc.x, z: zc.z, radius: r });
        const reach = Math.hypot(zc.x - sumX, zc.z - sumZ) + r * 0.85;
        if (reach > maxSpan) maxSpan = reach;
      }

      out.push({
        id: `gen_mtn_${ts}_${variant}_c${compIdx}`,
        kind: "mountain",
        height: baseHeight,
        craterDepth: 0,
        roughness: 0,
        fillLevel: 0,
        circles,
        summit: { x: sumX, z: sumZ, maxSpan },
      });
    }
  });

  return out;
}

export interface LandformCraterPool {
  x: number;
  z: number;
  craterR: number;
  poolR: number;
  poolY: number;
  rimY: number;
  kind: "volcano" | "mud_volcano";
  dominantBiome: BiomeId;
  fillLevel: number;
}

export interface EvaluatedLandform {
  id: string;
  kind: LandformKind;
  height: number;
  craterDepth: number;
  roughness: number;
  fillLevel: number;
  circles: BrushCircle[];
  summit?: { x: number; z: number; maxSpan: number };
  craterCenters: Array<{ x: number; z: number; radius: number }>;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface LandformVisualSample {
  mountainW: number;
  mountainElevNorm: number;
  volcanoW: number;
  volcanoInner: number;
  mudVolcanoW: number;
  mudVolcanoInner: number;
}

interface MountainRampStep {
  startAngle: number;
  angSpan: number;
  dir: 1 | -1;
}

interface MountainRampAnchor {
  x: number;
  z: number;
  radius: number;
  steps: MountainRampStep[];
}

interface MountainLevelMeta {
  baseE: number;
  widthMult: number;
  undulAmp: number;
  undulFreq: number;
  undulSeed: number;
  minGap: number;
}

interface MountainClusterInfo {
  landformIndices: number[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  peakHeight: number;
  levels: MountainLevelMeta[];
  rampAnchors: MountainRampAnchor[];
}

export class TerrainEvaluator {
  public readonly state: WorldState;
  public readonly activeZones: ZoneConfig[];
  public readonly bounds: WorldBounds;
  public readonly biomeRegions: EvaluatedBiomeRegion[];
  public readonly manualPaths: EvaluatedManualPath[];
  public readonly evaluatedRivers: EvaluatedRiver[];
  public readonly drawnWaters: EvaluatedDrawnWater[];
  public readonly evaluatedLandforms: EvaluatedLandform[];
  public readonly landformCraters: LandformCraterPool[];
  public readonly puddleSites: PuddleSite[];
  public readonly allPuddleFootprints: Array<{
    x: number;
    z: number;
    baseCraterR: number;
  }>;
  public readonly pathDefs: PathDefinition[];
  public readonly zonePaths: EvaluatedZonePath[];

  private hasCustomZoneTerrain = false;
  private pathRemovalMasks: RemovedObjectMask[] = [];
  private riverRemovalMasks: RemovedObjectMask[] = [];
  private mountainLandforms: EvaluatedLandform[] = [];
  private mountainClusters: MountainClusterInfo[] = [];
  private sculptNx = 0;
  private sculptNz = 0;
  private sculptCellSize = 1.5;
  private sculptOriginX = 0;
  private sculptOriginZ = 0;
  private sculptDelta: Float32Array | null = null;

  constructor(state: WorldState) {
    this.state = state;
    const allRemoved = state.removedObjects ?? [];
    this.pathRemovalMasks = allRemoved.filter(
      (m) => m.target === "path" || m.target === "all"
    );
    this.riverRemovalMasks = allRemoved.filter(
      (m) => m.target === "river" || m.target === "all"
    );
    this.activeZones = Object.values(state.zones).sort(
      (a, b) => a.gz - b.gz || a.gx - b.gx
    );
    this.hasCustomZoneTerrain = this.activeZones.some(
      (z) => z.terrainRelief !== undefined || z.groundDetail !== undefined
    );
    this.bounds = this.computeBounds();
    this.biomeRegions = this.buildBiomeRegions();
    this.manualPaths = this.buildManualPaths();
    this.evaluatedLandforms = this.buildEvaluatedLandforms();
    this.mountainLandforms = this.evaluatedLandforms.filter(
      (f) => f.kind === "mountain"
    );
    this.mountainClusters = this.buildMountainClusters();
    this.landformCraters = this.buildLandformCraters();
    this.drawnWaters = this.buildDrawnWaters();
    this.evaluatedRivers = this.buildAllRivers();
    const computedPuddles = this.computeMudPuddleSites();
    this.puddleSites = computedPuddles.sites;
    this.allPuddleFootprints = computedPuddles.footprints;
    const computedPaths = this.computePathDefinitions();
    this.pathDefs = computedPaths.globalDefs;
    this.zonePaths = computedPaths.zoneLocalPaths;
    this.buildSculptGrid();
  }

  private getLayoutSeed(): number {
    return this.state.keepElementsInPlace &&
      typeof this.state.lockedLayoutSeed === "number" &&
      Number.isFinite(this.state.lockedLayoutSeed)
      ? this.state.lockedLayoutSeed
      : this.state.seed;
  }

  private computeBounds(): WorldBounds {
    let minGx = 0;
    let maxGx = 0;
    let minGz = 0;
    let maxGz = 0;
    for (let i = 0; i < this.activeZones.length; i++) {
      const z = this.activeZones[i];
      if (z.gx < minGx) minGx = z.gx;
      if (z.gx > maxGx) maxGx = z.gx;
      if (z.gz < minGz) minGz = z.gz;
      if (z.gz > maxGz) maxGz = z.gz;
    }
    const half = ZONE_SIZE * 0.5;
    const minX = minGx * ZONE_SIZE - half;
    const maxX = maxGx * ZONE_SIZE + half;
    const minZ = minGz * ZONE_SIZE - half;
    const maxZ = maxGz * ZONE_SIZE + half;
    return {
      minX,
      maxX,
      minZ,
      maxZ,
      centerX: (minX + maxX) * 0.5,
      centerZ: (minZ + maxZ) * 0.5,
      width: maxX - minX,
      depth: maxZ - minZ,
    };
  }

  private buildBiomeRegions(): EvaluatedBiomeRegion[] {
    const out: EvaluatedBiomeRegion[] = [];
    for (let i = 0; i < this.state.drawnBiomeRegions.length; i++) {
      const reg = this.state.drawnBiomeRegions[i];
      if (!reg.circles || reg.circles.length === 0) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let j = 0; j < reg.circles.length; j++) {
        const c = reg.circles[j];
        const pad = c.radius + 2.5;
        if (c.x - pad < minX) minX = c.x - pad;
        if (c.x + pad > maxX) maxX = c.x + pad;
        if (c.z - pad < minZ) minZ = c.z - pad;
        if (c.z + pad > maxZ) maxZ = c.z + pad;
      }
      out.push({
        id: reg.id,
        biome: BIOME_PRESETS[reg.biome] ?? BIOME_PRESETS.sylvan,
        circles: reg.circles,
        minX,
        maxX,
        minZ,
        maxZ,
      });
    }
    return out;
  }

  private buildManualPaths(): EvaluatedManualPath[] {
    const out: EvaluatedManualPath[] = [];
    for (let i = 0; i < this.state.manualPaths.length; i++) {
      const mp = this.state.manualPaths[i];
      if (!mp.points || mp.points.length < 2) continue;
      const pts = smoothPolyline(mp.points, 2, 1.4);
      const halfWidth = mp.width * 0.5;
      const pad = halfWidth * 2.2 + 2.0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let j = 0; j < pts.length; j++) {
        if (pts[j].x - pad < minX) minX = pts[j].x - pad;
        if (pts[j].x + pad > maxX) maxX = pts[j].x + pad;
        if (pts[j].z - pad < minZ) minZ = pts[j].z - pad;
        if (pts[j].z + pad > maxZ) maxZ = pts[j].z + pad;
      }
      out.push({ id: mp.id, points: pts, halfWidth, minX, maxX, minZ, maxZ });
    }
    return out;
  }

  public getZoneAt(x: number, z: number): ZoneConfig | null {
    const gx = Math.round(x / ZONE_SIZE);
    const gz = Math.round(z / ZONE_SIZE);
    if (gx < -3 || gx > 4 || gz < -3 || gz > 4) return null;
    const key = makeZoneKey(gx as ZoneGridCoord, gz as ZoneGridCoord);
    return this.state.zones[key] ?? null;
  }

  public getBaseZoneBiomeAt(x: number, z: number): BiomePreset {
    const exact = this.getZoneAt(x, z);
    if (exact) return BIOME_PRESETS[exact.biome];
    let best = this.activeZones[0];
    let bestD = Infinity;
    for (let i = 0; i < this.activeZones.length; i++) {
      const zn = this.activeZones[i];
      const c = getZoneCenter(zn.gx, zn.gz);
      const d = (x - c.x) * (x - c.x) + (z - c.z) * (z - c.z);
      if (d < bestD) {
        bestD = d;
        best = zn;
      }
    }
    return BIOME_PRESETS[best ? best.biome : "sylvan"];
  }

  /**
   * Smoothly blends biome weights across shared zone boundaries AND any
   * user-painted Drawn Biome Regions so terrain elevation, ground textures,
   * foliage, rocks, pools, and lilypads transition seamlessly.
   */
  public getBiomeBlendAt(x: number, z: number): BiomeWeight[] {
    const half = ZONE_SIZE * 0.5;
    const innerHalf = half - ZONE_BLEND_WIDTH * 0.5;
    const weightMap = new Map<BiomeId, number>();
    let totalW = 0;

    for (let i = 0; i < this.activeZones.length; i++) {
      const zn = this.activeZones[i];
      const cx = zn.gx * ZONE_SIZE;
      const cz = zn.gz * ZONE_SIZE;
      const dx = Math.abs(x - cx) - innerHalf;
      const dz = Math.abs(z - cz) - innerHalf;
      if (dx >= ZONE_BLEND_WIDTH || dz >= ZONE_BLEND_WIDTH) continue;

      const wx = dx <= 0 ? 1 : 1 - smoothstep(dx / ZONE_BLEND_WIDTH);
      const wz = dz <= 0 ? 1 : 1 - smoothstep(dz / ZONE_BLEND_WIDTH);
      const w = wx * wz;
      if (w > 0.0005) {
        weightMap.set(zn.biome, (weightMap.get(zn.biome) ?? 0) + w);
        totalW += w;
      }
    }

    if (totalW <= 0.0001) {
      const fb = this.getBaseZoneBiomeAt(x, z);
      weightMap.set(fb.id, 1);
      totalW = 1;
    } else {
      const inv = 1 / totalW;
      weightMap.forEach((v, k) => weightMap.set(k, v * inv));
    }

    // Apply user-transformed Drawn Biome Regions in paint order
    for (let rIdx = 0; rIdx < this.biomeRegions.length; rIdx++) {
      const reg = this.biomeRegions[rIdx];
      if (x < reg.minX || x > reg.maxX || z < reg.minZ || z > reg.maxZ) continue;

      let bestMask = 0;
      for (let cIdx = 0; cIdx < reg.circles.length; cIdx++) {
        const c = reg.circles[cIdx];
        const dx = x - c.x;
        const dz = z - c.z;
        const outerR = c.radius + 1.8;
        if (Math.abs(dx) >= outerR || Math.abs(dz) >= outerR) continue;
        const d = Math.hypot(dx, dz);
        if (d < outerR) {
          const feather = Math.max(1.8, c.radius * 0.36);
          const innerR = Math.max(0.2, outerR - feather);
          const m =
            d <= innerR ? 1.0 : 1.0 - smoothstep((d - innerR) / feather);
          if (m > bestMask) bestMask = m;
          if (bestMask >= 0.999) break;
        }
      }

      if (bestMask > 0.001) {
        const keep = 1 - bestMask;
        weightMap.forEach((v, k) => weightMap.set(k, v * keep));
        weightMap.set(
          reg.biome.id,
          (weightMap.get(reg.biome.id) ?? 0) + bestMask
        );
      }
    }

    const result: BiomeWeight[] = [];
    weightMap.forEach((weight, id) => {
      if (weight > 0.0005) {
        result.push({ biome: BIOME_PRESETS[id], weight });
      }
    });
    return result;
  }

  public getDominantBiomeAt(x: number, z: number): BiomePreset {
    const weights = this.getBiomeBlendAt(x, z);
    let best = weights[0];
    for (let i = 1; i < weights.length; i++) {
      if (weights[i].weight > best.weight) best = weights[i];
    }
    return best ? best.biome : this.getBaseZoneBiomeAt(x, z);
  }

  public getTerrainParamsAt(
    x: number,
    z: number
  ): { relief: number; detail: number } {
    if (!this.hasCustomZoneTerrain) {
      return {
        relief: this.state.terrainRelief,
        detail: this.state.groundDetail,
      };
    }

    const half = ZONE_SIZE * 0.5;
    const innerHalf = half - ZONE_BLEND_WIDTH * 0.5;
    let totalW = 0;
    let reliefSum = 0;
    let detailSum = 0;

    for (let i = 0; i < this.activeZones.length; i++) {
      const zn = this.activeZones[i];
      const cx = zn.gx * ZONE_SIZE;
      const cz = zn.gz * ZONE_SIZE;
      const dx = Math.abs(x - cx) - innerHalf;
      const dz = Math.abs(z - cz) - innerHalf;
      if (dx >= ZONE_BLEND_WIDTH || dz >= ZONE_BLEND_WIDTH) continue;

      const wx = dx <= 0 ? 1 : 1 - smoothstep(dx / ZONE_BLEND_WIDTH);
      const wz = dz <= 0 ? 1 : 1 - smoothstep(dz / ZONE_BLEND_WIDTH);
      const w = wx * wz;
      if (w > 0.0005) {
        reliefSum += (zn.terrainRelief ?? this.state.terrainRelief) * w;
        detailSum += (zn.groundDetail ?? this.state.groundDetail) * w;
        totalW += w;
      }
    }

    if (totalW <= 0.0001) {
      const exact = this.getZoneAt(x, z);
      if (exact) {
        return {
          relief: exact.terrainRelief ?? this.state.terrainRelief,
          detail: exact.groundDetail ?? this.state.groundDetail,
        };
      }
      let best = this.activeZones[0];
      let bestD = Infinity;
      for (let i = 0; i < this.activeZones.length; i++) {
        const zn = this.activeZones[i];
        const c = getZoneCenter(zn.gx, zn.gz);
        const d = (x - c.x) * (x - c.x) + (z - c.z) * (z - c.z);
        if (d < bestD) {
          bestD = d;
          best = zn;
        }
      }
      return {
        relief: best?.terrainRelief ?? this.state.terrainRelief,
        detail: best?.groundDetail ?? this.state.groundDetail,
      };
    }

    const inv = 1 / totalW;
    return {
      relief: reliefSum * inv,
      detail: detailSum * inv,
    };
  }

  private computeRawBaseTerrainHeight(x: number, z: number): number {
    const { relief, detail } = this.getTerrainParamsAt(x, z);
    const weights = this.getBiomeBlendAt(x, z);

    let reliefMult = 0;
    let ridgeWeight = 0;
    let duneWeight = 0;
    let strataWeight = 0;
    let elevOffset = 0;
    for (let i = 0; i < weights.length; i++) {
      const b = weights[i].biome;
      const w = weights[i].weight;
      reliefMult += b.reliefMult * w;
      ridgeWeight += b.ridgeWeight * w;
      duneWeight += b.duneWeight * w;
      strataWeight += b.strataWeight * w;
      elevOffset += b.elevationOffset * w;
    }

    const broad =
      fbm2D(x * 0.026, z * 0.026, this.state.seed + 17, 4) *
      3.05 *
      relief *
      reliefMult;
    const ridge =
      ridgeWeight > 0.001
        ? (ridgedFbm2D(x * 0.032, z * 0.032, this.state.seed + 149, 3) - 0.35) *
          4.2 *
          ridgeWeight *
          relief
        : 0;

    let dunes = 0;
    if (duneWeight > 0.001) {
      const warp =
        fbm2D(x * 0.035, z * 0.035, this.state.seed + 223, 2) * 3.8;
      const phase = x * 0.13 + z * 0.075 + warp;
      const crest = 1.0 - Math.abs(Math.sin(phase));
      const secondaryWave =
        Math.sin(x * 0.055 - z * 0.09 + warp * 0.6) * 0.45;
      dunes =
        (Math.pow(crest, 1.65) * 2.55 - 0.85 + secondaryWave) *
        duneWeight *
        relief;
    }

    const micro =
      fbm2D(x * 0.14, z * 0.14, this.state.seed + 83, 3) *
      0.5 *
      detail *
      relief *
      (0.75 + 0.25 * reliefMult);

    // Anchor radial clearing/bowl to fixed world origin (0,0) with a soft cap
    // so expanding terrain zones never shifts existing terrain elevations.
    const distCenter = Math.hypot(x, z);
    const bowl =
      Math.min(0.65, Math.max(0, (distCenter - 18) * 0.018)) *
      relief *
      Math.min(1.2, reliefMult);

    let h =
      broad +
      ridge +
      dunes +
      micro +
      bowl +
      elevOffset * Math.min(1.3, 0.35 + relief * 0.65);

    if (strataWeight > 0.01 && relief > 0.05) {
      const stepH = 1.45;
      const scaled = h / stepH;
      const stepped =
        Math.floor(scaled) +
        smoothstep(
          Math.max(0, Math.min(1, (scaled - Math.floor(scaled)) * 1.45 - 0.2))
        );
      h =
        h * (1 - strataWeight * 0.42) + stepped * stepH * (strataWeight * 0.42);
    }

    return h;
  }

  private buildSculptGrid(): void {
    const strokes = this.state.sculptStrokes;
    if (!strokes || strokes.length === 0) {
      this.sculptDelta = null;
      return;
    }

    // Compute tight union bounding box across all sculpt strokes
    let unionMinX = Infinity;
    let unionMaxX = -Infinity;
    let unionMinZ = Infinity;
    let unionMaxZ = -Infinity;
    for (let sIdx = 0; sIdx < strokes.length; sIdx++) {
      const circles = strokes[sIdx].circles;
      if (!circles) continue;
      for (let cIdx = 0; cIdx < circles.length; cIdx++) {
        const c = circles[cIdx];
        if (c.x - c.radius < unionMinX) unionMinX = c.x - c.radius;
        if (c.x + c.radius > unionMaxX) unionMaxX = c.x + c.radius;
        if (c.z - c.radius < unionMinZ) unionMinZ = c.z - c.radius;
        if (c.z + c.radius > unionMaxZ) unionMaxZ = c.z + c.radius;
      }
    }
    if (!Number.isFinite(unionMinX) || !Number.isFinite(unionMaxX)) {
      this.sculptDelta = null;
      return;
    }

    // World-aligned 0.8m cell (exact divisor of ZONE_SIZE = 64 -> 80 cells/zone)
    // for crisp sculpting inside small pools/puddles without shifting across zone edits.
    const cell = 0.8;
    const pad = cell * 3;
    const gridMinX = Math.max(
      this.bounds.minX,
      Math.floor((unionMinX - pad) / cell) * cell
    );
    const gridMaxX = Math.min(
      this.bounds.maxX,
      Math.ceil((unionMaxX + pad) / cell) * cell
    );
    const gridMinZ = Math.max(
      this.bounds.minZ,
      Math.floor((unionMinZ - pad) / cell) * cell
    );
    const gridMaxZ = Math.min(
      this.bounds.maxZ,
      Math.ceil((unionMaxZ + pad) / cell) * cell
    );

    this.sculptCellSize = cell;
    this.sculptOriginX = gridMinX;
    this.sculptOriginZ = gridMinZ;
    const nx = Math.max(2, Math.round((gridMaxX - gridMinX) / cell) + 1);
    const nz = Math.max(2, Math.round((gridMaxZ - gridMinZ) / cell) + 1);
    this.sculptNx = nx;
    this.sculptNz = nz;

    const totalCells = nx * nz;
    const baseSamples = new Float32Array(totalCells);
    const delta = new Float32Array(totalCells);

    for (let iz = 0; iz < nz; iz++) {
      const z = this.sculptOriginZ + iz * cell;
      for (let ix = 0; ix < nx; ix++) {
        const x = this.sculptOriginX + ix * cell;
        baseSamples[iz * nx + ix] = this.getUnsculptedTerrainHeight(x, z);
      }
    }

    const strokeWeights = new Float32Array(totalCells);
    const smoothTmp = new Float32Array(totalCells);

    for (let sIdx = 0; sIdx < strokes.length; sIdx++) {
      const st = strokes[sIdx];
      if (!st.circles || st.circles.length === 0) continue;

      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let cIdx = 0; cIdx < st.circles.length; cIdx++) {
        const c = st.circles[cIdx];
        if (c.x - c.radius < minX) minX = c.x - c.radius;
        if (c.x + c.radius > maxX) maxX = c.x + c.radius;
        if (c.z - c.radius < minZ) minZ = c.z - c.radius;
        if (c.z + c.radius > maxZ) maxZ = c.z + c.radius;
      }

      const ix0 = Math.max(0, Math.floor((minX - this.sculptOriginX) / cell));
      const ix1 = Math.min(nx - 1, Math.ceil((maxX - this.sculptOriginX) / cell));
      const iz0 = Math.max(0, Math.floor((minZ - this.sculptOriginZ) / cell));
      const iz1 = Math.min(nz - 1, Math.ceil((maxZ - this.sculptOriginZ) / cell));

      for (let iz = iz0; iz <= iz1; iz++) {
        const z = this.sculptOriginZ + iz * cell;
        const row = iz * nx;
        for (let ix = ix0; ix <= ix1; ix++) {
          const x = this.sculptOriginX + ix * cell;
          let maxW = 0;
          for (let cIdx = 0; cIdx < st.circles.length; cIdx++) {
            const c = st.circles[cIdx];
            const d = Math.hypot(x - c.x, z - c.z);
            if (d < c.radius) {
              const w = 1.0 - smoothstep(d / Math.max(0.2, c.radius));
              if (w > maxW) maxW = w;
            }
          }
          strokeWeights[row + ix] = maxW;
        }
      }

      if (st.op === "raise" || st.op === "lower") {
        const sign = st.op === "raise" ? 1 : -1;
        const amp = st.strength * 2.2 * sign;
        for (let iz = iz0; iz <= iz1; iz++) {
          const row = iz * nx;
          for (let ix = ix0; ix <= ix1; ix++) {
            const w = strokeWeights[row + ix];
            if (w > 0.001) {
              delta[row + ix] += w * amp;
            }
          }
        }
      } else if (st.op === "flatten") {
        const blendScale = Math.min(0.95, st.strength * 0.85);
        for (let iz = iz0; iz <= iz1; iz++) {
          const row = iz * nx;
          for (let ix = ix0; ix <= ix1; ix++) {
            const idx = row + ix;
            const w = strokeWeights[idx];
            if (w > 0.001) {
              const desiredDelta = st.targetY - baseSamples[idx];
              const alpha = Math.min(0.96, w * blendScale);
              delta[idx] = delta[idx] * (1 - alpha) + desiredDelta * alpha;
            }
          }
        }
      } else if (st.op === "smooth") {
        const blendScale = Math.min(0.92, st.strength * 0.72);
        for (let pass = 0; pass < 2; pass++) {
          for (let iz = iz0; iz <= iz1; iz++) {
            const row = iz * nx;
            for (let ix = ix0; ix <= ix1; ix++) {
              const idx = row + ix;
              smoothTmp[idx] = baseSamples[idx] + delta[idx];
            }
          }
          for (let iz = Math.max(1, iz0); iz <= Math.min(nz - 2, iz1); iz++) {
            const row = iz * nx;
            for (let ix = Math.max(1, ix0); ix <= Math.min(nx - 2, ix1); ix++) {
              const idx = row + ix;
              const w = strokeWeights[idx];
              if (w <= 0.001) continue;
              const avg =
                (smoothTmp[idx] * 2 +
                  smoothTmp[idx - 1] +
                  smoothTmp[idx + 1] +
                  smoothTmp[idx - nx] +
                  smoothTmp[idx + nx] +
                  smoothTmp[idx - nx - 1] * 0.5 +
                  smoothTmp[idx - nx + 1] * 0.5 +
                  smoothTmp[idx + nx - 1] * 0.5 +
                  smoothTmp[idx + nx + 1] * 0.5) /
                8.0;
              const alpha = Math.min(0.92, w * blendScale);
              const nextH = smoothTmp[idx] * (1 - alpha) + avg * alpha;
              delta[idx] = nextH - baseSamples[idx];
            }
          }
        }
      } else if (st.op === "noise") {
        const amp = st.strength * 1.85;
        for (let iz = iz0; iz <= iz1; iz++) {
          const z = this.sculptOriginZ + iz * cell;
          const row = iz * nx;
          for (let ix = ix0; ix <= ix1; ix++) {
            const idx = row + ix;
            const w = strokeWeights[idx];
            if (w > 0.001) {
              const x = this.sculptOriginX + ix * cell;
              const n = fbm2D(
                x * 0.16,
                z * 0.16,
                this.state.seed + 509 + sIdx * 37,
                3
              );
              delta[idx] += w * n * amp;
            }
          }
        }
      }
    }

    this.sculptDelta = delta;
  }

  private getSculptDelta(x: number, z: number): number {
    if (!this.sculptDelta) return 0;
    const fx = (x - this.sculptOriginX) / this.sculptCellSize;
    const fz = (z - this.sculptOriginZ) / this.sculptCellSize;
    if (fx < 0 || fz < 0 || fx > this.sculptNx - 1 || fz > this.sculptNz - 1) {
      return 0;
    }
    const ix = Math.max(0, Math.min(this.sculptNx - 2, Math.floor(fx)));
    const iz = Math.max(0, Math.min(this.sculptNz - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - ix));
    const tz = Math.max(0, Math.min(1, fz - iz));
    const row0 = iz * this.sculptNx;
    const row1 = (iz + 1) * this.sculptNx;
    const d00 = this.sculptDelta[row0 + ix];
    const d10 = this.sculptDelta[row0 + ix + 1];
    const d01 = this.sculptDelta[row1 + ix];
    const d11 = this.sculptDelta[row1 + ix + 1];
    const d0 = d00 + (d10 - d00) * tx;
    const d1 = d01 + (d11 - d01) * tx;
    return d0 + (d1 - d0) * tz;
  }

  private buildEvaluatedLandforms(): EvaluatedLandform[] {
    const raw: LandformFeature[] = this.state.landformFeatures ?? [];
    const out: EvaluatedLandform[] = [];
    for (let i = 0; i < raw.length; i++) {
      const f = raw[i];
      if (!f.circles || f.circles.length === 0) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      const craterCenters: Array<{ x: number; z: number; radius: number }> = [];

      for (let cIdx = 0; cIdx < f.circles.length; cIdx++) {
        const c = f.circles[cIdx];
        const rx = Math.max(2.0, c.rx ?? c.radius);
        const rz = Math.max(2.0, c.rz ?? c.radius);
        const r = Math.max(rx, rz);
        if (c.x - rx < minX) minX = c.x - rx;
        if (c.x + rx > maxX) maxX = c.x + rx;
        if (c.z - rz < minZ) minZ = c.z - rz;
        if (c.z + rz > maxZ) maxZ = c.z + rz;

        if (f.kind === "volcano" || f.kind === "mud_volcano") {
          let tooClose = false;
          for (let k = 0; k < craterCenters.length; k++) {
            const cc = craterCenters[k];
            if (
              Math.hypot(c.x - cc.x, c.z - cc.z) <
              Math.min(r, cc.radius) * 1.15
            ) {
              tooClose = true;
              break;
            }
          }
          if (!tooClose) {
            craterCenters.push({ x: c.x, z: c.z, radius: r });
          }
        }
      }

      out.push({
        id: f.id,
        kind: f.kind,
        height: Math.max(2.0, Math.min(36.0, f.height)),
        craterDepth: Math.max(0, Math.min(1, f.craterDepth)),
        roughness: Math.max(0, Math.min(1, f.roughness)),
        fillLevel: Math.max(0, Math.min(1, f.fillLevel)),
        circles: f.circles,
        summit: f.summit,
        craterCenters,
        minX,
        maxX,
        minZ,
        maxZ,
      });
    }
    return out;
  }

  private evalSingleLandform(
    f: EvaluatedLandform,
    fIdx: number,
    x: number,
    z: number
  ): { deltaH: number; normDist: number; craterNorm: number } | null {
    if (x < f.minX || x > f.maxX || z < f.minZ || z > f.maxZ) return null;

    let minNormD = Infinity;
    let smoothFootU = Infinity;
    const useSmoothUnion =
      f.kind === "mountain" && Boolean(f.summit) && f.circles.length > 1;
    for (let cIdx = 0; cIdx < f.circles.length; cIdx++) {
      const c = f.circles[cIdx];
      const rx = Math.max(2.0, c.rx ?? c.radius);
      const rz = Math.max(2.0, c.rz ?? c.radius);
      const dx = x - c.x;
      const dz = z - c.z;
      if (Math.abs(dx) >= rx || Math.abs(dz) >= rz) continue;
      const d = Math.hypot(dx / rx, dz / rz);
      if (d < minNormD) minNormD = d;
      if (useSmoothUnion) {
        if (smoothFootU === Infinity) {
          smoothFootU = d;
        } else {
          const k = 0.24;
          const h = Math.max(k - Math.abs(smoothFootU - d), 0) / k;
          smoothFootU = Math.min(smoothFootU, d) - h * h * k * 0.25;
        }
      }
    }
    if (minNormD >= 1.0) return null;

    const u = useSmoothUnion ? Math.max(0, Math.min(1, smoothFootU)) : minNormD;
    const seed = this.state.seed;

    if (f.kind === "mountain") {
      const gentleContour =
        1.0 + fbm2D(x * 0.042, z * 0.042, seed + 911 + fIdx * 31, 2) * 0.1;
      if (f.summit) {
        const uSummit = Math.min(
          1.0,
          Math.hypot(x - f.summit.x, z - f.summit.z) /
            Math.max(24, f.summit.maxSpan)
        );
        const footMask = 1.0 - smoothstep(u);
        const apron = Math.pow(footMask, 1.3);
        const spire = Math.pow(Math.max(0, 1.0 - uSummit * 1.04), 1.9) * footMask;
        const deltaH = f.height * (apron * 0.56 + spire * 0.58) * gentleContour;
        return { deltaH, normDist: uSummit, craterNorm: 1.0 };
      }
      const apron = Math.pow(1.0 - smoothstep(u), 1.35);
      const spire = Math.pow(Math.max(0, 1.0 - u * 1.08), 2.1);
      const deltaH = f.height * (apron * 0.72 + spire * 0.42) * gentleContour;
      return { deltaH, normDist: u, craterNorm: 1.0 };
    }

    const rimU = f.kind === "volcano" ? 0.27 : 0.34;
    let craterNorm = 1.0;
    for (let k = 0; k < f.craterCenters.length; k++) {
      const cc = f.craterCenters[k];
      const cr = cc.radius * rimU;
      const dc = Math.hypot(x - cc.x, z - cc.z) / Math.max(0.8, cr);
      if (dc < craterNorm) craterNorm = dc;
    }

    const outerU = Math.max(0, Math.min(1, (u - rimU) / (1.0 - rimU)));
    if (f.kind === "volcano") {
      const cone = Math.pow(1.0 - smoothstep(outerU), 1.25);
      const ribs =
        (ridgedFbm2D(x * 0.16, z * 0.16, seed + 1201 + fIdx * 41, 3) - 0.38) *
        0.24 *
        f.roughness;
      const rimWave =
        fbm2D(x * 0.22, z * 0.22, seed + 1249 + fIdx * 17, 2) *
        0.08 *
        f.roughness;
      let deltaH = f.height * Math.max(0, cone * (1.0 + ribs + rimWave));
      if (craterNorm < 1.0) {
        const bowl = Math.pow(1.0 - smoothstep(craterNorm), 1.45);
        deltaH -= bowl * f.height * (0.18 + f.craterDepth * 0.56);
      }
      return { deltaH, normDist: u, craterNorm };
    }

    // mud_volcano: broad terraced clay shield with shallower bubbling caldera
    const dome = Math.pow(1.0 - smoothstep(outerU), 0.85);
    const waveWarp =
      fbm2D(x * 0.2, z * 0.2, seed + 1409 + fIdx * 29, 2) * 2.2;
    const rings =
      Math.sin(u * Math.PI * 6.0 + waveWarp) * 0.065 * f.roughness * (1.0 - u);
    const hScale = f.height * 0.6;
    let deltaH = hScale * Math.max(0, dome + rings * dome);
    if (craterNorm < 1.0) {
      const bowl = Math.pow(1.0 - smoothstep(craterNorm), 1.25);
      deltaH -= bowl * hScale * (0.16 + f.craterDepth * 0.46);
    }
    return { deltaH, normDist: u, craterNorm };
  }

  private buildMountainClusters(): MountainClusterInfo[] {
    const mtnIndices: number[] = [];
    for (let i = 0; i < this.evaluatedLandforms.length; i++) {
      if (this.evaluatedLandforms[i].kind === "mountain") {
        mtnIndices.push(i);
      }
    }
    if (mtnIndices.length === 0) return [];

    const levelCount = Math.max(
      2,
      Math.min(5, Math.round(this.state.mountainPathLevels ?? 3))
    );

    const visited = new Set<number>();
    const clusters: MountainClusterInfo[] = [];

    for (let idx = 0; idx < mtnIndices.length; idx++) {
      const startI = mtnIndices[idx];
      if (visited.has(startI)) continue;
      const comp: number[] = [];
      const queue: number[] = [startI];
      visited.add(startI);

      while (queue.length > 0) {
        const curI = queue.shift()!;
        comp.push(curI);
        const curF = this.evaluatedLandforms[curI];
        for (let j = 0; j < mtnIndices.length; j++) {
          const candI = mtnIndices[j];
          if (visited.has(candI)) continue;
          const candF = this.evaluatedLandforms[candI];
          const overlap =
            curF.minX - 4 <= candF.maxX &&
            curF.maxX + 4 >= candF.minX &&
            curF.minZ - 4 <= candF.maxZ &&
            curF.maxZ + 4 >= candF.minZ;
          if (overlap) {
            visited.add(candI);
            queue.push(candI);
          }
        }
      }

      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      let maxBaseH = 5.0;
      for (let i = 0; i < comp.length; i++) {
        const f = this.evaluatedLandforms[comp[i]];
        if (f.minX < minX) minX = f.minX;
        if (f.maxX > maxX) maxX = f.maxX;
        if (f.minZ < minZ) minZ = f.minZ;
        if (f.maxZ > maxZ) maxZ = f.maxZ;
        if (f.height > maxBaseH) maxBaseH = f.height;
      }

      // Deterministic per-cluster RNG for organically randomized path level heights,
      // gentle contour undulations, per-level widths, and switchback ramp angles.
      const clRng = mulberry32(
        hashZoneSeed(
          this.state.seed,
          Math.round((minX + maxX) * 0.5),
          Math.round((minZ + maxZ) * 0.5),
          7331 + comp.length * 41 + levelCount * 19
        )
      );

      const bandMin = 0.13;
      const bandMax = 0.77;
      const bandSpan = bandMax - bandMin;
      const slot = bandSpan / levelCount;
      const minGap = Math.max(0.095, slot * 0.56);

      const rawBases: number[] = [];
      for (let k = 0; k < levelCount; k++) {
        const slotStart = bandMin + k * slot;
        const jittered = slotStart + (0.18 + clRng() * 0.64) * slot;
        rawBases.push(jittered);
      }
      // Enforce clean minimum vertical separation so randomized levels never collide
      for (let k = 1; k < levelCount; k++) {
        if (rawBases[k] - rawBases[k - 1] < minGap) {
          rawBases[k] = rawBases[k - 1] + minGap;
        }
      }
      if (rawBases[levelCount - 1] > 0.8) {
        const excess = rawBases[levelCount - 1] - 0.8;
        for (let k = 0; k < levelCount; k++) {
          rawBases[k] = Math.max(0.11, rawBases[k] - excess);
        }
      }

      const levels: MountainLevelMeta[] = rawBases.map((baseE, k) => {
        const prevGap = k > 0 ? baseE - rawBases[k - 1] : Math.max(0.14, baseE - 0.04);
        const nextGap =
          k < levelCount - 1
            ? rawBases[k + 1] - baseE
            : Math.max(0.14, 0.9 - baseE);
        const localGap = Math.min(prevGap, nextGap);
        return {
          baseE,
          widthMult: 0.82 + clRng() * 0.36,
          undulAmp: Math.min(localGap * 0.24, 0.02 + clRng() * 0.026),
          undulFreq: 0.036 + clRng() * 0.026,
          undulSeed:
            this.state.seed +
            4421 +
            k * 137 +
            Math.floor(clRng() * 997),
          minGap: localGap,
        };
      });

      // Pick well-spaced summit anchors inside this cluster for randomized switchback ramps
      const candidates: Array<{ x: number; z: number; radius: number; h: number }> = [];
      for (let i = 0; i < comp.length; i++) {
        const f = this.evaluatedLandforms[comp[i]];
        if (f.height < maxBaseH * 0.82) continue;
        if (f.summit) {
          candidates.push({
            x: f.summit.x,
            z: f.summit.z,
            radius: Math.max(8.0, f.summit.maxSpan * 0.65),
            h: f.height,
          });
          continue;
        }
        for (let c = 0; c < f.circles.length; c++) {
          const ci = f.circles[c];
          candidates.push({
            x: ci.x,
            z: ci.z,
            radius: Math.max(4.0, Math.min(ci.rx ?? ci.radius, ci.rz ?? ci.radius)),
            h: f.height,
          });
        }
      }
      candidates.sort((a, b) => b.h - a.h || b.radius - a.radius);
      const rampAnchors: MountainRampAnchor[] = [];
      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        let tooClose = false;
        for (let k = 0; k < rampAnchors.length; k++) {
          if (
            Math.hypot(cand.x - rampAnchors[k].x, cand.z - rampAnchors[k].z) <
            20.0
          ) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) {
          const aRng = mulberry32(
            hashZoneSeed(
              this.state.seed,
              Math.round(cand.x * 2),
              Math.round(cand.z * 2),
              6151
            )
          );
          let curAngle = aRng() * Math.PI * 2;
          const steps: MountainRampStep[] = [];
          for (let k = 0; k < levelCount; k++) {
            const dir: 1 | -1 = aRng() < 0.5 ? 1 : -1;
            const angSpan = 0.68 + aRng() * 0.6;
            steps.push({
              startAngle: curAngle,
              angSpan,
              dir,
            });
            // Advance angle organically around the peak for the next tier's switchback
            curAngle += dir * (angSpan + 0.65 + aRng() * 1.45);
          }
          rampAnchors.push({
            x: cand.x,
            z: cand.z,
            radius: cand.radius,
            steps,
          });
        }
      }

      clusters.push({
        landformIndices: comp,
        minX,
        maxX,
        minZ,
        maxZ,
        peakHeight: Math.max(5.0, maxBaseH * 1.12),
        levels,
        rampAnchors,
      });
    }

    return clusters;
  }

  private evalMountainMacroSlope(u: number): number {
    const profileAt = (uVal: number): number => {
      const ap = Math.pow(1.0 - smoothstep(uVal), 1.35);
      const sp = Math.pow(Math.max(0, 1.0 - uVal * 1.12), 2.15);
      return ap * 0.72 + sp * 0.44;
    };
    const u0 = Math.max(0, u - 0.025);
    const u1 = Math.min(1, u + 0.025);
    return Math.abs(profileAt(u0) - profileAt(u1)) / Math.max(0.01, u1 - u0);
  }

  private evalLevelElevationAt(
    meta: MountainLevelMeta,
    x: number,
    z: number
  ): number {
    const wave =
      fbm2D(x * meta.undulFreq, z * meta.undulFreq, meta.undulSeed, 2) *
      meta.undulAmp;
    return Math.max(0.09, Math.min(0.84, meta.baseE + wave));
  }

  public evalMountainTerraceAt(
    x: number,
    z: number
  ): { deltaH: number; pathMask: number } | null {
    const clusters = this.mountainClusters;
    if (clusters.length === 0) return null;

    let bestDeltaH = 0;
    let bestPathMask = 0;
    let hitAny = false;

    for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
      const cl = clusters[cIdx];
      if (x < cl.minX || x > cl.maxX || z < cl.minZ || z > cl.maxZ) continue;

      let rawH = 0;
      let winRawH = -Infinity;
      let winU = 1.0;
      let winR = 14.0;
      let winFeatH = cl.peakHeight;
      let clusterHit = false;

      for (let i = 0; i < cl.landformIndices.length; i++) {
        const fIdx = cl.landformIndices[i];
        const f = this.evaluatedLandforms[fIdx];
        const res = this.evalSingleLandform(f, fIdx, x, z);
        if (!res || res.deltaH <= 0.0001) continue;
        if (!clusterHit) {
          rawH = res.deltaH;
          clusterHit = true;
        } else {
          const effK = Math.min(2.6, Math.min(rawH, res.deltaH) * 1.5);
          if (effK > 0.001) {
            const blend = Math.max(effK - Math.abs(rawH - res.deltaH), 0) / effK;
            rawH = Math.max(rawH, res.deltaH) + blend * blend * effK * 0.25;
          } else {
            rawH = Math.max(rawH, res.deltaH);
          }
        }
        if (res.deltaH > winRawH) {
          winRawH = res.deltaH;
          winU = res.normDist;
          winFeatH = f.height;
          if (f.summit) {
            winR = Math.max(14.0, f.summit.maxSpan * 0.75);
          } else {
            let bestCircleR = 14.0;
            let bestD = Infinity;
            for (let ci = 0; ci < f.circles.length; ci++) {
              const c = f.circles[ci];
              const rx = Math.max(2.0, c.rx ?? c.radius);
              const rz = Math.max(2.0, c.rz ?? c.radius);
              const dx = x - c.x;
              const dz = z - c.z;
              const d = Math.hypot(dx / rx, dz / rz);
              if (d < bestD) {
                bestD = d;
                const grad = Math.hypot(dx / (rx * rx), dz / (rz * rz));
                bestCircleR = d > 1e-3 && grad > 1e-6 ? d / grad : Math.min(rx, rz);
              }
            }
            winR = bestCircleR;
          }
        }
      }

      if (!clusterHit || rawH <= 0.001) continue;
      hitAny = true;

      if (!this.state.mountainPathsEnabled) {
        if (rawH > bestDeltaH) bestDeltaH = rawH;
        continue;
      }

      const e = rawH / cl.peakHeight;
      if (e <= 0.015) {
        if (rawH > bestDeltaH) bestDeltaH = rawH;
        continue;
      }

      const dProfDu = this.evalMountainMacroSlope(winU);
      const gradE = Math.max(
        0.02,
        Math.min(0.15, (dProfDu * (winFeatH / cl.peakHeight)) / Math.max(4.0, winR))
      );

      const levels = cl.levels;
      const desiredPathHalfW = Math.max(
        0.9,
        Math.min(2.0, this.state.pathWidth * 0.4)
      );

      // Evaluate local undulating target height for each randomized level
      let nearestIdx = 0;
      let nearestE = this.evalLevelElevationAt(levels[0], x, z);
      let nearestDe = Math.abs(e - nearestE);
      const localLevelEs: number[] = [nearestE];
      for (let k = 1; k < levels.length; k++) {
        const lk = this.evalLevelElevationAt(levels[k], x, z);
        localLevelEs.push(lk);
        const de = Math.abs(e - lk);
        if (de < nearestDe) {
          nearestDe = de;
          nearestE = lk;
          nearestIdx = k;
        }
      }

      const winMeta = levels[nearestIdx];
      const levelStepWorld = winMeta.minGap / gradE;
      const pathHalfW = Math.min(
        desiredPathHalfW * winMeta.widthMult,
        levelStepWorld * 0.27
      );
      const terraceHalfW = Math.min(pathHalfW * 2.15, levelStepWorld * 0.46);

      let finalE = e;
      let pathMask = 0;

      // 1. Terraced horizontal-ish shelves & winding contour trails on each level
      const worldDist = nearestDe / gradE;
      if (worldDist < terraceHalfW) {
        const flatR = pathHalfW * 0.92;
        const tShelf =
          worldDist <= flatR
            ? 1.0
            : 1.0 -
              smoothstep(
                (worldDist - flatR) / Math.max(0.25, terraceHalfW - flatR)
              );
        finalE = e * (1.0 - tShelf * 0.94) + nearestE * (tShelf * 0.94);

        const pM =
          1.0 -
          smoothstep(
            (worldDist - pathHalfW * 0.58) / (pathHalfW * 0.65 + 0.25)
          );
        if (pM > pathMask) pathMask = pM;
      }

      // 2. Randomized switchback ramps climbing from Ground -> Level 1 -> Level 2 -> ...
      let anchor: MountainRampAnchor | null = null;
      let bestAnchorDist = Infinity;
      for (let a = 0; a < cl.rampAnchors.length; a++) {
        const an = cl.rampAnchors[a];
        const d = Math.hypot(x - an.x, z - an.z);
        if (d < bestAnchorDist) {
          bestAnchorDist = d;
          anchor = an;
        }
      }
      if (
        anchor &&
        bestAnchorDist > 1.2 &&
        bestAnchorDist < anchor.radius * 1.45
      ) {
        const ang = Math.atan2(z - anchor.z, x - anchor.x);
        const angPad = 0.18;

        for (let k = 0; k < levels.length; k++) {
          const ePrev = k === 0 ? 0.03 : localLevelEs[k - 1];
          const eNext = localLevelEs[k];
          if (e < ePrev - 0.12 || e > eNext + 0.12) continue;

          const step = anchor.steps[k];
          if (!step) continue;
          const rawDiff =
            ((((ang - step.startAngle) * step.dir) % (Math.PI * 2)) +
              Math.PI * 3) %
              (Math.PI * 2) -
            Math.PI;
          if (rawDiff < -angPad || rawDiff > step.angSpan + angPad) continue;

          const uAng = Math.max(0, Math.min(1, rawDiff / step.angSpan));
          const endBlend =
            rawDiff < 0
              ? 1.0 - smoothstep(-rawDiff / angPad)
              : rawDiff > step.angSpan
              ? 1.0 - smoothstep((rawDiff - step.angSpan) / angPad)
              : 1.0;
          const eRamp = ePrev + smoothstep(uAng) * (eNext - ePrev);
          const rampDist = Math.abs(e - eRamp) / gradE;
          const rampPathW = desiredPathHalfW * 0.92;
          const rampTerraceW = rampPathW * 1.95;
          if (rampDist < rampTerraceW) {
            const rShelf =
              (1.0 -
                smoothstep(
                  Math.max(
                    0,
                    (rampDist - rampPathW * 0.7) /
                      Math.max(0.25, rampTerraceW - rampPathW * 0.7)
                  )
                )) *
              endBlend;
            finalE = finalE * (1.0 - rShelf * 0.9) + eRamp * (rShelf * 0.9);
            const rPath =
              (1.0 -
                smoothstep(
                  (rampDist - rampPathW * 0.55) / (rampPathW * 0.6 + 0.25)
                )) *
              endBlend;
            if (rPath > pathMask) pathMask = rPath;
          }
        }
      }

      const footFade = smoothstep(Math.max(0, Math.min(1, (e - 0.015) / 0.06)));
      const terracedH = Math.max(0, finalE * cl.peakHeight);
      const blendedH = rawH * (1.0 - footFade) + terracedH * footFade;
      const blendedPath = pathMask * footFade;

      if (blendedH > bestDeltaH) bestDeltaH = blendedH;
      if (blendedPath > bestPathMask) bestPathMask = blendedPath;
    }

    return hitAny ? { deltaH: bestDeltaH, pathMask: bestPathMask } : null;
  }

  public getMountainPathMaskAt(x: number, z: number): number {
    if (!this.state.mountainPathsEnabled || this.mountainClusters.length === 0) {
      return 0;
    }
    const res = this.evalMountainTerraceAt(x, z);
    return res ? res.pathMask : 0;
  }

  public getMountainSuppressionAt(
    x: number,
    z: number,
    extraMargin = 0
  ): number {
    const mtns = this.mountainLandforms;
    if (mtns.length === 0) return 0;
    let minU = Infinity;
    for (let i = 0; i < mtns.length; i++) {
      const f = mtns[i];
      if (
        x < f.minX - extraMargin ||
        x > f.maxX + extraMargin ||
        z < f.minZ - extraMargin ||
        z > f.maxZ + extraMargin
      ) {
        continue;
      }
      for (let cIdx = 0; cIdx < f.circles.length; cIdx++) {
        const c = f.circles[cIdx];
        const rx = Math.max(2.0, c.rx ?? c.radius) + extraMargin;
        const rz = Math.max(2.0, c.rz ?? c.radius) + extraMargin;
        const dx = x - c.x;
        const dz = z - c.z;
        if (Math.abs(dx) >= rx || Math.abs(dz) >= rz) continue;
        const u = Math.hypot(dx / rx, dz / rz);
        if (u < minU) minU = u;
      }
    }
    if (minU >= 1.0) return 0;
    return 1.0 - smoothstep(Math.max(0, (minU - 0.76) / 0.24));
  }

  public isOnMountain(x: number, z: number, extraMargin = 0): boolean {
    return this.getMountainSuppressionAt(x, z, extraMargin) > 0.15;
  }

  public getRiverEffectiveRemovalFactor(
    x: number,
    z: number,
    isManual: boolean
  ): number {
    const rem = this.getRiverRemovalFactor(x, z);
    if (isManual || this.mountainLandforms.length === 0) return rem;
    const mtn = this.getMountainSuppressionAt(x, z, 2.2);
    return mtn > rem ? mtn : rem;
  }

  public getNonMountainBaseTerrainHeight(x: number, z: number): number {
    let lfDelta = 0;
    const list = this.evaluatedLandforms;
    if (list && list.length > 0) {
      let maxH = -Infinity;
      let hasHit = false;
      for (let i = 0; i < list.length; i++) {
        if (list[i].kind === "mountain") continue;
        const res = this.evalSingleLandform(list[i], i, x, z);
        if (!res) continue;
        if (!hasHit || res.deltaH > maxH) {
          maxH = res.deltaH;
          hasHit = true;
        }
      }
      if (hasHit) lfDelta = maxH;
    }
    return this.computeRawBaseTerrainHeight(x, z) + lfDelta;
  }

  public getLandformHeightDelta(x: number, z: number): number {
    const list = this.evaluatedLandforms;
    if (!list || list.length === 0) return 0;
    let maxH = -Infinity;
    let hasHit = false;

    if (this.mountainClusters.length > 0) {
      const mtnRes = this.evalMountainTerraceAt(x, z);
      if (mtnRes) {
        maxH = mtnRes.deltaH;
        hasHit = true;
      }
    }

    for (let i = 0; i < list.length; i++) {
      if (list[i].kind === "mountain") continue;
      const res = this.evalSingleLandform(list[i], i, x, z);
      if (!res) continue;
      if (!hasHit || res.deltaH > maxH) {
        maxH = res.deltaH;
        hasHit = true;
      }
    }
    return hasHit ? maxH : 0;
  }

  private buildLandformCraters(): LandformCraterPool[] {
    const out: LandformCraterPool[] = [];
    for (let i = 0; i < this.evaluatedLandforms.length; i++) {
      const f = this.evaluatedLandforms[i];
      if (f.kind === "mountain") continue;
      const rimU = f.kind === "volcano" ? 0.27 : 0.34;
      for (let k = 0; k < f.craterCenters.length; k++) {
        const cc = f.craterCenters[k];
        const craterR = cc.radius * rimU;
        const baseCenterH = this.computeRawBaseTerrainHeight(cc.x, cc.z);
        const floorY = baseCenterH + this.getLandformHeightDelta(cc.x, cc.z);
        let rimSum = 0;
        const samples = 8;
        for (let s = 0; s < samples; s++) {
          const ang = (s / samples) * Math.PI * 2;
          const rx = cc.x + Math.cos(ang) * craterR;
          const rz = cc.z + Math.sin(ang) * craterR;
          rimSum +=
            this.computeRawBaseTerrainHeight(rx, rz) +
            this.getLandformHeightDelta(rx, rz);
        }
        const rimY = rimSum / samples;
        const depthSpan = Math.max(0.4, rimY - floorY);
        const poolY = Math.min(
          rimY - 0.16,
          floorY + depthSpan * (0.14 + f.fillLevel * 0.72)
        );
        const poolR =
          craterR * Math.sqrt(Math.max(0.32, f.fillLevel)) * 0.9;
        out.push({
          x: cc.x,
          z: cc.z,
          craterR,
          poolR,
          poolY,
          rimY,
          kind: f.kind,
          dominantBiome: this.getDominantBiomeAt(cc.x, cc.z).id,
          fillLevel: f.fillLevel,
        });
      }
    }
    return out;
  }

  public getLandformVisualAt(
    x: number,
    z: number
  ): LandformVisualSample | null {
    const list = this.evaluatedLandforms;
    if (!list || list.length === 0) return null;
    let mountainW = 0;
    let mountainElevNorm = 0;
    let volcanoW = 0;
    let volcanoInner = 0;
    let mudVolcanoW = 0;
    let mudVolcanoInner = 0;

    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      const res = this.evalSingleLandform(f, i, x, z);
      if (!res) continue;
      const edgeMask = 1.0 - smoothstep(Math.max(0, (res.normDist - 0.12) / 0.88));
      if (f.kind === "mountain") {
        if (edgeMask > mountainW) mountainW = edgeMask;
        const eNorm = Math.max(0, Math.min(1.25, res.deltaH / Math.max(4, f.height)));
        if (eNorm > mountainElevNorm) mountainElevNorm = eNorm;
      } else if (f.kind === "volcano") {
        if (edgeMask > volcanoW) volcanoW = edgeMask;
        const inner = res.craterNorm < 1.12 ? 1.0 - smoothstep(res.craterNorm / 1.12) : 0;
        if (inner > volcanoInner) volcanoInner = inner;
      } else {
        if (edgeMask > mudVolcanoW) mudVolcanoW = edgeMask;
        const inner = res.craterNorm < 1.12 ? 1.0 - smoothstep(res.craterNorm / 1.12) : 0;
        if (inner > mudVolcanoInner) mudVolcanoInner = inner;
      }
    }

    if (mountainW <= 0.005 && volcanoW <= 0.005 && mudVolcanoW <= 0.005) {
      return null;
    }
    return {
      mountainW,
      mountainElevNorm,
      volcanoW,
      volcanoInner,
      mudVolcanoW,
      mudVolcanoInner,
    };
  }

  public isInsideLandformCrater(x: number, z: number, pad = 1.2): boolean {
    for (let i = 0; i < this.landformCraters.length; i++) {
      const c = this.landformCraters[i];
      const r = c.craterR + pad;
      const dx = x - c.x;
      const dz = z - c.z;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  public getBaseTerrainHeight(x: number, z: number): number {
    return (
      this.computeRawBaseTerrainHeight(x, z) +
      this.getLandformHeightDelta(x, z)
    );
  }

  public isObjectRemoved(
    target: RemoverTarget,
    x: number,
    z: number,
    extraRadius = 0
  ): boolean {
    const masks = this.state.removedObjects;
    if (!masks || masks.length === 0) return false;
    for (let i = 0; i < masks.length; i++) {
      const m = masks[i];
      if (m.target !== "all" && m.target !== target) continue;
      const r = m.radius + extraRadius;
      const dx = x - m.x;
      const dz = z - m.z;
      if (dx * dx + dz * dz <= r * r) {
        return true;
      }
    }
    return false;
  }

  public getPathRemovalFactor(x: number, z: number): number {
    const masks = this.pathRemovalMasks;
    if (masks.length === 0) return 0;
    let best = 0;
    for (let i = 0; i < masks.length; i++) {
      const m = masks[i];
      const outer = m.radius + 1.25;
      const dx = x - m.x;
      const dz = z - m.z;
      if (Math.abs(dx) >= outer || Math.abs(dz) >= outer) continue;
      const d = Math.hypot(dx, dz);
      if (d >= outer) continue;
      const inner = Math.max(0.2, m.radius * 0.72);
      const w =
        d <= inner ? 1.0 : 1.0 - smoothstep((d - inner) / (outer - inner));
      if (w > best) best = w;
      if (best >= 0.999) return 1;
    }
    return best;
  }

  public getRiverRemovalFactor(x: number, z: number): number {
    const masks = this.riverRemovalMasks;
    if (masks.length === 0) return 0;
    let best = 0;
    for (let i = 0; i < masks.length; i++) {
      const m = masks[i];
      const outer = m.radius + 1.6;
      const dx = x - m.x;
      const dz = z - m.z;
      if (Math.abs(dx) >= outer || Math.abs(dz) >= outer) continue;
      const d = Math.hypot(dx, dz);
      if (d >= outer) continue;
      const inner = Math.max(0.2, m.radius * 0.72);
      const w =
        d <= inner ? 1.0 : 1.0 - smoothstep((d - inner) / (outer - inner));
      if (w > best) best = w;
      if (best >= 0.999) return 1;
    }
    return best;
  }

  // ---- Drawn Water Bodies (Custom Lakes / Ponds) ----
  private buildDrawnWaters(): EvaluatedDrawnWater[] {
    const out: EvaluatedDrawnWater[] = [];
    for (let i = 0; i < this.state.drawnWaters.length; i++) {
      const dw = this.state.drawnWaters[i];
      if (!dw.circles || dw.circles.length === 0) continue;

      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      let sumX = 0;
      let sumZ = 0;

      for (let j = 0; j < dw.circles.length; j++) {
        const c = dw.circles[j];
        const pad = c.radius + 3.2;
        if (c.x - pad < minX) minX = c.x - pad;
        if (c.x + pad > maxX) maxX = c.x + pad;
        if (c.z - pad < minZ) minZ = c.z - pad;
        if (c.z + pad > maxZ) maxZ = c.z + pad;
        sumX += c.x;
        sumZ += c.z;
      }

      // Compute minimum perimeter bank height around outer shoreline of union of circles
      let minRimH = Infinity;
      for (let j = 0; j < dw.circles.length; j++) {
        const c = dw.circles[j];
        const rimR = c.radius + 1.15;
        const samples = 14;
        for (let s = 0; s < samples; s++) {
          const ang = (s / samples) * Math.PI * 2;
          const sx = c.x + Math.cos(ang) * rimR;
          const sz = c.z + Math.sin(ang) * rimR;
          // Skip interior points covered by other circles of the same lake
          let insideOther = false;
          for (let k = 0; k < dw.circles.length; k++) {
            if (k === j) continue;
            const o = dw.circles[k];
            if (Math.hypot(sx - o.x, sz - o.z) < o.radius * 0.92) {
              insideOther = true;
              break;
            }
          }
          if (insideOther) continue;
          const h = this.getBaseTerrainHeight(sx, sz);
          if (h < minRimH) minRimH = h;
        }
      }

      if (!Number.isFinite(minRimH)) {
        const c0 = dw.circles[0];
        minRimH = this.getBaseTerrainHeight(c0.x, c0.z);
      }

      const depth = Math.max(0.25, dw.depth);
      const floorY = minRimH - depth;
      const waterY = minRimH - Math.min(0.2, Math.max(0.08, depth * 0.24));
      const cx = sumX / dw.circles.length;
      const cz = sumZ / dw.circles.length;
      const domBiome = this.getDominantBiomeAt(cx, cz).id;

      out.push({
        id: dw.id,
        kind: dw.kind ?? "water",
        circles: dw.circles,
        color: dw.color,
        depth,
        dominantBiome: domBiome,
        floorY,
        waterY,
        minX,
        maxX,
        minZ,
        maxZ,
      });
    }
    return out;
  }

  public getDrawnWaterSignedDist(
    water: EvaluatedDrawnWater,
    x: number,
    z: number
  ): number {
    let minSigned = Infinity;
    for (let i = 0; i < water.circles.length; i++) {
      const c = water.circles[i];
      const d = Math.hypot(x - c.x, z - c.z) - c.radius;
      if (d < minSigned) minSigned = d;
    }
    return minSigned;
  }

  public isInDrawnWater(x: number, z: number, extraMargin = 0): boolean {
    for (let i = 0; i < this.drawnWaters.length; i++) {
      const w = this.drawnWaters[i];
      if (
        x < w.minX - extraMargin ||
        x > w.maxX + extraMargin ||
        z < w.minZ - extraMargin ||
        z > w.maxZ + extraMargin
      ) {
        continue;
      }
      if (this.getDrawnWaterSignedDist(w, x, z) < extraMargin) return true;
    }
    return false;
  }

  // ---- Procedural & Manual Contoured 3D Rivers ----
  private evaluateRiverFromPolyline(
    id: string,
    rawPoints: BrushPoint[],
    width: number,
    depth: number,
    isManual: boolean,
    trimEnds = 0
  ): EvaluatedRiver | null {
    const pts = isManual ? smoothPolyline(rawPoints, 2, 1.5) : rawPoints;
    const safeTrim = isManual ? 0 : Math.max(0, trimEnds);
    if (pts.length - safeTrim * 2 < 3) return null;

    const halfWidth = Math.max(0.8, width * 0.5);
    const n = pts.length;
    const rawBanks = new Float64Array(n);
    const normalsX = new Float64Array(n);
    const normalsZ = new Float64Array(n);
    const arcLens = new Float64Array(n);

    let accumLen = 0;
    for (let i = 0; i < n; i++) {
      const pPrev = pts[Math.max(0, i - 1)];
      const pNext = pts[Math.min(n - 1, i + 1)];
      let tx = pNext.x - pPrev.x;
      let tz = pNext.z - pPrev.z;
      const tLen = Math.hypot(tx, tz) || 1;
      tx /= tLen;
      tz /= tLen;
      const nx = -tz;
      const nz = tx;
      normalsX[i] = nx;
      normalsZ[i] = nz;

      if (i > 0) {
        accumLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      }
      arcLens[i] = accumLen;

      // Sample bank elevation on both sides + centerline so river slopes along real terrain
      // Procedural rivers stay at valley height where a mountain overlaps so approaching
      // segments never ramp uphill onto the cliff edge.
      const p = pts[i];
      const sampleBankH = (sx: number, sz: number): number =>
        !isManual && this.mountainLandforms.length > 0
          ? this.getNonMountainBaseTerrainHeight(sx, sz)
          : this.getBaseTerrainHeight(sx, sz);
      const hL = sampleBankH(
        p.x - nx * halfWidth * 1.2,
        p.z - nz * halfWidth * 1.2
      );
      const hR = sampleBankH(
        p.x + nx * halfWidth * 1.2,
        p.z + nz * halfWidth * 1.2
      );
      const hC = sampleBankH(p.x, p.z);
      rawBanks[i] = Math.min(hL, hR, hC + 0.15);
    }

    // Smooth bank elevation along spine (3 passes) so slopes flow naturally without jagged spikes
    const smoothBanks = Float64Array.from(rawBanks);
    const tmp = new Float64Array(n);
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < n; i++) {
        let sum = 0;
        let wSum = 0;
        for (let k = -2; k <= 2; k++) {
          const idx = Math.max(0, Math.min(n - 1, i + k));
          const w = k === 0 ? 0.34 : Math.abs(k) === 1 ? 0.23 : 0.1;
          sum += smoothBanks[idx] * w;
          wSum += w;
        }
        tmp[i] = sum / wSum;
      }
      smoothBanks.set(tmp);
    }

    const startIdx = safeTrim;
    const endIdx = n - 1 - safeTrim;
    const totalLen = Math.max(1, arcLens[endIdx] - arcLens[startIdx]);

    // For procedural rivers, anchor arcLen & dominantBiome to the point closest to world origin (0,0)
    // so UV phase and material selection stay identical when zones expand.
    let originRefIdx = Math.floor((startIdx + endIdx) * 0.5);
    if (!isManual) {
      let bestOriginDistSq = Infinity;
      for (let i = startIdx; i <= endIdx; i++) {
        const dSq = pts[i].x * pts[i].x + pts[i].z * pts[i].z;
        if (dSq < bestOriginDistSq) {
          bestOriginDistSq = dSq;
          originRefIdx = i;
        }
      }
    }
    const arcAnchor = isManual ? arcLens[startIdx] : arcLens[originRefIdx];

    const samples: RiverSpineSample[] = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const pad = halfWidth * 2.2 + 2.5;

    for (let i = startIdx; i <= endIdx; i++) {
      const p = pts[i];
      const bankY = smoothBanks[i];
      const waterOffset = Math.min(0.24, Math.max(0.11, depth * 0.32));
      const bedY = bankY - depth;
      const waterY = bankY - waterOffset;

      // Smoothly taper carve depth near open ends of manual rivers
      let endFade = 1.0;
      if (isManual) {
        const dStart = arcLens[i] - arcLens[startIdx];
        const dEnd = arcLens[endIdx] - arcLens[i];
        const fadeLen = Math.min(3.5, totalLen * 0.18);
        endFade =
          smoothstep(Math.min(1, dStart / Math.max(0.5, fadeLen))) *
          smoothstep(Math.min(1, dEnd / Math.max(0.5, fadeLen)));
      }

      samples.push({
        x: p.x,
        z: p.z,
        nx: normalsX[i],
        nz: normalsZ[i],
        arcLen: arcLens[i] - arcAnchor,
        halfWidth,
        bankY,
        bedY,
        waterY,
        endFade,
      });

      if (p.x - pad < minX) minX = p.x - pad;
      if (p.x + pad > maxX) maxX = p.x + pad;
      if (p.z - pad < minZ) minZ = p.z - pad;
      if (p.z + pad > maxZ) maxZ = p.z + pad;
    }

    const refPt = pts[originRefIdx];
    const dominantBiome = this.getDominantBiomeAt(refPt.x, refPt.z).id;

    return {
      id,
      isManual,
      dominantBiome,
      halfWidth,
      depth,
      samples,
      minX,
      maxX,
      minZ,
      maxZ,
    };
  }

  private separatePointsFromRivers(
    rawPoints: BrushPoint[],
    thisHalfWidth: number,
    existingRivers: EvaluatedRiver[],
    bankMargin = 2.6
  ): BrushPoint[] {
    if (existingRivers.length === 0 || rawPoints.length === 0) {
      return rawPoints;
    }

    const pts = rawPoints.map((p) => ({ x: p.x, z: p.z }));
    const edgePad = Math.max(2.0, thisHalfWidth * 1.26 + 0.5);
    const minX = this.bounds.minX + edgePad;
    const maxX = this.bounds.maxX - edgePad;
    const minZ = this.bounds.minZ + edgePad;
    const maxZ = this.bounds.maxZ - edgePad;

    // Pick a single consistent side per (this river, existing river) pair so a
    // stroke never flips across an existing river's centerline.
    const preferredSides = existingRivers.map((other) => {
      let signedSum = 0;
      const samples = other.samples;
      for (let pi = 0; pi < pts.length; pi++) {
        const p = pts[pi];
        let bestSq = Infinity;
        let bestSigned = 0;
        for (let i = 0; i < samples.length - 1; i++) {
          const a = samples[i];
          const b = samples[i + 1];
          const { distSq, t } = distToSegmentSq(p.x, p.z, a.x, a.z, b.x, b.z);
          if (distSq < bestSq) {
            bestSq = distSq;
            const cx = a.x + (b.x - a.x) * t;
            const cz = a.z + (b.z - a.z) * t;
            const nx = a.nx + (b.nx - a.nx) * t;
            const nz = a.nz + (b.nz - a.nz) * t;
            bestSigned = (p.x - cx) * nx + (p.z - cz) * nz;
          }
        }
        signedSum += bestSigned;
      }
      return signedSum < 0 ? -1 : 1;
    });

    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (let rIdx = 0; rIdx < existingRivers.length; rIdx++) {
        const other = existingRivers[rIdx];
        const minClear =
          (thisHalfWidth + other.halfWidth) * 1.26 + bankMargin;
        const sideSign = preferredSides[rIdx];
        const samples = other.samples;

        for (let pi = 0; pi < pts.length; pi++) {
          const p = pts[pi];
          let bestSq = Infinity;
          let cx = p.x;
          let cz = p.z;
          let nx = 1;
          let nz = 0;

          for (let i = 0; i < samples.length - 1; i++) {
            const a = samples[i];
            const b = samples[i + 1];
            const { distSq, t } = distToSegmentSq(p.x, p.z, a.x, a.z, b.x, b.z);
            if (distSq < bestSq) {
              bestSq = distSq;
              cx = a.x + (b.x - a.x) * t;
              cz = a.z + (b.z - a.z) * t;
              nx = a.nx + (b.nx - a.nx) * t;
              nz = a.nz + (b.nz - a.nz) * t;
            }
          }

          const dist = Math.sqrt(bestSq);
          if (dist < minClear) {
            const nLen = Math.hypot(nx, nz) || 1;
            const unx = (nx / nLen) * sideSign;
            const unz = (nz / nLen) * sideSign;
            const targetX = cx + unx * minClear;
            const targetZ = cz + unz * minClear;

            const clampedX = Math.max(minX, Math.min(maxX, targetX));
            const clampedZ = Math.max(minZ, Math.min(maxZ, targetZ));
            // If pushing to preferredSide hits the world boundary and leaves the
            // point still too close, try pushing to the opposite bank instead.
            const newDist = Math.hypot(clampedX - cx, clampedZ - cz);
            if (newDist < minClear * 0.92) {
              const altX = Math.max(minX, Math.min(maxX, cx - unx * minClear));
              const altZ = Math.max(minZ, Math.min(maxZ, cz - unz * minClear));
              if (Math.hypot(altX - cx, altZ - cz) > newDist) {
                p.x = altX;
                p.z = altZ;
                moved = true;
                continue;
              }
            }
            p.x = clampedX;
            p.z = clampedZ;
            moved = true;
          }
        }
      }
      if (!moved) break;
    }

    return pts;
  }

  private buildAllRivers(): EvaluatedRiver[] {
    const rivers: EvaluatedRiver[] = [];
    const layoutSeed = this.getLayoutSeed();
    const procCount = Math.max(0, Math.min(3, Math.round(this.state.riverCount)));
    const rng = mulberry32(layoutSeed + 8819);

    // 1. Auto-generated procedural rivers flow in strictly separated parallel
    //    corridors anchored to fixed world coordinates around origin (0,0) so
    //    expanding terrain zones continues the exact same rivers without shifting.
    const alongZ = layoutSeed % 2 === 0;
    const alongMin = alongZ ? this.bounds.minZ : this.bounds.minX;
    const alongMax = alongZ ? this.bounds.maxZ : this.bounds.maxX;

    // Fixed reference corridor span (matches the home 1x1 zone [-32, +32])
    const refPerpMin = -ZONE_SIZE * 0.5;
    const refPerpMax = ZONE_SIZE * 0.5;

    const maxHalfW = Math.max(0.8, this.state.riverWidth * 0.5);
    const edgeMargin = Math.max(4.5, maxHalfW * 1.26 + 1.5);
    const usableMin = refPerpMin + edgeMargin;
    const usableMax = refPerpMax - edgeMargin;
    const usableSpan = Math.max(6.0, usableMax - usableMin);

    // Keep full ribbon width + dry land ridge between adjacent lane borders
    const laneGap =
      procCount > 1
        ? Math.min(
            (usableSpan * 0.55) / (procCount - 1),
            maxHalfW * 2.0 * 1.26 + 3.0
          )
        : 0;
    const totalLaneSpan = Math.max(
      procCount * 2.0,
      usableSpan - laneGap * Math.max(0, procCount - 1)
    );
    const laneWidth = totalLaneSpan / Math.max(1, procCount);

    // Shuffle lane assignments deterministically per seed for natural variety
    const laneOrder = Array.from({ length: procCount }, (_, i) => i);
    for (let i = laneOrder.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = laneOrder[i];
      laneOrder[i] = laneOrder[j];
      laneOrder[j] = tmp;
    }

    // Exact 2.0m odd-integer lattice along flow axis + 6 padded samples per end
    // so bank smoothing never drifts near old borders when extending zones.
    const step = 2;
    const padSamples = 6;
    const coreStart = alongMin + 1;
    const coreEnd = alongMax - 1;

    for (let i = 0; i < procCount; i++) {
      const laneIdx = laneOrder[i];
      const laneMin = usableMin + laneIdx * (laneWidth + laneGap);
      const laneMax = laneMin + laneWidth;
      const laneCenter = (laneMin + laneMax) * 0.5;
      const laneHalf = Math.max(0.8, (laneMax - laneMin) * 0.48);

      const riverWidth = this.state.riverWidth * (i === 0 ? 1.0 : 0.85);
      const baseOffset = (rng() - 0.5) * laneHalf * 0.35;
      const slope = (rng() - 0.5) * 0.14;
      const f1 = 0.048 + rng() * 0.022;
      const a1 = Math.min(laneHalf * 0.72, 6.2 + rng() * 4.5);
      const p1 = rng() * Math.PI * 2;
      const f2 = 0.022 + rng() * 0.012;
      const a2 = Math.min(laneHalf * 0.38, 3.0 + rng() * 2.4);
      const p2 = rng() * Math.PI * 2;

      if (this.state.removedAutoRivers?.includes(i)) {
        continue;
      }

      const rawPts: BrushPoint[] = [];
      for (
        let along = coreStart - padSamples * step;
        along <= coreEnd + padSamples * step;
        along += step
      ) {
        const rawWave =
          baseOffset +
          slope * along +
          Math.sin(along * f1 + p1) * a1 +
          Math.cos(along * f2 + p2) * a2;
        // Softly compress waves inside this river's dedicated lane so curves
        // remain organic and never clip into a neighboring river corridor.
        const wave = Math.tanh(rawWave / laneHalf) * laneHalf;
        const perp = Math.max(laneMin, Math.min(laneMax, laneCenter + wave));

        if (alongZ) {
          rawPts.push({ x: perp, z: along });
        } else {
          rawPts.push({ x: along, z: perp });
        }
      }

      const ev = this.evaluateRiverFromPolyline(
        `proc_river_${i}`,
        rawPts,
        riverWidth,
        this.state.riverDepth,
        false,
        padSamples
      );
      if (ev) rivers.push(ev);
    }

    // 2. Hand-drawn manual rivers (deflected smoothly away from existing rivers
    //    so drawn waterways never enter inside another river)
    for (let i = 0; i < this.state.manualRivers.length; i++) {
      const mr = this.state.manualRivers[i];
      if (!mr.points || mr.points.length < 2) continue;
      const thisHalfW = Math.max(0.8, mr.width * 0.5);
      const separatedPts = this.separatePointsFromRivers(
        mr.points,
        thisHalfW,
        rivers,
        2.8
      );
      const ev = this.evaluateRiverFromPolyline(
        mr.id,
        separatedPts,
        mr.width,
        mr.depth,
        true
      );
      if (ev) rivers.push(ev);
    }

    return rivers;
  }

  public getNearestRiverPoint(
    river: EvaluatedRiver,
    x: number,
    z: number
  ): {
    dist: number;
    bedY: number;
    waterY: number;
    halfWidth: number;
    endFade: number;
  } | null {
    if (x < river.minX || x > river.maxX || z < river.minZ || z > river.maxZ) {
      return null;
    }
    const samples = river.samples;
    let bestDistSq = Infinity;
    let bestIdx = 0;
    let bestT = 0;

    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      const { distSq, t } = distToSegmentSq(x, z, a.x, a.z, b.x, b.z);
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestIdx = i;
        bestT = t;
      }
    }

    const a = samples[bestIdx];
    const b = samples[bestIdx + 1];
    return {
      dist: Math.sqrt(bestDistSq),
      bedY: a.bedY + (b.bedY - a.bedY) * bestT,
      waterY: a.waterY + (b.waterY - a.waterY) * bestT,
      halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * bestT,
      endFade: a.endFade + (b.endFade - a.endFade) * bestT,
    };
  }

  public isInRiver(
    x: number,
    z: number,
    extraMargin = 0,
    ignoreRemoval = false
  ): boolean {
    if (!ignoreRemoval) {
      const baseRem = this.getRiverRemovalFactor(x, z);
      if (baseRem > 0.5) return false;
    }
    const mtnSuppress =
      this.mountainLandforms.length > 0
        ? this.getMountainSuppressionAt(x, z, 2.2)
        : 0;
    for (let i = 0; i < this.evaluatedRivers.length; i++) {
      const r = this.evaluatedRivers[i];
      if (!r.isManual && mtnSuppress > 0.5) continue;
      if (
        x < r.minX - extraMargin ||
        x > r.maxX + extraMargin ||
        z < r.minZ - extraMargin ||
        z > r.maxZ + extraMargin
      ) {
        continue;
      }
      const nearest = this.getNearestRiverPoint(r, x, z);
      if (nearest && nearest.dist < nearest.halfWidth + extraMargin) {
        return true;
      }
    }
    return false;
  }

  public getWaterShoreMask(x: number, z: number): number {
    let best = 0;
    const baseRiverRem = this.getRiverRemovalFactor(x, z);
    if (baseRiverRem < 0.995) {
      const mtnSuppress =
        this.mountainLandforms.length > 0
          ? this.getMountainSuppressionAt(x, z, 2.2)
          : 0;
      for (let i = 0; i < this.evaluatedRivers.length; i++) {
        const r = this.evaluatedRivers[i];
        const effRem = r.isManual
          ? baseRiverRem
          : Math.max(baseRiverRem, mtnSuppress);
        if (effRem >= 0.995) continue;
        const nearest = this.getNearestRiverPoint(r, x, z);
        if (!nearest) continue;
        const bankOuter = nearest.halfWidth * 1.85;
        if (nearest.dist < bankOuter) {
          const m =
            (1.0 -
              smoothstep(
                (nearest.dist - nearest.halfWidth * 0.6) /
                  Math.max(0.4, bankOuter - nearest.halfWidth * 0.6)
              )) *
            nearest.endFade *
            (1 - effRem);
          if (m > best) best = m;
        }
      }
    }

    for (let i = 0; i < this.drawnWaters.length; i++) {
      const w = this.drawnWaters[i];
      if (x < w.minX || x > w.maxX || z < w.minZ || z > w.maxZ) continue;
      const sd = this.getDrawnWaterSignedDist(w, x, z);
      if (sd < 2.2) {
        const m =
          (1.0 - smoothstep((sd + 0.4) / 2.6)) *
          (w.kind === "ice" ? 0.35 : w.kind === "mud" ? 1.0 : 0.85);
        if (m > best) best = m;
      }
    }
    return best;
  }

  // ---- Puddle / Pool Sites ----
  private getMinCraterRimHeight(
    cx: number,
    cz: number,
    craterR: number
  ): number {
    let minH = this.getBaseTerrainHeight(cx, cz);
    const samples = 20;
    for (let i = 0; i < samples; i++) {
      const ang = (i / samples) * Math.PI * 2;
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);
      const h = this.getBaseTerrainHeight(
        cx + cos * craterR,
        cz + sin * craterR
      );
      if (h < minH) minH = h;
      const hInner = this.getBaseTerrainHeight(
        cx + cos * craterR * 0.72,
        cz + sin * craterR * 0.72
      );
      if (hInner < minH) minH = hInner;
    }
    return minH;
  }

  private computeMudPuddleSites(): {
    sites: PuddleSite[];
    footprints: Array<{ x: number; z: number; baseCraterR: number }>;
  } {
    const sites: PuddleSite[] = [];
    const footprints: Array<{ x: number; z: number; baseCraterR: number }> = [];
    const layoutSeed = this.getLayoutSeed();
    const halfZone = ZONE_SIZE * 0.5;
    const maxCraterR = Math.min(halfZone - 5.5, 16.0);

    const resolveZoneDepthRange = (zone: ZoneConfig): [number, number] => {
      const rawMin =
        zone.puddleDepthMin ??
        (zone.puddleDepth !== undefined
          ? Math.max(0.05, zone.puddleDepth * 0.7)
          : this.state.puddleDepthMin ?? this.state.puddleDepth);
      const rawMax =
        zone.puddleDepthMax ??
        (zone.puddleDepth !== undefined
          ? Math.min(12.0, zone.puddleDepth * 1.3)
          : this.state.puddleDepthMax ?? this.state.puddleDepth);
      const minD = Math.max(0.05, Math.min(12.0, Math.min(rawMin, rawMax)));
      const maxD = Math.max(minD, Math.min(12.0, Math.max(rawMin, rawMax)));
      return [minD, maxD];
    };

    const pushValidatedSite = (
      rawX: number,
      rawZ: number,
      baseHalfSide: number,
      zone: ZoneConfig,
      depthRoll: number,
      id: string,
      isAuto: boolean,
      indexInZone: number,
      allowNearRiver = false,
      isCustom = false
    ): boolean => {
      const zc = getZoneCenter(zone.gx, zone.gz);
      const placementCraterR = Math.max(
        1.1,
        Math.min(
          maxCraterR,
          baseHalfSide * 1.56 * this.state.craterRadiusScale
        )
      );
      const placementHalf = Math.min(placementCraterR / 1.56, halfZone - 4.0);
      const margin = Math.max(placementCraterR + 2.2, placementHalf + 2.4);
      const clampHalf = Math.max(1.0, halfZone - margin);

      const cx = Math.max(zc.x - clampHalf, Math.min(zc.x + clampHalf, rawX));
      const cz = Math.max(zc.z - clampHalf, Math.min(zc.z + clampHalf, rawZ));

      if (!isCustom && this.isOnMountain(cx, cz, placementCraterR * 0.65))
        return false;
      if (
        !allowNearRiver &&
        this.isInRiver(cx, cz, placementCraterR + 1.5, true)
      )
        return false;
      if (!allowNearRiver && this.isInDrawnWater(cx, cz, placementCraterR + 1.5))
        return false;

      for (let i = 0; i < footprints.length; i++) {
        const f = footprints[i];
        const minDist = f.baseCraterR + placementCraterR + 1.6;
        if (Math.hypot(cx - f.x, cz - f.z) < minDist) return false;
      }

      // Reserve this slot unconditionally so removing a puddle never causes a
      // replacement puddle to spawn or shifts subsequent puddles/foliage.
      footprints.push({ x: cx, z: cz, baseCraterR: placementCraterR });

      // Apply per-chunk width scale, then per-auto-puddle width override
      const zoneWidthScale =
        zone.puddleWidthScale ?? this.state.craterRadiusScale;
      const defaultCraterR = Math.max(
        1.1,
        Math.min(maxCraterR, baseHalfSide * 1.56 * zoneWidthScale)
      );
      const customWidth = isAuto
        ? this.state.autoPuddleWidths?.[id]
        : undefined;
      const craterR =
        typeof customWidth === "number" && Number.isFinite(customWidth)
          ? Math.max(1.1, Math.min(maxCraterR, customWidth * 0.5))
          : defaultCraterR;

      // If widened beyond base placement radius, keep basin safely inside outer world borders
      let finalX = cx;
      let finalZ = cz;
      if (craterR > placementCraterR) {
        const hasNegX = Boolean(
          this.state.zones[`${zone.gx - 1},${zone.gz}`]
        );
        const hasPosX = Boolean(
          this.state.zones[`${zone.gx + 1},${zone.gz}`]
        );
        const hasNegZ = Boolean(
          this.state.zones[`${zone.gx},${zone.gz - 1}`]
        );
        const hasPosZ = Boolean(
          this.state.zones[`${zone.gx},${zone.gz + 1}`]
        );
        const edgePad = craterR + 1.4;
        if (!hasNegX) finalX = Math.max(zc.x - halfZone + edgePad, finalX);
        if (!hasPosX) finalX = Math.min(zc.x + halfZone - edgePad, finalX);
        if (!hasNegZ) finalZ = Math.max(zc.z - halfZone + edgePad, finalZ);
        if (!hasPosZ) finalZ = Math.min(zc.z + halfZone - edgePad, finalZ);
      }

      // Check removal mask AFTER reserving the slot so removed pools stay gone
      if (
        !isCustom &&
        this.isObjectRemoved("pond", finalX, finalZ, Math.max(1.2, craterR * 0.6))
      ) {
        return true;
      }

      const halfSide = Math.min(craterR / 1.56, halfZone - 4.0);
      const minRimH = this.getMinCraterRimHeight(finalX, finalZ, craterR);
      const centerBaseH = this.getBaseTerrainHeight(finalX, finalZ);
      const [minD, maxD] = resolveZoneDepthRange(zone);
      const depth = minD + Math.max(0, Math.min(1, depthRoll)) * (maxD - minD);
      const floorY = Math.min(minRimH, centerBaseH) - depth;
      const waterY = Math.min(
        minRimH - MUD_WATER_MARGIN,
        floorY + depth * 0.68
      );
      // Respect transformed drawn biomes at this pool's coordinates!
      const localBiome = this.getDominantBiomeAt(finalX, finalZ).id;

      sites.push({
        id,
        isAuto,
        indexInZone,
        x: finalX,
        z: finalZ,
        halfSide,
        craterR,
        baseCraterR: defaultCraterR,
        depth,
        floorY,
        waterY,
        biome: localBiome,
        zoneKey: makeZoneKey(zone.gx, zone.gz),
      });
      return true;
    };

    // Always place user-painted/custom ponds first (works across all pool modes)
    this.state.customPuddles.forEach((cp, idx) => {
      const zone = this.getZoneAt(cp.x, cp.z);
      if (!zone) return;
      const cpRng = mulberry32(layoutSeed + 700 + idx * 31);
      const rSeed = cpRng();
      const dRoll = cpRng();
      pushValidatedSite(
        cp.x,
        cp.z,
        1.5 + rSeed * 0.75,
        zone,
        dRoll,
        `custom_${idx}`,
        false,
        idx,
        true,
        true
      );
    });

    if (this.state.puddleMode !== "custom") {
      this.activeZones.forEach((zone) => {
        const zoneCoverage = zone.mudCoverage ?? this.state.mudCoverage;
        if (zoneCoverage <= 0.01) return;

        const biome = BIOME_PRESETS[zone.biome];
        const zc = getZoneCenter(zone.gx, zone.gz);
        const zoneKey = makeZoneKey(zone.gx, zone.gz);
        const rng = mulberry32(
          hashZoneSeed(layoutSeed, zone.gx, zone.gz, 511)
        );
        const baseTarget = zoneCoverage * 5.2 * biome.puddleMult;
        const targetCount = Math.max(
          biome.puddleMult > 0.5 && zoneCoverage > 0.1 ? 1 : 0,
          Math.min(8, Math.round(baseTarget))
        );

        let placedHere = 0;
        let attempts = 0;
        while (placedHere < targetCount && attempts < targetCount * 32) {
          attempts++;
          let cx: number;
          let cz: number;
          if (this.state.puddleMode === "meadow") {
            const ang = rng() * Math.PI * 2;
            const rad = 1.5 + rng() * 14.0;
            cx = zc.x + Math.cos(ang) * rad;
            cz = zc.z + Math.sin(ang) * rad;
          } else {
            cx = zc.x + (rng() - 0.5) * (ZONE_SIZE - 14);
            cz = zc.z + (rng() - 0.5) * (ZONE_SIZE - 14);
          }
          const baseHalf = 1.3 + rng() * 0.9;
          const depthRoll = rng();
          const autoId = `auto_${zoneKey}_${placedHere}`;
          if (
            pushValidatedSite(
              cx,
              cz,
              baseHalf,
              zone,
              depthRoll,
              autoId,
              true,
              placedHere,
              false,
              false
            )
          ) {
            placedHere++;
          }
        }
      });
    }

    return { sites, footprints };
  }

  // ---- Fixed Roads + Per-Chunk Custom Path Overrides ----
  private computePathDefinitions(): {
    globalDefs: PathDefinition[];
    zoneLocalPaths: EvaluatedZonePath[];
  } {
    const defs: PathDefinition[] = [];
    const zoneLocalPaths: EvaluatedZonePath[] = [];
    const layoutSeed = this.getLayoutSeed();
    const count = Math.max(0, Math.min(5, Math.round(this.state.pathCount)));
    const rng = mulberry32(layoutSeed + 271);
    const sideSign = rng() < 0.5 ? -1 : 1;

    for (let i = 0; i < count; i++) {
      const phase1 = rng() * Math.PI * 2;
      const phase2 = rng() * Math.PI * 2;
      let def: PathDefinition;
      // Anchor all procedural roads to fixed world origin (0,0) so expanding
      // terrain zones extends the exact same paths seamlessly without shifting.
      if (i === 0) {
        def = {
          id: `auto_path_${i}`,
          axis: "z",
          offset: (rng() - 0.5) * 6.0,
          slope: (rng() - 0.5) * 0.24,
          freq1: 0.056 + rng() * 0.014,
          amp1: 5.8 + rng() * 2.4,
          phase1,
          freq2: 0.026 + rng() * 0.01,
          amp2: 2.8 + rng() * 1.6,
          phase2,
          widthMult: 1.0,
          deflections: [],
          suppressZones: [],
        };
      } else if (i === 1) {
        def = {
          id: `auto_path_${i}`,
          axis: "x",
          offset: (rng() - 0.5) * 8.0,
          slope: (rng() - 0.5) * 0.26,
          freq1: 0.054 + rng() * 0.015,
          amp1: 5.2 + rng() * 2.4,
          phase1,
          freq2: 0.025 + rng() * 0.01,
          amp2: 2.4 + rng() * 1.6,
          phase2,
          widthMult: 0.88,
          deflections: [],
          suppressZones: [],
        };
      } else if (i === 2) {
        def = {
          id: `auto_path_${i}`,
          axis: "z",
          offset: sideSign * (14.5 + rng() * 7.5),
          slope: (rng() - 0.5) * 0.28,
          freq1: 0.052 + rng() * 0.016,
          amp1: 4.4 + rng() * 2.2,
          phase1,
          freq2: 0.026 + rng() * 0.01,
          amp2: 2.0 + rng() * 1.4,
          phase2,
          widthMult: 0.82,
          deflections: [],
          suppressZones: [],
        };
      } else if (i === 3) {
        def = {
          id: `auto_path_${i}`,
          axis: "x",
          offset: (rng() < 0.5 ? -1 : 1) * (14.5 + rng() * 7.5),
          slope: (rng() - 0.5) * 0.28,
          freq1: 0.052 + rng() * 0.016,
          amp1: 4.4 + rng() * 2.2,
          phase1,
          freq2: 0.026 + rng() * 0.01,
          amp2: 2.0 + rng() * 1.4,
          phase2,
          widthMult: 0.78,
          deflections: [],
          suppressZones: [],
        };
      } else {
        def = {
          id: `auto_path_${i}`,
          axis: "z",
          offset: -sideSign * (15.0 + rng() * 7.5),
          slope: (rng() - 0.5) * 0.26,
          freq1: 0.05 + rng() * 0.015,
          amp1: 4.0 + rng() * 2.0,
          phase1,
          freq2: 0.025 + rng() * 0.01,
          amp2: 1.9 + rng() * 1.3,
          phase2,
          widthMult: 0.76,
          deflections: [],
          suppressZones: [],
        };
      }

      if (this.state.removedAutoPaths?.includes(i)) {
        continue;
      }

      // Precompute constant-side deflection ONCE per (road, puddle) with support
      // clamped strictly inside that puddle's own zone so newly added neighboring
      // zones can never alter roads inside existing zones.
      const halfPath = this.state.pathWidth * 0.5 * def.widthMult;
      const constantFallbackDir = i % 2 === 0 ? 1 : -1;

      for (let pIdx = 0; pIdx < this.puddleSites.length; pIdx++) {
        const s = this.puddleSites[pIdx];
        const sAlong = def.axis === "z" ? s.z : s.x;
        const sAcross = def.axis === "z" ? s.x : s.z;
        const clearance = s.craterR + halfPath + 2.2;
        const baseAtPuddle = this.getBasePathCoord(def, sAlong);
        const dBase = baseAtPuddle - sAcross;
        if (Math.abs(dBase) >= clearance) continue;

        const dir =
          Math.abs(dBase) < 0.35 ? constantFallbackDir : dBase > 0 ? 1 : -1;
        const needed = clearance - Math.abs(dBase);
        const zoneCenterAlong = Math.round(sAlong / ZONE_SIZE) * ZONE_SIZE;
        const distToZoneBorder = Math.max(
          2.0,
          ZONE_SIZE * 0.5 - Math.abs(sAlong - zoneCenterAlong)
        );

        def.deflections.push({
          sAlong,
          maxRange: Math.min(clearance * 2.8, distToZoneBorder),
          signedShift: dir * needed,
        });
      }

      defs.push(def);
    }

    // Apply per-chunk custom pathCount suppression + build a linked multi-zone road network
    const halfZone = ZONE_SIZE * 0.5;
    const zoneByKey = new Map<string, ZoneConfig>();
    for (let i = 0; i < this.activeZones.length; i++) {
      const z = this.activeZones[i];
      zoneByKey.set(makeZoneKey(z.gx, z.gz), z);
    }

    const activePassingDefsByZone = new Map<string, PathDefinition[]>();
    const desiredCountByZone = new Map<string, number>();

    for (let zIdx = 0; zIdx < this.activeZones.length; zIdx++) {
      const zone = this.activeZones[zIdx];
      const zKey = makeZoneKey(zone.gx, zone.gz);
      const zc = getZoneCenter(zone.gx, zone.gz);
      const desiredCount =
        zone.pathCount !== undefined
          ? Math.max(0, Math.min(5, Math.round(zone.pathCount)))
          : defs.length;
      desiredCountByZone.set(zKey, desiredCount);

      const passingDefs: PathDefinition[] = [];
      for (let i = 0; i < defs.length; i++) {
        const def = defs[i];
        let passes = false;
        for (let s = -4; s <= 4; s++) {
          const t = (def.axis === "z" ? zc.z : zc.x) + s * 6;
          const coord = this.evalPathCoord(def, t);
          if (
            Math.abs(coord - (def.axis === "z" ? zc.x : zc.z)) <
            halfZone * 0.86
          ) {
            passes = true;
            break;
          }
        }
        if (passes) passingDefs.push(def);
      }

      // Suppress excess global paths cleanly inside chunks with an explicit lower pathCount
      if (zone.pathCount !== undefined) {
        for (let p = desiredCount; p < passingDefs.length; p++) {
          passingDefs[p].suppressZones.push({
            cx: zc.x,
            cz: zc.z,
            half: halfZone,
            feather: 6.0,
          });
        }
        activePassingDefsByZone.set(zKey, passingDefs.slice(0, desiredCount));
      } else {
        activePassingDefsByZone.set(zKey, passingDefs);
      }
    }

    const pushZonePolyline = (
      id: string,
      pts: BrushPoint[],
      halfWidth: number,
      cx: number,
      cz: number,
      feather: number
    ) => {
      const smoothed = smoothPolyline(pts, 2, 1.5);
      const pad = halfWidth * 2.2 + 2.0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let j = 0; j < smoothed.length; j++) {
        if (smoothed[j].x - pad < minX) minX = smoothed[j].x - pad;
        if (smoothed[j].x + pad > maxX) maxX = smoothed[j].x + pad;
        if (smoothed[j].z - pad < minZ) minZ = smoothed[j].z - pad;
        if (smoothed[j].z + pad > maxZ) maxZ = smoothed[j].z + pad;
      }
      zoneLocalPaths.push({
        id,
        points: smoothed,
        halfWidth,
        cx,
        cz,
        half: halfZone,
        feather,
        minX,
        maxX,
        minZ,
        maxZ,
      });
    };

    const steerPointFromPuddles = (
      px: number,
      pz: number,
      halfWidth: number,
      puddles: PuddleSite[]
    ): BrushPoint => {
      let wx = px;
      let wz = pz;
      for (let pi = 0; pi < puddles.length; pi++) {
        const ps = puddles[pi];
        const dx = wx - ps.x;
        const dz = wz - ps.z;
        const dist = Math.hypot(dx, dz);
        const clear = ps.craterR + halfWidth + 1.8;
        if (dist < clear && dist > 0.01) {
          const push = clear - dist;
          wx += (dx / dist) * push;
          wz += (dz / dist) * push;
        }
      }
      return { x: wx, z: wz };
    };

    // Deterministic hub per path-enabled zone: snaps onto a passing global road if present,
    // otherwise uses a coordinate-hashed interior hub so all linked trails meet cleanly.
    const zoneHubs = new Map<string, BrushPoint>();
    const linkedEdgeCounts = new Map<string, number>();

    for (let zIdx = 0; zIdx < this.activeZones.length; zIdx++) {
      const zone = this.activeZones[zIdx];
      const zKey = makeZoneKey(zone.gx, zone.gz);
      const desired = desiredCountByZone.get(zKey) ?? 0;
      linkedEdgeCounts.set(zKey, 0);
      if (desired <= 0) continue;

      const zc = getZoneCenter(zone.gx, zone.gz);
      const passing = activePassingDefsByZone.get(zKey) ?? [];
      let hub: BrushPoint | null = null;

      if (passing.length > 0) {
        const primary = passing[0];
        const tMid = primary.axis === "z" ? zc.z : zc.x;
        const cMid = this.evalPathCoord(primary, tMid);
        const hx = primary.axis === "z" ? cMid : tMid;
        const hz = primary.axis === "z" ? tMid : cMid;
        if (
          Math.abs(hx - zc.x) < halfZone - 4.5 &&
          Math.abs(hz - zc.z) < halfZone - 4.5
        ) {
          hub = { x: hx, z: hz };
        }
      }

      if (!hub) {
        const hRng = mulberry32(
          hashZoneSeed(layoutSeed, zone.gx, zone.gz, 8333)
        );
        const rawX = zc.x + (hRng() - 0.5) * 16.0;
        const rawZ = zc.z + (hRng() - 0.5) * 16.0;
        const localPuddles = this.puddleSites.filter(
          (ps) =>
            Math.abs(ps.x - zc.x) < halfZone && Math.abs(ps.z - zc.z) < halfZone
        );
        hub = steerPointFromPuddles(
          rawX,
          rawZ,
          this.state.pathWidth * 0.45,
          localPuddles
        );
      }
      zoneHubs.set(zKey, hub);
    }

    // Link every orthogonally adjacent pair of path-enabled zones seamlessly across
    // their shared border whenever no active global road already connects them.
    if (this.activeZones.length > 1) {
      const hasGlobalCrossing = (
        zoneA: ZoneConfig,
        zoneB: ZoneConfig,
        isEast: boolean
      ): boolean => {
        const keyA = makeZoneKey(zoneA.gx, zoneA.gz);
        const keyB = makeZoneKey(zoneB.gx, zoneB.gz);
        const passA = activePassingDefsByZone.get(keyA) ?? [];
        const passB = activePassingDefsByZone.get(keyB) ?? [];
        const zcA = getZoneCenter(zoneA.gx, zoneA.gz);
        const borderAlong = isEast ? zcA.x + halfZone : zcA.z + halfZone;
        const centerAcross = isEast ? zcA.z : zcA.x;

        for (let i = 0; i < passA.length; i++) {
          const def = passA[i];
          if (!passB.includes(def)) continue;
          if ((isEast && def.axis !== "x") || (!isEast && def.axis !== "z")) {
            continue;
          }
          const cross = this.evalPathCoord(def, borderAlong);
          if (Math.abs(cross - centerAcross) < halfZone - 3.5) {
            return true;
          }
        }
        return false;
      };

      const buildLinkedBorderRoad = (
        id: string,
        zoneA: ZoneConfig,
        zoneB: ZoneConfig,
        isEast: boolean,
        portalBias: number,
        widthMult: number
      ) => {
        const keyA = makeZoneKey(zoneA.gx, zoneA.gz);
        const keyB = makeZoneKey(zoneB.gx, zoneB.gz);
        const hubA = zoneHubs.get(keyA);
        const hubB = zoneHubs.get(keyB);
        if (!hubA || !hubB) return;

        const zcA = getZoneCenter(zoneA.gx, zoneA.gz);
        const edgeRng = mulberry32(
          hashZoneSeed(
            layoutSeed,
            zoneA.gx,
            zoneA.gz,
            (isEast ? 8111 : 8221) + Math.round(portalBias * 97)
          )
        );
        const halfWidth = this.state.pathWidth * 0.5 * widthMult;

        const portalOffset =
          portalBias === 0
            ? (edgeRng() - 0.5) * 20.0
            : portalBias * (11.5 + edgeRng() * 8.0);
        const rawPortal: BrushPoint = isEast
          ? { x: zcA.x + halfZone, z: zcA.z + portalOffset }
          : { x: zcA.x + portalOffset, z: zcA.z + halfZone };

        const pairPuddles = this.puddleSites.filter(
          (ps) => ps.zoneKey === keyA || ps.zoneKey === keyB
        );
        const portal = steerPointFromPuddles(
          rawPortal.x,
          rawPortal.z,
          halfWidth,
          pairPuddles
        );

        const swayAmp = (edgeRng() - 0.5) * 9.5;
        const swayPhase = edgeRng() * Math.PI * 2;
        const pts: BrushPoint[] = [];
        const segSteps = 10;

        // First half: hubA -> border portal; Second half: border portal -> hubB
        const appendArc = (p0: BrushPoint, p1: BrushPoint, skipFirst: boolean) => {
          const dx = p1.x - p0.x;
          const dz = p1.z - p0.z;
          const len = Math.hypot(dx, dz) || 1;
          const nx = -dz / len;
          const nz = dx / len;
          for (let s = skipFirst ? 1 : 0; s <= segSteps; s++) {
            const u = s / segSteps;
            const env = Math.sin(u * Math.PI);
            const curve = Math.sin(u * Math.PI * 1.5 + swayPhase) * swayAmp * env;
            const rawX = p0.x + dx * u + nx * curve;
            const rawZ = p0.z + dz * u + nz * curve;
            pts.push(
              s === 0 || s === segSteps
                ? { x: rawX, z: rawZ }
                : steerPointFromPuddles(rawX, rawZ, halfWidth, pairPuddles)
            );
          }
        };

        appendArc(hubA, portal, false);
        appendArc(portal, hubB, true);

        // feather: 0 => full-strength continuous road seamlessly crossing the shared border
        pushZonePolyline(id, pts, halfWidth, portal.x, portal.z, 0);
        linkedEdgeCounts.set(keyA, (linkedEdgeCounts.get(keyA) ?? 0) + 1);
        linkedEdgeCounts.set(keyB, (linkedEdgeCounts.get(keyB) ?? 0) + 1);
      };

      for (let zIdx = 0; zIdx < this.activeZones.length; zIdx++) {
        const zoneA = this.activeZones[zIdx];
        const keyA = makeZoneKey(zoneA.gx, zoneA.gz);
        const desiredA = desiredCountByZone.get(keyA) ?? 0;
        if (desiredA <= 0) continue;

        const neighbors: Array<{ zone: ZoneConfig; isEast: boolean }> = [];
        const east = zoneByKey.get(`${zoneA.gx + 1},${zoneA.gz}`);
        if (east) neighbors.push({ zone: east, isEast: true });
        const south = zoneByKey.get(`${zoneA.gx},${zoneA.gz + 1}`);
        if (south) neighbors.push({ zone: south, isEast: false });

        for (let nIdx = 0; nIdx < neighbors.length; nIdx++) {
          const { zone: zoneB, isEast } = neighbors[nIdx];
          const keyB = makeZoneKey(zoneB.gx, zoneB.gz);
          const desiredB = desiredCountByZone.get(keyB) ?? 0;
          if (desiredB <= 0) continue;

          const dirTag = isEast ? "e" : "s";
          const alreadyGlobal = hasGlobalCrossing(zoneA, zoneB, isEast);
          if (!alreadyGlobal) {
            buildLinkedBorderRoad(
              `link_${zoneA.gx}_${zoneA.gz}_${dirTag}_0`,
              zoneA,
              zoneB,
              isEast,
              0,
              0.88
            );
          }

          // When both adjacent zones ask for multiple paths (e.g. Chunk Paths >= 3),
          // add a secondary linked branch across their shared border too.
          if (Math.min(desiredA, desiredB) >= 3) {
            buildLinkedBorderRoad(
              `link_${zoneA.gx}_${zoneA.gz}_${dirTag}_1`,
              zoneA,
              zoneB,
              isEast,
              (zoneA.gx + zoneA.gz) % 2 === 0 ? 1 : -1,
              0.78
            );
          }
        }
      }
    }

    // Generate extra zone-local trails branching cleanly from the zone's hub when a chunk
    // explicitly asks for more paths than the global + linked trails passing through it.
    for (let zIdx = 0; zIdx < this.activeZones.length; zIdx++) {
      const zone = this.activeZones[zIdx];
      if (zone.pathCount === undefined) continue;

      const zKey = makeZoneKey(zone.gx, zone.gz);
      const desiredCount = desiredCountByZone.get(zKey) ?? 0;
      const existingCount =
        (activePassingDefsByZone.get(zKey)?.length ?? 0) +
        (linkedEdgeCounts.get(zKey) ?? 0);
      const extraNeeded = Math.max(0, desiredCount - existingCount);
      if (extraNeeded <= 0) continue;

      const zc = getZoneCenter(zone.gx, zone.gz);
      const hub = zoneHubs.get(zKey) ?? zc;
      const zRng = mulberry32(
        hashZoneSeed(layoutSeed, zone.gx, zone.gz, 4391)
      );
      const zonePuddles = this.puddleSites.filter(
        (ps) =>
          Math.abs(ps.x - zc.x) < halfZone && Math.abs(ps.z - zc.z) < halfZone
      );

      for (let k = 0; k < extraNeeded; k++) {
        const axisZ = (existingCount + k) % 2 === 0;
        const slope = (zRng() - 0.5) * 0.34;
        const ph1 = zRng() * Math.PI * 2;
        const ph2 = zRng() * Math.PI * 2;
        const amp1 = 3.8 + zRng() * 2.6;
        const amp2 = 1.8 + zRng() * 1.4;
        const widthMult = Math.max(0.72, 0.92 - k * 0.05);
        const halfWidth = this.state.pathWidth * 0.5 * widthMult;

        // Anchor the trail right through the zone's hub so it connects seamlessly into the network
        const hubAlong = axisZ ? hub.z - zc.z : hub.x - zc.x;
        const hubAcross = axisZ ? hub.x - zc.x : hub.z - zc.z;
        const waveAtHub =
          slope * hubAlong +
          Math.sin(hubAlong * 0.11 + ph1) * amp1 +
          Math.cos(hubAlong * 0.055 + ph2) * amp2;
        const baseOffset = hubAcross - waveAtHub;

        const pts: BrushPoint[] = [];
        const steps = 22;
        const spanHalf = halfZone - 2.2;
        for (let s = 0; s <= steps; s++) {
          const u = -1 + (s / steps) * 2;
          const along = u * spanHalf;
          let across =
            baseOffset +
            slope * along +
            Math.sin(along * 0.11 + ph1) * amp1 +
            Math.cos(along * 0.055 + ph2) * amp2;

          across = Math.max(-halfZone + 4.5, Math.min(halfZone - 4.5, across));

          const rawX = axisZ ? zc.x + across : zc.x + along;
          const rawZ = axisZ ? zc.z + along : zc.z + across;
          pts.push(steerPointFromPuddles(rawX, rawZ, halfWidth, zonePuddles));
        }

        pushZonePolyline(
          `zpath_${zone.gx}_${zone.gz}_${k}`,
          pts,
          halfWidth,
          zc.x,
          zc.z,
          5.5
        );
      }
    }

    return { globalDefs: defs, zoneLocalPaths };
  }

  private getBasePathCoord(def: PathDefinition, t: number): number {
    return (
      def.offset +
      def.slope * t +
      Math.sin(t * def.freq1 + def.phase1) * def.amp1 +
      Math.cos(t * def.freq2 + def.phase2) * def.amp2
    );
  }

  public evalPathCoord(def: PathDefinition, t: number): number {
    let coord = this.getBasePathCoord(def, t);

    for (let i = 0; i < def.deflections.length; i++) {
      const d = def.deflections[i];
      const absAlong = Math.abs(t - d.sAlong);
      if (absAlong >= d.maxRange) continue;
      // C2 compactly-supported smooth bell: exact 0 and zero slope at absAlong = maxRange
      const u = absAlong / d.maxRange;
      const s = 1.0 - smoothstep(u);
      const weight = s * s;
      coord += d.signedShift * weight;
    }

    return coord;
  }

  public getPathCenterX(z: number): number {
    if (this.pathDefs.length === 0) return 0;
    return this.evalPathCoord(this.pathDefs[0], z);
  }

  public getTerrainFeatures(
    x: number,
    z: number
  ): {
    pathMask: number;
    rawPathMask: number;
    clearingMask: number;
    distPath: number;
    rawDistPath: number;
  } {
    const baseHalfW = this.state.pathWidth * 0.5;
    let bestPathMask = 0;
    let minEdgeDist = Infinity;

    const mtnSuppress =
      this.mountainLandforms.length > 0
        ? this.getMountainSuppressionAt(x, z, 0.8)
        : 0;
    const procPathKeep = 1.0 - mtnSuppress;

    // 1. Procedural fixed-deflection roads (respecting per-zone suppression & mountain avoidance)
    if (procPathKeep > 0.005) {
      for (let i = 0; i < this.pathDefs.length; i++) {
        const def = this.pathDefs[i];
        const t = def.axis === "z" ? z : x;
        const across = def.axis === "z" ? x : z;
        const c = this.evalPathCoord(def, t);
        const dc =
          this.evalPathCoord(def, t + 0.5) - this.evalPathCoord(def, t - 0.5);
        const perpDist = Math.abs(across - c) / Math.hypot(1, dc);
        const halfW = baseHalfW * def.widthMult;
        const suppress =
          def.suppressZones.length > 0
            ? evalSuppressRects(x, z, def.suppressZones)
            : 0;
        const rawMask =
          1.0 - smoothstep((perpDist - halfW * 0.65) / (halfW * 0.85 + 0.35));
        const mask = rawMask * (1 - suppress) * procPathKeep;
        if (mask > bestPathMask) bestPathMask = mask;
        if (suppress < 0.65 && procPathKeep > 0.35) {
          const edgeDist = perpDist - halfW;
          if (edgeDist < minEdgeDist) minEdgeDist = edgeDist;
        }
      }

      // 2. Per-zone local & linked inter-zone trails
      for (let i = 0; i < this.zonePaths.length; i++) {
        const zp = this.zonePaths[i];
        if (x < zp.minX || x > zp.maxX || z < zp.minZ || z > zp.maxZ) continue;
        const fade =
          zp.feather > 0
            ? evalZoneFeatherMask(x, z, zp.cx, zp.cz, zp.half, zp.feather)
            : 1.0;
        if (fade <= 0.005) continue;
        let bestSq = Infinity;
        const pts = zp.points;
        for (let j = 0; j < pts.length - 1; j++) {
          const { distSq } = distToSegmentSq(
            x,
            z,
            pts[j].x,
            pts[j].z,
            pts[j + 1].x,
            pts[j + 1].z
          );
          if (distSq < bestSq) bestSq = distSq;
        }
        const d = Math.sqrt(bestSq);
        const mask =
          (1.0 -
            smoothstep(
              (d - zp.halfWidth * 0.65) / (zp.halfWidth * 0.85 + 0.35)
            )) *
          fade *
          procPathKeep;
        if (mask > bestPathMask) bestPathMask = mask;
        if (fade > 0.25 && procPathKeep > 0.35) {
          const edgeDist = d - zp.halfWidth;
          if (edgeDist < minEdgeDist) minEdgeDist = edgeDist;
        }
      }
    }

    // 3. Multi-level terraced mountain paths (when toggled on)
    if (this.state.mountainPathsEnabled && this.mountainClusters.length > 0) {
      const mtnPathMask = this.getMountainPathMaskAt(x, z);
      if (mtnPathMask > bestPathMask) bestPathMask = mtnPathMask;
      if (mtnPathMask > 0.25) {
        const approxEdge = (1.0 - mtnPathMask) * baseHalfW - baseHalfW * 0.5;
        if (approxEdge < minEdgeDist) minEdgeDist = approxEdge;
      }
    }

    // 4. Manual hand-drawn paths
    for (let i = 0; i < this.manualPaths.length; i++) {
      const mp = this.manualPaths[i];
      if (x < mp.minX || x > mp.maxX || z < mp.minZ || z > mp.maxZ) continue;
      let bestSq = Infinity;
      const pts = mp.points;
      for (let j = 0; j < pts.length - 1; j++) {
        const { distSq } = distToSegmentSq(
          x,
          z,
          pts[j].x,
          pts[j].z,
          pts[j + 1].x,
          pts[j + 1].z
        );
        if (distSq < bestSq) bestSq = distSq;
      }
      const d = Math.sqrt(bestSq);
      const mask =
        1.0 -
        smoothstep((d - mp.halfWidth * 0.65) / (mp.halfWidth * 0.85 + 0.35));
      if (mask > bestPathMask) bestPathMask = mask;
      const edgeDist = d - mp.halfWidth;
      if (edgeDist < minEdgeDist) minEdgeDist = edgeDist;
    }

    const rawPathMask = bestPathMask;
    const pathRem = this.getPathRemovalFactor(x, z);
    if (pathRem > 0.001) {
      bestPathMask *= 1 - pathRem;
    }

    const hasAnyPath =
      this.pathDefs.length > 0 ||
      this.zonePaths.length > 0 ||
      this.manualPaths.length > 0 ||
      (this.state.mountainPathsEnabled && this.mountainClusters.length > 0);
    const rawDistPath = hasAnyPath ? Math.max(0, minEdgeDist + baseHalfW) : 999;
    const distPath = pathRem < 0.55 ? rawDistPath : 999;
    const clearingMask =
      1.0 - smoothstep((Math.hypot(x, z) - 6.5) / 13.0);
    return {
      pathMask: bestPathMask,
      rawPathMask,
      clearingMask,
      distPath,
      rawDistPath,
    };
  }

  private getUnsculptedTerrainHeight(x: number, z: number): number {
    let h = this.getBaseTerrainHeight(x, z);

    const { pathMask } = this.getTerrainFeatures(x, z);
    if (pathMask > 0.001) {
      h -= pathMask * 0.14;
    }

    // Contoured 3D river troughs (procedural + manual), respecting remover masks & mountains
    const baseRiverRem = this.getRiverRemovalFactor(x, z);
    if (baseRiverRem < 0.995) {
      const mtnSuppress =
        this.mountainLandforms.length > 0
          ? this.getMountainSuppressionAt(x, z, 2.2)
          : 0;
      for (let i = 0; i < this.evaluatedRivers.length; i++) {
        const r = this.evaluatedRivers[i];
        const effRem = r.isManual
          ? baseRiverRem
          : Math.max(baseRiverRem, mtnSuppress);
        if (effRem >= 0.995) continue;
        const nearest = this.getNearestRiverPoint(r, x, z);
        if (!nearest) continue;
        const bankOuter = nearest.halfWidth * 1.85;
        if (nearest.dist < bankOuter) {
          const uAcross = nearest.dist / bankOuter;
          const channelMask =
            Math.pow(1.0 - smoothstep(uAcross), 1.3) *
            nearest.endFade *
            (1 - effRem);
          const targetBed = nearest.bedY + uAcross * uAcross * 0.42;
          h = h * (1.0 - channelMask) + Math.min(h, targetBed) * channelMask;
        }
      }
    }

    // Drawn water lakes/ponds
    for (let i = 0; i < this.drawnWaters.length; i++) {
      const w = this.drawnWaters[i];
      if (x < w.minX || x > w.maxX || z < w.minZ || z > w.maxZ) continue;
      const sd = this.getDrawnWaterSignedDist(w, x, z);
      const bankFeather = 2.4;
      if (sd < bankFeather) {
        const u = Math.max(
          0,
          Math.min(1, (sd + bankFeather * 0.45) / (bankFeather * 1.45))
        );
        const basinMask = Math.pow(1.0 - smoothstep(u), 1.25);
        const rimCurve = Math.max(0, sd + 1.5) * 0.12;
        const targetFloor = w.floorY + rimCurve;
        h = h * (1.0 - basinMask) + Math.min(h, targetFloor) * basinMask;
      }
    }

    // Biome pools / mud craters
    for (let i = 0; i < this.puddleSites.length; i++) {
      const s = this.puddleSites[i];
      const dx = x - s.x;
      const dz = z - s.z;
      if (Math.abs(dx) >= s.craterR || Math.abs(dz) >= s.craterR) continue;
      const d = Math.hypot(dx, dz);
      if (d < s.craterR) {
        const u = d / s.craterR;
        const bowlFactor = Math.pow(1.0 - smoothstep(u), 1.35);
        const targetFloor = s.floorY + u * u * Math.min(0.35, s.depth * 0.18);
        h = h * (1.0 - bowlFactor) + Math.min(h, targetFloor) * bowlFactor;
      }
    }
    return h;
  }

  public getTerrainHeight(x: number, z: number): number {
    return this.getUnsculptedTerrainHeight(x, z) + this.getSculptDelta(x, z);
  }

  public getSurfacePreviewY(x: number, z: number): number {
    let y = this.getTerrainHeight(x, z);
    for (let i = 0; i < this.puddleSites.length; i++) {
      const s = this.puddleSites[i];
      if (
        Math.abs(x - s.x) <= s.craterR &&
        Math.abs(z - s.z) <= s.craterR &&
        s.waterY > y
      ) {
        y = s.waterY;
      }
    }
    for (let i = 0; i < this.drawnWaters.length; i++) {
      const w = this.drawnWaters[i];
      if (x >= w.minX && x <= w.maxX && z >= w.minZ && z <= w.maxZ) {
        if (this.getDrawnWaterSignedDist(w, x, z) <= 0.4 && w.waterY > y) {
          y = w.waterY;
        }
      }
    }
    return y;
  }

  public getTerrainNormal(
    x: number,
    z: number,
    eps = 0.28
  ): [number, number, number] {
    const hL = this.getTerrainHeight(x - eps, z);
    const hR = this.getTerrainHeight(x + eps, z);
    const hD = this.getTerrainHeight(x, z - eps);
    const hU = this.getTerrainHeight(x, z + eps);
    const nx = hL - hR;
    const ny = 2 * eps;
    const nz = hD - hU;
    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  }
}
