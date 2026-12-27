export type BiomeId =
  | "sylvan"
  | "alpine"
  | "autumn"
  | "redwood"
  | "desert"
  | "volcanic"
  | "swamp"
  | "sakura"
  | "muddy";

export type PoolTextureKind = "mud" | "ice" | "quicksand" | "bog" | "magma";

export type LightingPresetId = "golden" | "misty" | "dusk";

export type GraphicsQuality = "low" | "medium" | "high";

export type ExportTextureResolution = 512 | 1024 | 2048 | 4096;

export interface ExportTextureQualitySettings {
  terrain: ExportTextureResolution;
  water: ExportTextureResolution;
  foliage: ExportTextureResolution;
  rocks: ExportTextureResolution;
}

export type ExportFormatId = "GLB" | "FBX" | "MAT" | "ZIP" | "JSON";

export interface ExportProgress {
  format: ExportFormatId;
  percent: number;
  stage: string;
  detail?: string;
  indeterminate?: boolean;
}

export type ExportProgressCallback = (progress: ExportProgress) => void;

export type CameraPresetId = "overview" | "clearing" | "canopy" | "zone";

export type PuddleMode = "auto" | "meadow" | "custom";

export type TerrainBrushMode =
  | "orbit"
  | "biome"
  | "path"
  | "river"
  | "water"
  | "objects"
  | "landform"
  | "sculpt"
  | "remover";

export type SurfacePaintKind = "water" | "ice" | "mud";

export type SurfaceZoneCategory = "Mud" | "Water" | "Ice" | "Magma";

export type StoneTypeId =
  | "granite"
  | "basalt"
  | "sandstone"
  | "slate"
  | "crystal"
  | "obsidian";

export type StoneBrushChoice = "auto" | StoneTypeId;

export type GridPresetId = "1x1" | "2x2" | "3x3" | "4x4" | "6x6" | "8x8";

export type ObjectBrushAction = "add" | "remove";
export type ObjectBrushTarget = "pond" | "tree" | "stone" | "all";
export type RemoverTarget =
  | "all"
  | "tree"
  | "stone"
  | "pond"
  | "path"
  | "river"
  | "water"
  | "landform"
  | "biome"
  | "sculpt";
export type TreeSpeciesChoice = "auto" | "pine" | "broadleaf";
export type SculptOp = "raise" | "lower" | "smooth" | "flatten" | "noise";

export interface BrushPoint {
  x: number;
  z: number;
}

export interface BrushCircle {
  x: number;
  z: number;
  radius: number;
  rx?: number;
  rz?: number;
}

export interface DrawnBiomeRegion {
  id: string;
  biome: BiomeId;
  circles: BrushCircle[];
}

export interface ManualPathStroke {
  id: string;
  points: BrushPoint[];
  width: number;
}

export interface ManualRiverStroke {
  id: string;
  points: BrushPoint[];
  width: number;
  depth: number;
}

export interface DrawnWaterBody {
  id: string;
  kind: SurfacePaintKind;
  circles: BrushCircle[];
  color: string;
  depth: number;
}

export interface ManualTreeItem {
  id: string;
  x: number;
  z: number;
  species: TreeSpeciesChoice;
  scale: number;
}

export interface ManualStoneItem {
  id: string;
  x: number;
  z: number;
  stoneType: StoneBrushChoice;
  scale: number;
  rotY: number;
}

export interface RemovedObjectMask {
  id: string;
  target: RemoverTarget;
  x: number;
  z: number;
  radius: number;
}

export interface PendingRemoverStroke {
  id: string;
  target: RemoverTarget;
  circles: BrushCircle[];
}

export type LandformKind = "mountain" | "mud_volcano" | "volcano";

export interface LandformFeature {
  id: string;
  kind: LandformKind;
  height: number;
  craterDepth: number;
  roughness: number;
  fillLevel: number;
  circles: BrushCircle[];
  summit?: { x: number; z: number; maxSpan: number };
}

export interface SculptStroke {
  id: string;
  op: SculptOp;
  strength: number;
  targetY: number;
  circles: BrushCircle[];
}

export type DockTabId =
  | "zones"
  | "draw"
  | "terrain"
  | "trees"
  | "atmosphere"
  | "materials"
  | "settings";

export type DockPosition = "bottom" | "left" | "right";

export interface SavedCameraState {
  pos: [number, number, number];
  target: [number, number, number];
  preset: CameraPresetId;
}

export type SavedMaterialOverride =
  | {
      type: "procedural";
      presetId: StylePresetId;
      keywords: string;
      seed: number;
    }
  | {
      type: "image";
      dataUrl: string;
    };

export interface SavedUIState {
  themeMode: "dark" | "light";
  dockCollapsed: boolean;
  dockTab: DockTabId;
  dockPosition: DockPosition;
  iconsOnly: boolean;
  terrainScope: "global" | "chunk";
  multiChunkSelect: boolean;
  matTarget: TextureTargetId;
  matStyle: StylePresetId;
  matKeywords: string;
}

export interface SavedProject {
  id: string;
  name: string;
  savedAt: number;
  version: number;
  state: WorldState;
  camera: SavedCameraState;
  ui?: SavedUIState;
  customMaterials?: Partial<Record<TextureTargetId, SavedMaterialOverride>>;
}

export type TextureTargetId =
  | "terrain"
  | "path"
  | "mud"
  | "bark"
  | "pine"
  | "broadleaf"
  | "rock";

export type StylePresetId =
  | "woodland"
  | "autumn"
  | "moss"
  | "frost"
  | "volcanic"
  | "desert"
  | "sakura"
  | "muddy";

export type ZoneGridCoord = -3 | -2 | -1 | 0 | 1 | 2 | 3 | 4;
export type ZoneKey = `${ZoneGridCoord},${ZoneGridCoord}`;

export interface ZoneCoord {
  gx: ZoneGridCoord;
  gz: ZoneGridCoord;
  key: ZoneKey;
  compass: string;
}

export interface ZoneConfig {
  gx: ZoneGridCoord;
  gz: ZoneGridCoord;
  biome: BiomeId;
  terrainRelief?: number; // 0..2 (undefined = inherit global)
  groundDetail?: number; // 0..1 (undefined = inherit global)
  pathCount?: number; // 0..5 (undefined = inherit global)
  mudCoverage?: number; // 0..1 (undefined = inherit global)
  puddleDepth?: number; // 0.05..12.0 (legacy/midpoint, undefined = inherit global)
  puddleDepthMin?: number; // 0.05..12.0 (undefined = inherit global)
  puddleDepthMax?: number; // 0.05..12.0 (undefined = inherit global)
  puddleWidthScale?: number; // 0.45..6.0 (undefined = inherit global craterRadiusScale)
}

export interface CustomPuddle {
  x: number;
  z: number;
}

export interface WorldState {
  seed: number;
  keepElementsInPlace: boolean;
  lockedLayoutSeed: number | null;
  lighting: LightingPresetId;
  fogEnabled: boolean;
  graphicsQuality: GraphicsQuality;
  density: number; // 10..100
  wind: number; // 0..100
  pollenEnabled: boolean;
  pineRatio: number; // 0..1
  treeHeightScale: number; // 0.5..1.8
  canopySpread: number; // 0.5..1.75
  trunkThickness: number; // 0.5..1.8
  foliageDensity: number; // 0.4..1.5
  treeSpacing: number; // 0.6..1.8
  lilypadDensity: number; // 0..2
  terrainRelief: number; // 0..2
  groundDetail: number; // 0..1
  pathCount: number; // 0..5
  pathWidth: number; // 1.2..6.0
  mudCoverage: number; // 0..1
  puddleDepth: number; // 0.05..12.0 (midpoint / legacy)
  puddleDepthMin: number; // 0.05..12.0
  puddleDepthMax: number; // 0.05..12.0
  craterRadiusScale: number; // 0.45..12.0
  terrainSubdiv: number; // 0.5..2.0
  mudSubdiv: number; // 1..32
  puddleMode: PuddleMode;
  autoPuddleWidths: Record<string, number>; // per-auto-puddle basin width in meters (2.2..32.0)
  separateSurfaceZones: boolean;
  customPuddles: CustomPuddle[];
  pendingCustomPuddles: CustomPuddle[];
  groundTiling: number; // 2..32
  zones: Record<string, ZoneConfig>;
  selectedZone: ZoneKey;
  selectedZones: ZoneKey[];
  chunkPickActive: boolean;
  // Interactive Terrain Drawing & River Controls
  brushMode: TerrainBrushMode;
  biomeBrushRadius: number;
  drawnBiomeTarget: BiomeId;
  pendingBiomeStrokes: BrushCircle[];
  drawnBiomeRegions: DrawnBiomeRegion[];
  manualPathWidth: number;
  manualPaths: ManualPathStroke[];
  pendingManualPaths: ManualPathStroke[];
  removedAutoPaths: number[];
  riverCount: number; // 0..3
  riverWidth: number; // 1.6..6.5
  riverDepth: number; // 0.3..2.2
  manualRivers: ManualRiverStroke[];
  pendingManualRivers: ManualRiverStroke[];
  removedAutoRivers: number[];
  surfaceBrushKind: SurfacePaintKind;
  waterBrushRadius: number; // 1.8..14.0
  waterBrushDepth: number; // 0.3..4.0 (midpoint / legacy)
  waterBrushDepthMin: number; // 0.2..4.0
  waterBrushDepthMax: number; // 0.2..4.0
  waterBrushColor: string; // hex
  drawnWaters: DrawnWaterBody[];
  pendingDrawnWaters: DrawnWaterBody[];
  // Object Add/Remove Brush (Ponds, Trees, Stones)
  objectBrushAction: ObjectBrushAction;
  objectBrushTarget: ObjectBrushTarget;
  objectBrushRadius: number;
  stoneBrushType: StoneBrushChoice;
  treeBrushSpecies: TreeSpeciesChoice;
  manualTrees: ManualTreeItem[];
  manualStones: ManualStoneItem[];
  removedObjects: RemovedObjectMask[];
  // Per-Element Remover Brush
  removerTarget: RemoverTarget;
  removerBrushRadius: number;
  pendingRemoverStrokes: PendingRemoverStroke[];
  // Landform Generator Brush (Mountains, Mud Volcanoes, Volcanoes)
  landformKind: LandformKind;
  landformBrushRadius: number;
  landformHeight: number;
  landformCraterDepth: number;
  landformRoughness: number;
  landformFillLevel: number;
  landformFeatures: LandformFeature[];
  mountainPathsEnabled: boolean;
  mountainPathLevels: number; // 2..5 terraced levels with paths
  // Terrain Height / Smoothness Sculpt Brush
  sculptOp: SculptOp;
  sculptRadius: number;
  sculptStrength: number;
  sculptStrokes: SculptStroke[];
}

export interface BiomeStoneMixEntry {
  type: StoneTypeId;
  weight: number;
}

export interface BiomePreset {
  id: BiomeId;
  name: string;
  shortName: string;
  description: string;
  assetSummary: string;
  swatch: string;
  accentSwatch: string;
  // Terrain elevation & landform parameters
  reliefMult: number;
  ridgeWeight: number;
  duneWeight: number;
  strataWeight: number;
  elevationOffset: number;
  // Ground albedo colors (hex)
  groundPrimary: number;
  groundSecondary: number;
  groundAccent: number;
  groundLitter: number;
  pathSoil: number;
  pathEdge: number;
  craterRim: number;
  craterMud: number;
  // Ecological distribution multipliers
  pineRatioBias: number;
  densityMult: number;
  heightMult: number;
  spreadMult: number;
  rockMult: number;
  puddleMult: number;
  stoneMix: BiomeStoneMixEntry[];
  // Biome-specific special assets
  snowFoliage: boolean;
  hasCacti: boolean;
  cactusDensity: number;
  hasLilypads: boolean;
  useBasaltRocks: boolean;
  poolKind: PoolTextureKind;
  // Instance tints (hex)
  pineFoliageTints: number[];
  broadFoliageTints: number[];
  barkTint: number;
  rockTint: number;
  // Pool/puddle surface properties
  puddleLabel: string;
  puddleColor: number;
  puddleEmissive: number;
  puddleEmissiveIntensity: number;
  puddleRoughness: number;
  puddleMetalness: number;
  riverColor: number;
}

export interface LightingConfig {
  id: LightingPresetId;
  label: string;
  skyTop: number;
  skyHorizon: number;
  fogColor: number;
  fogDensity: number;
  sunColor: number;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  ambientColor: number;
  ambientIntensity: number;
  particleColor: number;
}

export interface PuddleSite {
  id: string;
  isAuto: boolean;
  indexInZone: number;
  x: number;
  z: number;
  halfSide: number;
  craterR: number;
  baseCraterR: number;
  depth: number;
  floorY: number;
  waterY: number;
  biome: BiomeId;
  zoneKey: ZoneKey;
}

export interface AutoPuddleInfo {
  id: string;
  indexInZone: number;
  zoneKey: ZoneKey;
  biome: BiomeId;
  x: number;
  z: number;
  width: number;
  defaultWidth: number;
  puddleWidth: number;
  depth: number;
}

export interface WorldStats {
  zoneCount: number;
  treeCount: number;
  pineCount: number;
  broadleafCount: number;
  cactusCount: number;
  lilypadCount: number;
  rockCount: number;
  puddleCount: number;
  autoPuddles: AutoPuddleInfo[];
  worldWidth: number;
  worldDepth: number;
}
