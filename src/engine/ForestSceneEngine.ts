import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  BIOME_PRESETS,
  getZoneCenter,
  LIGHTING_CONFIGS,
  makeZoneKey,
  MATERIAL_STYLE_PRESETS,
  ZONE_SIZE,
} from "../data/biomes";
import {
  BiomeId,
  BiomePreset,
  BrushCircle,
  BrushPoint,
  CameraPresetId,
  ExportProgressCallback,
  ExportTextureQualitySettings,
  GraphicsQuality,
  LightingPresetId,
  ObjectBrushAction,
  ObjectBrushTarget,
  PoolTextureKind,
  RemoverTarget,
  SavedCameraState,
  SavedMaterialOverride,
  SculptOp,
  StoneTypeId,
  StylePresetId,
  SurfaceZoneCategory,
  TextureTargetId,
  WorldState,
  WorldStats,
  ZoneKey,
} from "../types/world";
import {
  BiomeExportGroup,
  DEFAULT_EXPORT_TEXTURE_QUALITY,
  exportSceneFBX,
  exportSceneGLB,
  exportSceneMaterialsMat,
  exportSceneTexturesZip,
} from "./exporters";
import {
  buildZoneTerrainGeometry,
  createTreeGeometrySet,
  mergeNonIndexedGeometries,
  TreeGeometrySet,
} from "./geometry";
import { hashZoneSeed, mulberry32 } from "./noise";
import {
  EvaluatedDrawnWater,
  EvaluatedRiver,
  TerrainEvaluator,
} from "./terrainMath";
import {
  AlphaMaskCache,
  createSharedTextureLibrary,
  createZoneTerrainTexture,
  CustomTextureOverrides,
  imageFileToSeamlessTexture,
  SharedTextureLibrary,
  synthesizeProceduralMaterial,
} from "./textures";

interface TreeRecord {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotY: number;
  leanX: number;
  leanZ: number;
  phase: number;
  barkColor: THREE.Color;
  foliageColor: THREE.Color;
}

interface RockRecord {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  color: THREE.Color;
}

interface CactusRecord {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotY: number;
  leanX: number;
  leanZ: number;
  color: THREE.Color;
}

interface FloatingRecord {
  x: number;
  baseY: number;
  z: number;
  scale: number;
  rotY: number;
  phase: number;
  color: THREE.Color;
}

const ALL_STONE_TYPES: StoneTypeId[] = [
  "granite",
  "basalt",
  "sandstone",
  "slate",
  "crystal",
  "obsidian",
];

function createEmptyStoneRecords(): Record<StoneTypeId, RockRecord[]> {
  return {
    granite: [],
    basalt: [],
    sandstone: [],
    slate: [],
    crystal: [],
    obsidian: [],
  };
}

function pickBiomeStoneType(biome: BiomePreset, roll: number): StoneTypeId {
  const mix = biome.stoneMix;
  if (!mix || mix.length === 0) {
    return biome.useBasaltRocks ? "basalt" : "granite";
  }
  let acc = 0;
  for (let i = 0; i < mix.length; i++) {
    acc += mix[i].weight;
    if (roll <= acc) return mix[i].type;
  }
  return mix[mix.length - 1].type;
}

interface BiomeSceneBucket {
  biomeId: BiomeId;
  biome: BiomePreset;
  group: THREE.Group;
  terrainMeshes: THREE.Mesh[];
  poolMesh: THREE.Mesh | null;
  poolMeshes: THREE.Mesh[];
  riverMeshes: THREE.Mesh[];
  drawnWaterMeshes: THREE.Mesh[];
  pineTrunk: THREE.InstancedMesh | null;
  pineFoliage: THREE.InstancedMesh | null;
  broadTrunk: THREE.InstancedMesh | null;
  broadCanopy: THREE.InstancedMesh | null;
  cacti: THREE.InstancedMesh | null;
  stoneMeshes: THREE.InstancedMesh[];
  lilypads: THREE.InstancedMesh | null;
  lotusBlossoms: THREE.InstancedMesh | null;
  pines: TreeRecord[];
  broads: TreeRecord[];
  cactusRecords: CactusRecord[];
  stoneRecords: Record<StoneTypeId, RockRecord[]>;
  lilypadRecords: FloatingRecord[];
  lotusRecords: FloatingRecord[];
}

export interface EngineCallbacks {
  onStatsChange?: (stats: WorldStats) => void;
  onPlaceCustomPuddle?: (x: number, z: number) => void;
  onSelectZoneFromViewport?: (zoneKey: ZoneKey, multiSelect: boolean) => void;
  onCameraChange?: () => void;
  onContextLostChange?: (lost: boolean) => void;
  onAppendBiomeStrokes?: (circles: BrushCircle[]) => void;
  onCommitManualPath?: (points: BrushPoint[]) => void;
  onCommitManualRiver?: (points: BrushPoint[]) => void;
  onCommitDrawnWater?: (circles: BrushCircle[]) => void;
  onApplyObjectBrush?: (
    action: ObjectBrushAction,
    target: ObjectBrushTarget,
    circles: BrushCircle[]
  ) => void;
  onCommitSculptStroke?: (
    op: SculptOp,
    strength: number,
    targetY: number,
    circles: BrushCircle[]
  ) => void;
  onCommitLandform?: (circles: BrushCircle[]) => void;
  onAppendRemoverStroke?: (
    target: RemoverTarget,
    circles: BrushCircle[]
  ) => void;
}

const PARTICLE_COUNT = 260;

// Reusable scratch objects outside the animation loop (zero GC)
const _animDummy = new THREE.Object3D();
const _targetCamPos = new THREE.Vector3();
const _targetCtrlPos = new THREE.Vector3();
const _pointerNdc = new THREE.Vector2();

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement("canvas");
    const gl =
      probeCanvas.getContext("webgl2") || probeCanvas.getContext("webgl");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class ForestSceneEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private state: WorldState;
  private isSoftwareGl: boolean;
  private maxAnisotropy: number;

  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private controls: OrbitControls;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;

  private skyMat: THREE.ShaderMaterial;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private ambientLight: THREE.AmbientLight;

  private particleGeo: THREE.BufferGeometry;
  private particleMat: THREE.PointsMaterial;
  private particlePoints: THREE.Points;
  private particleBasePos: Float32Array;

  private forestGroup: THREE.Group;
  private selectionOutlines: THREE.LineLoop[] = [];

  // Interactive 3D Sketching Overlay (cursor ring + pending biome strokes + active drag stroke)
  private previewGroup: THREE.Group;
  private pendingBiomePreviewGroup: THREE.Group;
  private activeStrokePreviewGroup: THREE.Group;
  private brushCursorLine: THREE.LineLoop | null = null;
  private puddleOuterHighlightLine: THREE.LineLoop | null = null;
  private puddleInnerHighlightLine: THREE.LineLoop | null = null;
  private isDrawingStroke = false;
  private activeSculptTargetY = 0;
  private activeStrokePoints: BrushPoint[] = [];
  private activeStrokeCircles: BrushCircle[] = [];

  private alphaCache: AlphaMaskCache = { pine: null, broadleaf: null };
  private sharedTextures: SharedTextureLibrary;
  private customOverrides: CustomTextureOverrides = {
    terrain: null,
    path: null,
    mud: null,
    bark: null,
    pine: null,
    broadleaf: null,
    rock: null,
  };
  private customMaterialRecords: Partial<
    Record<TextureTargetId, SavedMaterialOverride>
  > = {};
  private sharedGeos: TreeGeometrySet;

  private evaluator: TerrainEvaluator;
  private terrainMeshes: THREE.Mesh[] = [];
  private biomeBuckets = new Map<BiomeId, BiomeSceneBucket>();
  private magmaPoolMaterials: THREE.MeshStandardMaterial[] = [];

  private clock = new THREE.Clock();
  private frameId = 0;
  private disposed = false;
  private camTransitionActive = false;

  private raycaster = new THREE.Raycaster();
  private pointerDownPos: { x: number; y: number } | null = null;

  private boundResize: () => void;
  private boundControlsEnd: () => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundPointerLeave: () => void;
  private boundContextLost: (e: Event) => void;
  private boundContextRestored: () => void;

  constructor(
    container: HTMLElement,
    initialState: WorldState,
    callbacks: EngineCallbacks = {}
  ) {
    this.container = container;
    this.state = initialState;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.scene = new THREE.Scene();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(48, width / height, 0.2, 1600);
    this.camera.position.set(28, 20, 30);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2)
    );
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.maxAnisotropy = Math.min(
      8,
      this.renderer.capabilities.getMaxAnisotropy()
    );

    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.envRenderTarget = pmremGenerator.fromScene(
      new RoomEnvironment(),
      0.04
    );
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.28;
    pmremGenerator.dispose();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.065;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 680;
    this.controls.target.set(0, 2.0, 0);
    this.controls.addEventListener("start", () => {
      this.camTransitionActive = false;
    });

    // Sky dome shader
    const skyGeo = new THREE.SphereGeometry(920, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x3b6088) },
        bottomColor: { value: new THREE.Color(0xf4a867) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPos;
        void main() {
          float h = normalize(vWorldPos).y;
          float t = pow(max(h, 0.0), 0.55);
          gl_FragColor = vec4(mix(bottomColor, topColor, t), 1.0);
        }
      `,
    });
    const skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    skyMesh.name = "Sky_Dome";
    this.scene.add(skyMesh);

    // 3-point outdoor lighting rig
    this.sunLight = new THREE.DirectionalLight(0xffd29d, 1.75);
    this.sunLight.position.set(56, 40, 34);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 720;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0xffe4bd, 0x3e4b2b, 0.72);
    this.scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight(0x564838, 0.28);
    this.scene.add(this.ambientLight);

    this.sharedTextures = createSharedTextureLibrary(
      this.alphaCache,
      this.maxAnisotropy
    );
    this.sharedGeos = createTreeGeometrySet(this.state);

    // Floating pollen / ambient motes
    this.particleGeo = new THREE.BufferGeometry();
    this.particleBasePos = new Float32Array(PARTICLE_COUNT * 3);
    const particlePos = new Float32Array(PARTICLE_COUNT * 3);
    const pRng = mulberry32(9911);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const x = (pRng() - 0.5) * 80;
      const y = 1.4 + pRng() * 14;
      const z = (pRng() - 0.5) * 80;
      this.particleBasePos[i * 3] = x;
      this.particleBasePos[i * 3 + 1] = y;
      this.particleBasePos[i * 3 + 2] = z;
      particlePos[i * 3] = x;
      particlePos[i * 3 + 1] = y;
      particlePos[i * 3 + 2] = z;
    }
    this.particleGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(particlePos, 3)
    );
    this.particleMat = new THREE.PointsMaterial({
      color: 0xfff3b0,
      size: 0.48,
      map: this.sharedTextures.particle,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.particlePoints = new THREE.Points(this.particleGeo, this.particleMat);
    this.particlePoints.visible = this.state.pollenEnabled;
    this.scene.add(this.particlePoints);

    this.forestGroup = new THREE.Group();
    this.forestGroup.name = "World_Root";
    this.scene.add(this.forestGroup);

    // Dedicated preview overlay group (never exported)
    this.previewGroup = new THREE.Group();
    this.previewGroup.name = "Sketch_Preview_Overlay";
    this.pendingBiomePreviewGroup = new THREE.Group();
    this.activeStrokePreviewGroup = new THREE.Group();
    this.previewGroup.add(
      this.pendingBiomePreviewGroup,
      this.activeStrokePreviewGroup
    );
    this.scene.add(this.previewGroup);

    this.evaluator = new TerrainEvaluator(this.state);
    this.applyGraphicsQuality(this.state.graphicsQuality);
    this.applyLighting(this.state.lighting);
    this.rebuildWorld();
    this.setCameraPreset("overview", true);
    this.syncControlsForBrushMode();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.boundResize = this.handleResize.bind(this);
    this.boundControlsEnd = () => {
      this.callbacks.onCameraChange?.();
    };
    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerMove = this.handlePointerMove.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    this.boundPointerLeave = this.handlePointerLeave.bind(this);
    this.boundContextLost = (e: Event) => {
      e.preventDefault();
      this.callbacks.onContextLostChange?.(true);
    };
    this.boundContextRestored = () => {
      this.callbacks.onContextLostChange?.(false);
    };

    window.addEventListener("resize", this.boundResize);
    this.controls.addEventListener("end", this.boundControlsEnd);
    this.renderer.domElement.addEventListener(
      "pointerdown",
      this.boundPointerDown
    );
    this.renderer.domElement.addEventListener(
      "pointermove",
      this.boundPointerMove
    );
    window.addEventListener("pointerup", this.boundPointerUp);
    this.renderer.domElement.addEventListener(
      "pointerleave",
      this.boundPointerLeave
    );
    this.renderer.domElement.addEventListener(
      "webglcontextlost",
      this.boundContextLost
    );
    this.renderer.domElement.addEventListener(
      "webglcontextrestored",
      this.boundContextRestored
    );

    this.startLoop();
  }

  private syncControlsForBrushMode(): void {
    const isPickChunk = this.state.chunkPickActive;
    const isBrush = this.state.brushMode !== "orbit" && !isPickChunk;
    this.renderer.domElement.classList.toggle(
      "click-map-cursor",
      isBrush || isPickChunk || this.state.puddleMode === "custom"
    );
    // In brush mode: Left-drag sketches directly on terrain, Right-drag orbits, Wheel zooms
    this.controls.mouseButtons = isBrush
      ? {
          LEFT: null as unknown as THREE.MOUSE,
          MIDDLE: THREE.MOUSE.DOLLY,
          RIGHT: THREE.MOUSE.ROTATE,
        }
      : {
          LEFT: THREE.MOUSE.ROTATE,
          MIDDLE: THREE.MOUSE.DOLLY,
          RIGHT: THREE.MOUSE.PAN,
        };
    if (!isBrush && this.brushCursorLine) {
      this.brushCursorLine.visible = false;
    }
  }

  public updateState(
    nextState: WorldState,
    options: {
      rebuildWorld?: boolean;
      rebuildTreeGeos?: boolean;
      updateLighting?: boolean;
      updateGraphics?: boolean;
      updateSelectionOutline?: boolean;
      updatePendingBiomePreview?: boolean;
    } = {}
  ): void {
    const qualityChanged =
      options.updateGraphics ||
      nextState.graphicsQuality !== this.state.graphicsQuality;
    const fogChanged = nextState.fogEnabled !== this.state.fogEnabled;

    this.state = nextState;
    this.particlePoints.visible = nextState.pollenEnabled;
    this.syncControlsForBrushMode();

    if (qualityChanged) {
      this.applyGraphicsQuality(nextState.graphicsQuality);
    }

    if (options.updateLighting || fogChanged) {
      this.applyLighting(nextState.lighting);
    }

    if (options.rebuildTreeGeos) {
      this.disposeTreeGeos();
      this.sharedGeos = createTreeGeometrySet(nextState);
    }

    if (options.rebuildWorld || qualityChanged) {
      this.rebuildWorld();
    } else if (options.updateSelectionOutline) {
      this.rebuildSelectionOutline();
    }

    if (options.updatePendingBiomePreview || options.rebuildWorld) {
      this.rebuildPendingBiomePreview();
    }
  }

  public applyGraphicsQuality(quality: GraphicsQuality): void {
    const targetDpr = this.isSoftwareGl
      ? 1
      : quality === "low"
      ? 1
      : quality === "medium"
      ? Math.min(window.devicePixelRatio, 1.5)
      : Math.min(window.devicePixelRatio, 2);

    this.renderer.setPixelRatio(targetDpr);
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height);

    const enableShadows = !this.isSoftwareGl && quality !== "low";
    this.renderer.shadowMap.enabled = enableShadows;
    this.sunLight.castShadow = enableShadows;
    if (enableShadows) {
      const mapSize = quality === "high" ? 2048 : 1024;
      if (this.sunLight.shadow.mapSize.width !== mapSize) {
        this.sunLight.shadow.mapSize.set(mapSize, mapSize);
        if (this.sunLight.shadow.map) {
          this.sunLight.shadow.map.dispose();
          this.sunLight.shadow.map = null;
        }
      }
    }
    this.renderer.shadowMap.needsUpdate = true;

    const particleBudget =
      quality === "low" ? 85 : quality === "medium" ? 170 : PARTICLE_COUNT;
    this.particleGeo.setDrawRange(0, particleBudget);
  }

  public applyLighting(presetId: LightingPresetId): void {
    const cfg = LIGHTING_CONFIGS[presetId] || LIGHTING_CONFIGS.golden;
    this.skyMat.uniforms.topColor.value.setHex(cfg.skyTop);
    this.skyMat.uniforms.bottomColor.value.setHex(cfg.skyHorizon);

    const span = Math.max(
      ZONE_SIZE,
      this.evaluator
        ? Math.max(this.evaluator.bounds.width, this.evaluator.bounds.depth)
        : ZONE_SIZE
    );
    const fogScale = Math.min(1, ZONE_SIZE / span);
    const worldCenter = this.evaluator
      ? [this.evaluator.bounds.centerX, this.evaluator.bounds.centerZ]
      : [0, 0];
    const lightReach = Math.max(1, span / (ZONE_SIZE * 2));

    if (this.state.fogEnabled) {
      const adjustedFog = cfg.fogDensity * (0.28 + 0.72 * fogScale);
      this.scene.fog = new THREE.FogExp2(cfg.fogColor, adjustedFog);
    } else {
      this.scene.fog = null;
    }

    this.sunLight.color.setHex(cfg.sunColor);
    this.sunLight.intensity = cfg.sunIntensity;
    this.sunLight.position.set(
      worldCenter[0] + cfg.sunPos[0] * lightReach,
      cfg.sunPos[1] * Math.max(1, lightReach * 0.85),
      worldCenter[1] + cfg.sunPos[2] * lightReach
    );
    this.hemiLight.color.setHex(cfg.hemiSky);
    this.hemiLight.groundColor.setHex(cfg.hemiGround);
    this.hemiLight.intensity = cfg.hemiIntensity;
    this.ambientLight.color.setHex(cfg.ambientColor);
    this.ambientLight.intensity = cfg.ambientIntensity;
    this.particleMat.color.setHex(cfg.particleColor);
  }

  public getCameraState(preset: CameraPresetId): SavedCameraState {
    return {
      pos: [
        this.camera.position.x,
        this.camera.position.y,
        this.camera.position.z,
      ],
      target: [
        this.controls.target.x,
        this.controls.target.y,
        this.controls.target.z,
      ],
      preset,
    };
  }

  public setCameraState(cam: SavedCameraState): void {
    this.camTransitionActive = false;
    this.camera.position.set(cam.pos[0], cam.pos[1], cam.pos[2]);
    this.controls.target.set(cam.target[0], cam.target[1], cam.target[2]);
    this.controls.update();
  }

  public setCameraPreset(preset: CameraPresetId, instant = false): void {
    const b = this.evaluator.bounds;
    const span = Math.max(b.width, b.depth);
    const scale = span / ZONE_SIZE;

    if (preset === "overview") {
      _targetCamPos.set(
        b.centerX + 26 * scale,
        18 * Math.pow(scale, 0.85),
        b.centerZ + 28 * scale
      );
      _targetCtrlPos.set(b.centerX, 2.0, b.centerZ);
    } else if (preset === "clearing") {
      const pathX = this.evaluator.getPathCenterX(b.centerZ + 6);
      const h = this.evaluator.getTerrainHeight(pathX, b.centerZ + 6);
      _targetCamPos.set(pathX + 8.5, h + 3.6, b.centerZ + 14.5);
      _targetCtrlPos.set(pathX, h + 1.8, b.centerZ - 2.0);
    } else if (preset === "canopy") {
      _targetCamPos.set(
        b.centerX - 16 * Math.min(1.6, scale),
        10.5,
        b.centerZ + 18 * Math.min(1.6, scale)
      );
      _targetCtrlPos.set(b.centerX + 2, 5.2, b.centerZ - 3);
    } else if (preset === "zone") {
      const sel = this.state.zones[this.state.selectedZone];
      const zc = sel ? getZoneCenter(sel.gx, sel.gz) : { x: 0, z: 0 };
      const h = this.evaluator.getTerrainHeight(zc.x, zc.z);
      _targetCamPos.set(zc.x + 24, h + 18, zc.z + 26);
      _targetCtrlPos.set(zc.x, h + 1.8, zc.z);
    }

    if (instant) {
      this.camera.position.copy(_targetCamPos);
      this.controls.target.copy(_targetCtrlPos);
      this.controls.update();
      this.camTransitionActive = false;
    } else {
      this.camTransitionActive = true;
    }
  }

  public focusZone(zoneKey: ZoneKey): void {
    const z = this.state.zones[zoneKey];
    if (!z) return;
    const zc = getZoneCenter(z.gx, z.gz);
    const h = this.evaluator.getTerrainHeight(zc.x, zc.z);
    _targetCamPos.set(zc.x + 24, h + 18, zc.z + 26);
    _targetCtrlPos.set(zc.x, h + 1.8, zc.z);
    this.camTransitionActive = true;
  }

  public focusWorldPoint(x: number, z: number, width = 10): void {
    const h = this.evaluator.getTerrainHeight(x, z);
    const dist = Math.max(10, Math.min(34, width * 1.45 + 6));
    _targetCamPos.set(x + dist * 0.72, h + dist * 0.78, z + dist * 0.76);
    _targetCtrlPos.set(x, h + 0.6, z);
    this.camTransitionActive = true;
  }

  public setHighlightedPuddle(
    target: { x: number; z: number; width: number } | null
  ): void {
    if (!target) {
      if (this.puddleOuterHighlightLine) {
        this.puddleOuterHighlightLine.visible = false;
      }
      if (this.puddleInnerHighlightLine) {
        this.puddleInnerHighlightLine.visible = false;
      }
      return;
    }

    const outerR = Math.max(1.1, Math.min(16.0, target.width * 0.5));
    const innerR = outerR / 1.56;
    const segs = 44;

    const buildRingPts = (radius: number, yOffset: number): THREE.Vector3[] => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < segs; i++) {
        const ang = (i / segs) * Math.PI * 2;
        const rx = target.x + Math.cos(ang) * radius;
        const rz = target.z + Math.sin(ang) * radius;
        const ry = this.evaluator.getSurfacePreviewY(rx, rz) + yOffset;
        pts.push(new THREE.Vector3(rx, ry, rz));
      }
      return pts;
    };

    const outerPts = buildRingPts(outerR, 0.34);
    const innerPts = buildRingPts(innerR, 0.38);

    if (!this.puddleOuterHighlightLine) {
      const geo = new THREE.BufferGeometry().setFromPoints(outerPts);
      const mat = new THREE.LineBasicMaterial({
        color: new THREE.Color("#38bdf8"),
        transparent: true,
        opacity: 0.95,
      });
      this.puddleOuterHighlightLine = new THREE.LineLoop(geo, mat);
      this.puddleOuterHighlightLine.name = "Puddle_Basin_Highlight_Outer";
      this.previewGroup.add(this.puddleOuterHighlightLine);
    } else {
      this.puddleOuterHighlightLine.geometry.setFromPoints(outerPts);
      this.puddleOuterHighlightLine.visible = true;
    }

    if (!this.puddleInnerHighlightLine) {
      const geo = new THREE.BufferGeometry().setFromPoints(innerPts);
      const mat = new THREE.LineBasicMaterial({
        color: new THREE.Color("#e0f2fe"),
        transparent: true,
        opacity: 0.85,
      });
      this.puddleInnerHighlightLine = new THREE.LineLoop(geo, mat);
      this.puddleInnerHighlightLine.name = "Puddle_Basin_Highlight_Inner";
      this.previewGroup.add(this.puddleInnerHighlightLine);
    } else {
      this.puddleInnerHighlightLine.geometry.setFromPoints(innerPts);
      this.puddleInnerHighlightLine.visible = true;
    }
  }

  public applyProceduralMaterialStyle(
    target: TextureTargetId,
    presetId: StylePresetId,
    customKeywords: string,
    explicitSeed?: number
  ): void {
    const preset =
      MATERIAL_STYLE_PRESETS.find((p) => p.id === presetId) ??
      MATERIAL_STYLE_PRESETS[0];
    const matSeed =
      explicitSeed ?? this.state.seed + Math.floor(Math.random() * 997);
    const { tex, canvas } = synthesizeProceduralMaterial(
      target,
      preset,
      customKeywords,
      matSeed,
      this.alphaCache,
      this.maxAnisotropy
    );

    if (target === "terrain" || target === "path") {
      this.customOverrides[target] = canvas;
      tex.dispose();
    } else {
      const prev = this.customOverrides[target];
      if (prev) prev.dispose();
      this.customOverrides[target] = tex;
    }
    this.customMaterialRecords[target] = {
      type: "procedural",
      presetId,
      keywords: customKeywords,
      seed: matSeed,
    };
    this.rebuildWorld();
  }

  public async applyUploadedTexture(
    target: TextureTargetId,
    file: File
  ): Promise<void> {
    const { tex, canvas } = await imageFileToSeamlessTexture(
      file,
      target,
      this.alphaCache,
      this.maxAnisotropy
    );
    if (target === "terrain" || target === "path") {
      this.customOverrides[target] = canvas;
      tex.dispose();
    } else {
      const prev = this.customOverrides[target];
      if (prev) prev.dispose();
      this.customOverrides[target] = tex;
    }
    const usePng = target === "pine" || target === "broadleaf";
    const dataUrl = usePng
      ? canvas.toDataURL("image/png")
      : canvas.toDataURL("image/webp", 0.9);
    this.customMaterialRecords[target] = {
      type: "image",
      dataUrl,
    };
    this.rebuildWorld();
  }

  public exportCustomMaterials(): Partial<
    Record<TextureTargetId, SavedMaterialOverride>
  > {
    const out: Partial<Record<TextureTargetId, SavedMaterialOverride>> = {};
    (Object.keys(this.customMaterialRecords) as TextureTargetId[]).forEach(
      (k) => {
        const rec = this.customMaterialRecords[k];
        if (rec) out[k] = { ...rec };
      }
    );
    return out;
  }

  public async restoreCustomMaterials(
    records?: Partial<Record<TextureTargetId, SavedMaterialOverride>>
  ): Promise<void> {
    this.resetCustomMaterials(false);
    if (!records || Object.keys(records).length === 0) {
      return;
    }

    const entries = Object.entries(records) as Array<
      [TextureTargetId, SavedMaterialOverride]
    >;
    let applied = false;

    for (const [target, rec] of entries) {
      if (!rec) continue;
      if (rec.type === "procedural") {
        const preset =
          MATERIAL_STYLE_PRESETS.find((p) => p.id === rec.presetId) ??
          MATERIAL_STYLE_PRESETS[0];
        const { tex, canvas } = synthesizeProceduralMaterial(
          target,
          preset,
          rec.keywords ?? "",
          rec.seed ?? this.state.seed,
          this.alphaCache,
          this.maxAnisotropy
        );
        if (target === "terrain" || target === "path") {
          this.customOverrides[target] = canvas;
          tex.dispose();
        } else {
          this.customOverrides[target] = tex;
        }
        this.customMaterialRecords[target] = { ...rec };
        applied = true;
      } else if (rec.type === "image" && typeof rec.dataUrl === "string") {
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error("Invalid saved texture"));
            el.src = rec.dataUrl;
          });
          const w = img.naturalWidth || 512;
          const h = img.naturalHeight || 512;
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) continue;
          ctx.drawImage(img, 0, 0, w, h);

          if (target === "terrain" || target === "path") {
            this.customOverrides[target] = canvas;
          } else {
            const isFoliage = target === "pine" || target === "broadleaf";
            const tex = new THREE.CanvasTexture(canvas);
            tex.wrapS = isFoliage
              ? THREE.ClampToEdgeWrapping
              : THREE.RepeatWrapping;
            tex.wrapT = isFoliage
              ? THREE.ClampToEdgeWrapping
              : THREE.RepeatWrapping;
            tex.anisotropy = this.maxAnisotropy;
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.needsUpdate = true;
            this.customOverrides[target] = tex;
          }
          this.customMaterialRecords[target] = { ...rec };
          applied = true;
        } catch {
          // Ignore unreadable saved image entries cleanly
        }
      }
    }

    if (applied && !this.disposed) {
      this.rebuildWorld();
    }
  }

  public resetCustomMaterials(rebuild = true): void {
    (["mud", "bark", "pine", "broadleaf", "rock"] as const).forEach((k) => {
      if (this.customOverrides[k]) {
        this.customOverrides[k]!.dispose();
        this.customOverrides[k] = null;
      }
    });
    this.customOverrides.terrain = null;
    this.customOverrides.path = null;
    this.customMaterialRecords = {};
    if (rebuild) {
      this.rebuildWorld();
    }
  }

  private getExportBiomeGroups(): BiomeExportGroup[] {
    const groups: BiomeExportGroup[] = [];
    this.biomeBuckets.forEach((bucket) => {
      groups.push({
        biomeId: bucket.biomeId,
        biomeName: bucket.biome.shortName,
        useBasaltRocks: bucket.biome.useBasaltRocks,
        snowFoliage: bucket.biome.snowFoliage,
        poolKind: bucket.biome.poolKind,
        terrainMeshes: bucket.terrainMeshes,
        poolMesh: bucket.poolMesh,
        poolMeshes: bucket.poolMeshes,
        riverMeshes: bucket.riverMeshes,
        drawnWaterMeshes: bucket.drawnWaterMeshes,
        pineTrunk: bucket.pineTrunk,
        pineFoliage: bucket.pineFoliage,
        broadTrunk: bucket.broadTrunk,
        broadCanopy: bucket.broadCanopy,
        cacti: bucket.cacti,
        stoneMeshes: bucket.stoneMeshes,
        lilypads: bucket.lilypads,
        lotusBlossoms: bucket.lotusBlossoms,
      });
    });
    return groups;
  }

  public async exportGLB(
    textureQuality: ExportTextureQualitySettings = DEFAULT_EXPORT_TEXTURE_QUALITY,
    onProgress?: ExportProgressCallback,
    signal?: AbortSignal
  ): Promise<{ filename: string; cancelled: boolean }> {
    return exportSceneGLB({
      seed: this.state.seed,
      biomeGroups: this.getExportBiomeGroups(),
      textures: this.sharedTextures,
      customOverrides: this.customOverrides,
      evaluator: this.evaluator,
      textureQuality,
      separateSurfaceZones: this.state.separateSurfaceZones,
      onProgress,
      signal,
    });
  }

  public async exportFBX(
    textureQuality: ExportTextureQualitySettings = DEFAULT_EXPORT_TEXTURE_QUALITY,
    onProgress?: ExportProgressCallback,
    signal?: AbortSignal
  ): Promise<{
    filename: string;
    meshCount: number;
    cancelled: boolean;
  }> {
    return exportSceneFBX({
      seed: this.state.seed,
      biomeGroups: this.getExportBiomeGroups(),
      textures: this.sharedTextures,
      customOverrides: this.customOverrides,
      evaluator: this.evaluator,
      textureQuality,
      separateSurfaceZones: this.state.separateSurfaceZones,
      onProgress,
      signal,
    });
  }

  public async exportTexturesZip(
    textureQuality: ExportTextureQualitySettings = DEFAULT_EXPORT_TEXTURE_QUALITY,
    onProgress?: ExportProgressCallback,
    signal?: AbortSignal
  ): Promise<{
    filename: string;
    count: number;
    cancelled: boolean;
  }> {
    return exportSceneTexturesZip({
      seed: this.state.seed,
      biomeGroups: this.getExportBiomeGroups(),
      textures: this.sharedTextures,
      customOverrides: this.customOverrides,
      evaluator: this.evaluator,
      textureQuality,
      separateSurfaceZones: this.state.separateSurfaceZones,
      onProgress,
      signal,
    });
  }

  public async exportMaterialsMat(
    textureQuality: ExportTextureQualitySettings = DEFAULT_EXPORT_TEXTURE_QUALITY,
    onProgress?: ExportProgressCallback,
    signal?: AbortSignal
  ): Promise<{
    filename: string;
    materialCount: number;
    textureCount: number;
    cancelled: boolean;
  }> {
    return exportSceneMaterialsMat({
      seed: this.state.seed,
      biomeGroups: this.getExportBiomeGroups(),
      textures: this.sharedTextures,
      customOverrides: this.customOverrides,
      evaluator: this.evaluator,
      textureQuality,
      separateSurfaceZones: this.state.separateSurfaceZones,
      onProgress,
      signal,
    });
  }

  private isSharedGeometry(geo: THREE.BufferGeometry): boolean {
    return (
      geo === this.sharedGeos.pineTrunk ||
      geo === this.sharedGeos.pineFoliage ||
      geo === this.sharedGeos.broadTrunk ||
      geo === this.sharedGeos.broadCanopy ||
      geo === this.sharedGeos.rock ||
      geo === this.sharedGeos.basaltRock ||
      geo === this.sharedGeos.sandstoneRock ||
      geo === this.sharedGeos.slateRock ||
      geo === this.sharedGeos.crystalRock ||
      geo === this.sharedGeos.obsidianRock ||
      geo === this.sharedGeos.cactus ||
      geo === this.sharedGeos.lilypad ||
      geo === this.sharedGeos.lotus
    );
  }

  private clearGroupChildren(grp: THREE.Group): void {
    const mats = new Set<THREE.Material>();
    grp.traverse((obj) => {
      if (obj === grp) return;
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => mats.add(m));
          } else {
            mats.add(obj.material);
          }
        }
      }
    });
    mats.forEach((m) => m.dispose());
    while (grp.children.length > 0) grp.remove(grp.children[0]);
  }

  private clearForestGroup(): void {
    const disposedMats = new Set<THREE.Material>();
    const terrainSet = new Set<THREE.Object3D>(this.terrainMeshes);

    this.forestGroup.traverse((obj) => {
      if (obj === this.forestGroup) return;
      if (obj instanceof THREE.Mesh) {
        if (obj.geometry && !this.isSharedGeometry(obj.geometry)) {
          obj.geometry.dispose();
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material)
            ? obj.material
            : [obj.material];
          mats.forEach((m) => {
            if (!disposedMats.has(m)) {
              disposedMats.add(m);
              if (
                m instanceof THREE.MeshStandardMaterial &&
                m.map &&
                terrainSet.has(obj)
              ) {
                m.map.dispose();
              }
              m.dispose();
            }
          });
        }
      } else if (obj instanceof THREE.Line) {
        obj.geometry.dispose();
        if (obj.material instanceof THREE.Material) obj.material.dispose();
      }
    });

    while (this.forestGroup.children.length > 0) {
      this.forestGroup.remove(this.forestGroup.children[0]);
    }

    this.terrainMeshes = [];
    this.biomeBuckets.clear();
    this.magmaPoolMaterials = [];
    this.selectionOutlines = [];
  }

  private getOrCreateBiomeBucket(biomeId: BiomeId): BiomeSceneBucket {
    const existing = this.biomeBuckets.get(biomeId);
    if (existing) return existing;
    const biome = BIOME_PRESETS[biomeId];
    const group = new THREE.Group();
    group.name = `Biome_${biome.shortName}`;
    this.forestGroup.add(group);
    const bucket: BiomeSceneBucket = {
      biomeId,
      biome,
      group,
      terrainMeshes: [],
      poolMesh: null,
      poolMeshes: [],
      riverMeshes: [],
      drawnWaterMeshes: [],
      pineTrunk: null,
      pineFoliage: null,
      broadTrunk: null,
      broadCanopy: null,
      cacti: null,
      stoneMeshes: [],
      lilypads: null,
      lotusBlossoms: null,
      pines: [],
      broads: [],
      cactusRecords: [],
      stoneRecords: createEmptyStoneRecords(),
      lilypadRecords: [],
      lotusRecords: [],
    };
    this.biomeBuckets.set(biomeId, bucket);
    return bucket;
  }

  private createPoolMaterialForBiome(
    biome: BiomePreset
  ): THREE.MeshStandardMaterial {
    if (biome.poolKind === "ice") {
      return new THREE.MeshStandardMaterial({
        map: this.customOverrides.mud ?? this.sharedTextures.poolIce,
        bumpMap: this.sharedTextures.poolIceBump,
        bumpScale: 0.045,
        color: new THREE.Color(biome.puddleColor),
        emissive: new THREE.Color(biome.puddleEmissive),
        emissiveIntensity: biome.puddleEmissiveIntensity,
        roughness: biome.puddleRoughness,
        metalness: biome.puddleMetalness,
      });
    }
    if (biome.poolKind === "quicksand") {
      return new THREE.MeshStandardMaterial({
        map: this.customOverrides.mud ?? this.sharedTextures.poolQuicksand,
        bumpMap: this.sharedTextures.poolQuicksandBump,
        bumpScale: 0.04,
        color: new THREE.Color(biome.puddleColor),
        roughness: biome.puddleRoughness,
        metalness: biome.puddleMetalness,
      });
    }
    if (biome.poolKind === "bog") {
      return new THREE.MeshStandardMaterial({
        map: this.customOverrides.mud ?? this.sharedTextures.poolBog,
        bumpMap: this.sharedTextures.poolBogBump,
        bumpScale: 0.025,
        color: new THREE.Color(biome.puddleColor),
        roughness: biome.puddleRoughness,
        metalness: biome.puddleMetalness,
      });
    }
    if (biome.poolKind === "magma") {
      const mat = new THREE.MeshStandardMaterial({
        map: this.customOverrides.mud ?? this.sharedTextures.poolMagma,
        emissiveMap: this.sharedTextures.poolMagmaEmissive,
        bumpMap: this.sharedTextures.poolMagmaBump,
        bumpScale: 0.06,
        color: new THREE.Color(0xffffff),
        emissive: new THREE.Color(biome.puddleEmissive),
        emissiveIntensity: biome.puddleEmissiveIntensity,
        roughness: biome.puddleRoughness,
        metalness: biome.puddleMetalness,
      });
      this.magmaPoolMaterials.push(mat);
      return mat;
    }

    return new THREE.MeshStandardMaterial({
      map: this.customOverrides.mud ?? this.sharedTextures.mud,
      bumpMap: this.sharedTextures.mudBump,
      bumpScale: 0.03,
      color: new THREE.Color(biome.puddleColor),
      emissive: new THREE.Color(biome.puddleEmissive),
      emissiveIntensity: biome.puddleEmissiveIntensity,
      roughness: biome.puddleRoughness,
      metalness: biome.puddleMetalness,
    });
  }

  /**
   * Builds a contoured 3D river ribbon that follows terrain slopes along its
   * spine with ZERO cross-subdivision (strictly 2 vertices per cross-section:
   * left bank and right bank, connected as a single continuous quad strip).
   */
  private buildContouredRiverGeometry(
    river: EvaluatedRiver
  ): THREE.BufferGeometry {
    const samples = river.samples;
    const count = samples.length;
    const positions = new Float32Array(count * 2 * 3);
    const uvs = new Float32Array(count * 2 * 2);
    const colors = new Float32Array(count * 2 * 3);
    const indices: number[] = [];

    const tmpCol = new THREE.Color();
    const writeBlendedRiverColor = (
      vx: number,
      vz: number,
      vertIdx: number
    ): void => {
      const weights = this.evaluator.getBiomeBlendAt(vx, vz);
      let r = 0;
      let g = 0;
      let b = 0;
      let wSum = 0;
      for (let wIdx = 0; wIdx < weights.length; wIdx++) {
        const entry = weights[wIdx];
        tmpCol.setHex(entry.biome.riverColor);
        r += tmpCol.r * entry.weight;
        g += tmpCol.g * entry.weight;
        b += tmpCol.b * entry.weight;
        wSum += entry.weight;
      }
      if (wSum > 0.0001) {
        r /= wSum;
        g /= wSum;
        b /= wSum;
      } else {
        tmpCol.setHex(BIOME_PRESETS[river.dominantBiome].riverColor);
        r = tmpCol.r;
        g = tmpCol.g;
        b = tmpCol.b;
      }
      colors[vertIdx * 3] = r;
      colors[vertIdx * 3 + 1] = g;
      colors[vertIdx * 3 + 2] = b;
    };

    for (let i = 0; i < count; i++) {
      const s = samples[i];
      const effRem = this.evaluator.getRiverEffectiveRemovalFactor(
        s.x,
        s.z,
        river.isManual
      );
      const mountainTaper = river.isManual
        ? 1.0
        : Math.max(0.18, 1.0 - effRem * 0.85);
      const widthScale =
        (river.isManual ? Math.max(0.32, s.endFade) : 1.0) * mountainTaper;
      const edgeW = s.halfWidth * 1.26 * widthScale;

      const lx = s.x - s.nx * edgeW;
      const lz = s.z - s.nz * edgeW;
      const rx = s.x + s.nx * edgeW;
      const rz = s.z + s.nz * edgeW;

      const viL = i * 2;
      const viR = i * 2 + 1;

      positions[viL * 3] = lx;
      positions[viL * 3 + 1] = s.waterY;
      positions[viL * 3 + 2] = lz;

      positions[viR * 3] = rx;
      positions[viR * 3 + 1] = s.waterY;
      positions[viR * 3 + 2] = rz;

      writeBlendedRiverColor(lx, lz, viL);
      writeBlendedRiverColor(rx, rz, viR);

      const vCoord = s.arcLen * 0.22;
      uvs[viL * 2] = 0;
      uvs[viL * 2 + 1] = vCoord;
      uvs[viR * 2] = 1;
      uvs[viR * 2 + 1] = vCoord;

      if (i < count - 1) {
        const sNext = samples[i + 1];
        const mx = (s.x + sNext.x) * 0.5;
        const mz = (s.z + sNext.z) * 0.5;
        if (
          this.evaluator.getRiverEffectiveRemovalFactor(
            mx,
            mz,
            river.isManual
          ) > 0.45
        ) {
          continue;
        }
        const a = viL;
        const b = viR;
        const c = viL + 2;
        const d = viR + 2;
        // Upward-facing winding (Y+)
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Builds a custom painted lake/pond surface clipped neatly to the painted
   * stroke footprint so water sits flush inside its carved basin banks.
   */
  private buildDrawnWaterGeometry(
    water: EvaluatedDrawnWater
  ): THREE.BufferGeometry {
    const pad = 1.1;
    const minX = water.minX + 1.8;
    const maxX = water.maxX - 1.8;
    const minZ = water.minZ + 1.8;
    const maxZ = water.maxZ - 1.8;
    const spanX = Math.max(2, maxX - minX);
    const spanZ = Math.max(2, maxZ - minZ);
    const step = Math.max(0.55, Math.min(1.1, Math.max(spanX, spanZ) / 36));
    const nx = Math.max(6, Math.min(54, Math.ceil(spanX / step)));
    const nz = Math.max(6, Math.min(54, Math.ceil(spanZ / step)));
    const dx = spanX / nx;
    const dz = spanZ / nz;

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];

    const pushVert = (vx: number, vz: number) => {
      positions.push(vx, water.waterY, vz);
      normals.push(0, 1, 0);
      uvs.push(vx * 0.14, vz * 0.14);
    };

    for (let iz = 0; iz < nz; iz++) {
      const z0 = minZ + iz * dz;
      const z1 = z0 + dz;
      const zm = (z0 + z1) * 0.5;
      for (let ix = 0; ix < nx; ix++) {
        const x0 = minX + ix * dx;
        const x1 = x0 + dx;
        const xm = (x0 + x1) * 0.5;
        if (this.evaluator.getDrawnWaterSignedDist(water, xm, zm) <= pad) {
          // Two upward-facing triangles
          pushVert(x0, z0);
          pushVert(x0, z1);
          pushVert(x1, z0);

          pushVert(x1, z0);
          pushVert(x0, z1);
          pushVert(x1, z1);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3)
    );
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    return geo;
  }

  private rebuildSelectionOutline(): void {
    for (const loop of this.selectionOutlines) {
      this.forestGroup.remove(loop);
      loop.geometry.dispose();
      (loop.material as THREE.Material).dispose();
    }
    this.selectionOutlines = [];

    const selectedKeys =
      this.state.selectedZones && this.state.selectedZones.length > 0
        ? this.state.selectedZones
        : [this.state.selectedZone];
    const shouldShow =
      this.evaluator.activeZones.length > 1 ||
      this.state.chunkPickActive ||
      selectedKeys.length > 1;
    if (!shouldShow) return;

    const half = ZONE_SIZE * 0.5 - 0.35;
    const stepsPerEdge = 24;

    selectedKeys.forEach((zKey, idx) => {
      const sel = this.state.zones[zKey];
      if (!sel) return;

      const zc = getZoneCenter(sel.gx, sel.gz);
      const pts: THREE.Vector3[] = [];
      const addEdge = (x0: number, z0: number, x1: number, z1: number) => {
        for (let i = 0; i < stepsPerEdge; i++) {
          const t = i / stepsPerEdge;
          const x = x0 + (x1 - x0) * t;
          const z = z0 + (z1 - z0) * t;
          const y = this.evaluator.getTerrainHeight(x, z) + 0.34;
          pts.push(new THREE.Vector3(x, y, z));
        }
      };

      addEdge(zc.x - half, zc.z - half, zc.x + half, zc.z - half);
      addEdge(zc.x + half, zc.z - half, zc.x + half, zc.z + half);
      addEdge(zc.x + half, zc.z + half, zc.x - half, zc.z + half);
      addEdge(zc.x - half, zc.z + half, zc.x - half, zc.z - half);

      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const biome = BIOME_PRESETS[sel.biome];
      const mat = new THREE.LineBasicMaterial({
        color: new THREE.Color(biome.accentSwatch),
        transparent: true,
        opacity: 0.95,
        depthTest: true,
      });
      const loop = new THREE.LineLoop(geo, mat);
      loop.name = `Selected_Zone_Highlight_${idx}`;
      this.forestGroup.add(loop);
      this.selectionOutlines.push(loop);
    });
  }

  // ---- Interactive 3D Sketch Preview Meshes ----
  private buildTerrainConformingCirclePatch(
    cx: number,
    cz: number,
    radius: number,
    colorHex: string,
    opacity = 0.42
  ): THREE.Mesh {
    const segs = 18;
    const positions: number[] = [];
    const indices: number[] = [];

    const centerY = this.evaluator.getSurfacePreviewY(cx, cz) + 0.24;
    positions.push(cx, centerY, cz);

    for (let i = 0; i < segs; i++) {
      const ang = (i / segs) * Math.PI * 2;
      const rx = cx + Math.cos(ang) * radius;
      const rz = cz + Math.sin(ang) * radius;
      const ry = this.evaluator.getSurfacePreviewY(rx, rz) + 0.24;
      positions.push(rx, ry, rz);
      const next = i === segs - 1 ? 1 : i + 2;
      indices.push(0, next, i + 1);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3)
    );
    geo.setIndex(indices);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    return new THREE.Mesh(geo, mat);
  }

  private buildTerrainConformingRibbonMesh(
    pts: BrushPoint[],
    halfW: number,
    colorVal: string | number,
    opacity = 0.62
  ): THREE.Mesh | null {
    if (!pts || pts.length < 2) return null;
    const positions: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const len = Math.hypot(tx, tz) || 1;
      tx /= len;
      tz /= len;
      const nx = -tz;
      const nz = tx;

      const lx = pts[i].x - nx * halfW;
      const lz = pts[i].z - nz * halfW;
      const rx = pts[i].x + nx * halfW;
      const rz = pts[i].z + nz * halfW;
      const ly = this.evaluator.getTerrainHeight(lx, lz) + 0.28;
      const ry = this.evaluator.getTerrainHeight(rx, rz) + 0.28;
      positions.push(lx, ly, lz, rx, ry, rz);

      if (i < pts.length - 1) {
        const a = i * 2;
        const b = i * 2 + 1;
        const c = a + 2;
        const d = b + 2;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3)
    );
    geo.setIndex(indices);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorVal),
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    return new THREE.Mesh(geo, mat);
  }

  private rebuildPendingBiomePreview(): void {
    this.clearGroupChildren(this.pendingBiomePreviewGroup);

    // 1. Pending Biome Paint strokes
    const circles = this.state.pendingBiomeStrokes;
    if (circles && circles.length > 0) {
      const biome =
        BIOME_PRESETS[this.state.drawnBiomeTarget] ?? BIOME_PRESETS.alpine;
      for (let i = 0; i < circles.length; i++) {
        const c = circles[i];
        this.pendingBiomePreviewGroup.add(
          this.buildTerrainConformingCirclePatch(
            c.x,
            c.z,
            c.radius,
            biome.accentSwatch,
            0.44
          )
        );
      }
    }

    // 2. Pending Manual Paths (awaiting Apply)
    const pendingPaths = this.state.pendingManualPaths ?? [];
    for (let i = 0; i < pendingPaths.length; i++) {
      const mp = pendingPaths[i];
      const ribbon = this.buildTerrainConformingRibbonMesh(
        mp.points,
        mp.width * 0.5,
        0xe5b884,
        0.64
      );
      if (ribbon) this.pendingBiomePreviewGroup.add(ribbon);
    }

    // 3. Pending Manual Rivers (awaiting Apply)
    const pendingRivers = this.state.pendingManualRivers ?? [];
    for (let i = 0; i < pendingRivers.length; i++) {
      const mr = pendingRivers[i];
      if (!mr.points || mr.points.length < 2) continue;
      const mid = mr.points[Math.floor(mr.points.length * 0.5)];
      const col = this.evaluator.getDominantBiomeAt(mid.x, mid.z).riverColor;
      const ribbon = this.buildTerrainConformingRibbonMesh(
        mr.points,
        mr.width * 0.5,
        col,
        0.64
      );
      if (ribbon) this.pendingBiomePreviewGroup.add(ribbon);
    }

    // 4. Pending Painted Water / Ice / Mud Surfaces (awaiting Apply)
    const pendingWaters = this.state.pendingDrawnWaters ?? [];
    for (let i = 0; i < pendingWaters.length; i++) {
      const w = pendingWaters[i];
      const colorHex =
        w.kind === "ice"
          ? "#bfeaff"
          : w.kind === "mud"
          ? "#8c694a"
          : w.color;
      for (let j = 0; j < w.circles.length; j++) {
        const c = w.circles[j];
        this.pendingBiomePreviewGroup.add(
          this.buildTerrainConformingCirclePatch(
            c.x,
            c.z,
            c.radius,
            colorHex,
            0.5
          )
        );
      }
    }

    // 5. Pending Click-Map Custom Pools (awaiting Apply)
    const pendingPuddles = this.state.pendingCustomPuddles ?? [];
    if (pendingPuddles.length > 0) {
      const poolR = Math.max(
        1.4,
        Math.min(12.0, 2.5 * this.state.craterRadiusScale)
      );
      for (let i = 0; i < pendingPuddles.length; i++) {
        const p = pendingPuddles[i];
        this.pendingBiomePreviewGroup.add(
          this.buildTerrainConformingCirclePatch(
            p.x,
            p.z,
            poolR,
            "#38bdf8",
            0.52
          )
        );
      }
    }

    // 6. Pending Remover Brush Strokes (awaiting Apply)
    const pendingRemovers = this.state.pendingRemoverStrokes ?? [];
    for (let i = 0; i < pendingRemovers.length; i++) {
      const st = pendingRemovers[i];
      for (let j = 0; j < st.circles.length; j++) {
        const c = st.circles[j];
        this.pendingBiomePreviewGroup.add(
          this.buildTerrainConformingCirclePatch(
            c.x,
            c.z,
            c.radius,
            "#fb7185",
            0.46
          )
        );
      }
    }
  }

  private updateActiveStrokePreview(): void {
    this.clearGroupChildren(this.activeStrokePreviewGroup);
    const mode = this.state.brushMode;

    if (
      mode === "biome" ||
      mode === "water" ||
      mode === "objects" ||
      mode === "landform" ||
      mode === "sculpt" ||
      mode === "remover"
    ) {
      const colorHex =
        mode === "remover"
          ? "#fb7185"
          : mode === "water"
          ? this.state.surfaceBrushKind === "ice"
            ? "#bfeaff"
            : this.state.surfaceBrushKind === "mud"
            ? "#8c694a"
            : this.state.waterBrushColor
          : mode === "objects"
          ? this.state.objectBrushAction === "remove"
            ? "#fb7185"
            : "#4ade80"
          : mode === "landform"
          ? this.state.landformKind === "volcano"
            ? "#fb7138"
            : this.state.landformKind === "mud_volcano"
            ? "#a17a54"
            : "#cbd5e1"
          : mode === "sculpt"
          ? "#fbbf24"
          : BIOME_PRESETS[this.state.drawnBiomeTarget]?.accentSwatch ??
            "#88d4ff";
      for (let i = 0; i < this.activeStrokeCircles.length; i++) {
        const c = this.activeStrokeCircles[i];
        this.activeStrokePreviewGroup.add(
          this.buildTerrainConformingCirclePatch(
            c.x,
            c.z,
            c.radius,
            colorHex,
            0.48
          )
        );
      }
    } else if (
      (mode === "path" || mode === "river") &&
      this.activeStrokePoints.length >= 2
    ) {
      const pts = this.activeStrokePoints;
      const halfW =
        mode === "river"
          ? this.state.riverWidth * 0.5
          : this.state.manualPathWidth * 0.5;
      const previewMid = pts[Math.floor(pts.length * 0.5)];
      const col =
        mode === "river"
          ? this.evaluator.getDominantBiomeAt(previewMid.x, previewMid.z)
              .riverColor
          : 0xe5b884;
      const ribbon = this.buildTerrainConformingRibbonMesh(
        pts,
        halfW,
        col,
        0.62
      );
      if (ribbon) this.activeStrokePreviewGroup.add(ribbon);
    }
  }

  private updateBrushCursor(wx: number, wz: number): void {
    const mode = this.state.brushMode;
    if (mode === "orbit") {
      if (this.brushCursorLine) this.brushCursorLine.visible = false;
      return;
    }

    const radius =
      mode === "remover"
        ? this.state.removerBrushRadius
        : mode === "biome"
        ? this.state.biomeBrushRadius
        : mode === "water"
        ? this.state.waterBrushRadius
        : mode === "objects"
        ? this.state.objectBrushRadius
        : mode === "landform"
        ? this.state.landformBrushRadius
        : mode === "sculpt"
        ? this.state.sculptRadius
        : mode === "river"
        ? this.state.riverWidth * 0.5
        : this.state.manualPathWidth * 0.5;

    const colorHex =
      mode === "remover"
        ? "#fb7185"
        : mode === "biome"
        ? BIOME_PRESETS[this.state.drawnBiomeTarget]?.accentSwatch ?? "#a8e6cf"
        : mode === "water"
        ? this.state.surfaceBrushKind === "ice"
          ? "#bfeaff"
          : this.state.surfaceBrushKind === "mud"
          ? "#a47a56"
          : this.state.waterBrushColor
        : mode === "objects"
        ? this.state.objectBrushAction === "remove"
          ? "#fb7185"
          : "#4ade80"
        : mode === "landform"
        ? this.state.landformKind === "volcano"
          ? "#fb7138"
          : this.state.landformKind === "mud_volcano"
          ? "#a17a54"
          : "#e2e8f0"
        : mode === "sculpt"
        ? "#fbbf24"
        : mode === "river"
        ? `#${this.evaluator
            .getDominantBiomeAt(wx, wz)
            .riverColor.toString(16)
            .padStart(6, "0")}`
        : "#f0c286";

    const segs = 32;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < segs; i++) {
      const ang = (i / segs) * Math.PI * 2;
      const rx = wx + Math.cos(ang) * radius;
      const rz = wz + Math.sin(ang) * radius;
      const ry = this.evaluator.getSurfacePreviewY(rx, rz) + 0.3;
      pts.push(new THREE.Vector3(rx, ry, rz));
    }

    if (!this.brushCursorLine) {
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity: 0.95,
      });
      this.brushCursorLine = new THREE.LineLoop(geo, mat);
      this.brushCursorLine.name = "Brush_Cursor_Ring";
      this.previewGroup.add(this.brushCursorLine);
    } else {
      this.brushCursorLine.geometry.setFromPoints(pts);
      (this.brushCursorLine.material as THREE.LineBasicMaterial).color.set(
        colorHex
      );
      this.brushCursorLine.visible = true;
    }
  }

  private buildBiomePoolsRiversAndWaters(): void {
    const separate = Boolean(this.state.separateSurfaceZones);
    const categoryGroups = new Map<SurfaceZoneCategory, THREE.Group>();
    const categoryCounters: Record<SurfaceZoneCategory, number> = {
      Mud: 0,
      Water: 0,
      Ice: 0,
      Magma: 0,
    };

    const poolCategoryForKind = (kind: PoolTextureKind): SurfaceZoneCategory => {
      if (kind === "ice") return "Ice";
      if (kind === "magma") return "Magma";
      return "Mud";
    };

    const attachSurfaceMesh = (
      mesh: THREE.Mesh,
      bucket: BiomeSceneBucket,
      category: SurfaceZoneCategory
    ): void => {
      mesh.userData.surfaceZoneCategory = category;
      if (separate) {
        categoryCounters[category] += 1;
        mesh.name = `${category}${categoryCounters[category]}`;
        let grp = categoryGroups.get(category);
        if (!grp) {
          grp = new THREE.Group();
          grp.name = category;
          categoryGroups.set(category, grp);
        }
        grp.add(mesh);
      } else {
        bucket.group.add(mesh);
      }
    };

    // 1. Per-biome pool surfaces (ice, quicksand, murky bog, glowing magma, mud)
    const sites = this.evaluator.puddleSites;
    const byBiome = new Map<BiomeId, typeof sites>();
    sites.forEach((s) => {
      const list = byBiome.get(s.biome);
      if (list) list.push(s);
      else byBiome.set(s.biome, [s]);
    });

    const segs = Math.max(4, Math.min(96, this.state.mudSubdiv * 4));
    const uvScale = Math.max(0.65, this.state.groundTiling / 8.0);

    byBiome.forEach((biomeSites, biomeId) => {
      const bucket = this.getOrCreateBiomeBucket(biomeId);
      const biome = bucket.biome;
      const category = poolCategoryForKind(biome.poolKind);
      const mat = this.createPoolMaterialForBiome(biome);

      if (separate) {
        biomeSites.forEach((s) => {
          const side = s.halfSide * 2.0;
          const g = new THREE.PlaneGeometry(side, side, segs, segs);
          g.rotateX(-Math.PI * 0.5);
          const pos = g.attributes.position;
          const norm = g.attributes.normal;
          const uv = g.attributes.uv;

          const localUvScale =
            biome.poolKind === "quicksand"
              ? 1.0
              : biome.poolKind === "ice" || biome.poolKind === "magma"
              ? Math.max(1.0, uvScale * 0.85)
              : uvScale;

          for (let i = 0; i < pos.count; i++) {
            const x = s.x + pos.getX(i);
            const z = s.z + pos.getZ(i);
            pos.setXYZ(i, x, s.waterY, z);
            norm.setXYZ(i, 0, 1, 0);
            if (uv) {
              uv.setXY(i, uv.getX(i) * localUvScale, uv.getY(i) * localUvScale);
            }
          }
          const mesh = new THREE.Mesh(g, mat);
          mesh.receiveShadow = true;
          attachSurfaceMesh(mesh, bucket, category);
          bucket.poolMeshes.push(mesh);
        });
      } else {
        const parts: THREE.BufferGeometry[] = [];

        biomeSites.forEach((s) => {
          const side = s.halfSide * 2.0;
          const g = new THREE.PlaneGeometry(side, side, segs, segs);
          g.rotateX(-Math.PI * 0.5);
          const pos = g.attributes.position;
          const norm = g.attributes.normal;
          const uv = g.attributes.uv;

          const localUvScale =
            biome.poolKind === "quicksand"
              ? 1.0
              : biome.poolKind === "ice" || biome.poolKind === "magma"
              ? Math.max(1.0, uvScale * 0.85)
              : uvScale;

          for (let i = 0; i < pos.count; i++) {
            const x = s.x + pos.getX(i);
            const z = s.z + pos.getZ(i);
            pos.setXYZ(i, x, s.waterY, z);
            norm.setXYZ(i, 0, 1, 0);
            if (uv) {
              uv.setXY(i, uv.getX(i) * localUvScale, uv.getY(i) * localUvScale);
            }
          }
          parts.push(g.index ? g.toNonIndexed() : g);
        });

        const merged = mergeNonIndexedGeometries(parts);
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = `${biome.shortName}_Pools_${biome.poolKind}`;
        mesh.receiveShadow = true;
        attachSurfaceMesh(mesh, bucket, category);
        bucket.poolMesh = mesh;
      }
    });

    // 2. Procedural & Manual Contoured 3D River Ribbons (ZERO cross-subdivision, terrain-sloped)
    this.evaluator.evaluatedRivers.forEach((river, idx) => {
      const bucket = this.getOrCreateBiomeBucket(river.dominantBiome);
      const biome = bucket.biome;
      const geo = this.buildContouredRiverGeometry(river);
      if (!geo.index || geo.index.count < 3) {
        geo.dispose();
        return;
      }

      const isSwamp = biome.hasLilypads;
      const isIce = biome.poolKind === "ice";
      const isMuddy = biome.id === "muddy";

      const mat = new THREE.MeshStandardMaterial({
        map: this.sharedTextures.riverWater,
        bumpMap: this.sharedTextures.riverWaterBump,
        bumpScale: 0.035,
        color: new THREE.Color(0xffffff),
        vertexColors: true,
        roughness: isSwamp ? 0.16 : isMuddy ? 0.14 : isIce ? 0.1 : 0.12,
        metalness: isMuddy ? 0.1 : 0.08,
        transparent: true,
        opacity: isMuddy ? 0.94 : isSwamp ? 0.93 : isIce ? 0.89 : 0.88,
        side: THREE.DoubleSide,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `${biome.shortName}_${river.isManual ? "Manual" : "Proc"}_River_${idx}`;
      mesh.receiveShadow = true;
      attachSurfaceMesh(mesh, bucket, "Water");
      bucket.riverMeshes.push(mesh);
    });

    // 3. Painted Custom Surfaces (Water, Cracked Ice, Wet Mud)
    this.evaluator.drawnWaters.forEach((water, idx) => {
      const bucket = this.getOrCreateBiomeBucket(water.dominantBiome);
      const geo = this.buildDrawnWaterGeometry(water);
      if (geo.attributes.position.count < 3) {
        geo.dispose();
        return;
      }

      let mat: THREE.MeshStandardMaterial;
      let label: string;
      let category: SurfaceZoneCategory;
      if (water.kind === "ice") {
        mat = new THREE.MeshStandardMaterial({
          map: this.sharedTextures.poolIce,
          bumpMap: this.sharedTextures.poolIceBump,
          bumpScale: 0.045,
          color: new THREE.Color(0xdff4ff),
          emissive: new THREE.Color(0x3b6e8c),
          emissiveIntensity: 0.16,
          roughness: 0.09,
          metalness: 0.12,
          transparent: true,
          opacity: 0.95,
          side: THREE.DoubleSide,
        });
        label = "DrawnIce";
        category = "Ice";
      } else if (water.kind === "mud") {
        mat = new THREE.MeshStandardMaterial({
          map: this.customOverrides.mud ?? this.sharedTextures.mud,
          bumpMap: this.sharedTextures.mudBump,
          bumpScale: 0.035,
          color: new THREE.Color(0x7c6148),
          roughness: 0.24,
          metalness: 0.06,
          side: THREE.DoubleSide,
        });
        label = "DrawnMud";
        category = "Mud";
      } else {
        mat = new THREE.MeshStandardMaterial({
          map: this.sharedTextures.riverWater,
          bumpMap: this.sharedTextures.riverWaterBump,
          bumpScale: 0.035,
          color: new THREE.Color(water.color),
          roughness: 0.13,
          metalness: 0.09,
          transparent: true,
          opacity: 0.9,
          side: THREE.DoubleSide,
        });
        label = "DrawnWater";
        category = "Water";
      }

      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `${bucket.biome.shortName}_${label}_${idx}`;
      mesh.receiveShadow = true;
      attachSurfaceMesh(mesh, bucket, category);
      bucket.drawnWaterMeshes.push(mesh);
    });

    // 4. Volcano Lava & Mud Volcano Crater Pools
    this.evaluator.landformCraters.forEach((crater, idx) => {
      if (crater.fillLevel <= 0.04 || crater.poolR <= 0.25) return;
      const bucket = this.getOrCreateBiomeBucket(crater.dominantBiome);
      const geo = new THREE.CircleGeometry(crater.poolR, 28);
      geo.rotateX(-Math.PI * 0.5);

      const isVolcano = crater.kind === "volcano";
      const mat = isVolcano
        ? new THREE.MeshStandardMaterial({
            map: this.sharedTextures.poolMagma,
            emissiveMap: this.sharedTextures.poolMagma,
            color: new THREE.Color(0xffffff),
            emissive: new THREE.Color(0xff5a14),
            emissiveIntensity: 1.45,
            roughness: 0.32,
            metalness: 0.06,
            side: THREE.DoubleSide,
          })
        : new THREE.MeshStandardMaterial({
            map: this.customOverrides.mud ?? this.sharedTextures.mud,
            bumpMap: this.sharedTextures.mudBump,
            bumpScale: 0.045,
            color: new THREE.Color(0x5c4a3a),
            roughness: 0.1,
            metalness: 0.16,
            side: THREE.DoubleSide,
          });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(crater.x, crater.poolY, crater.z);
      mesh.name = `${bucket.biome.shortName}_${isVolcano ? "LavaCrater" : "MudCrater"}_${idx}`;
      mesh.receiveShadow = true;
      attachSurfaceMesh(mesh, bucket, isVolcano ? "Magma" : "Mud");
      bucket.drawnWaterMeshes.push(mesh);
    });

    if (separate) {
      (["Mud", "Water", "Ice", "Magma"] as SurfaceZoneCategory[]).forEach(
        (cat) => {
          const grp = categoryGroups.get(cat);
          if (grp && grp.children.length > 0) {
            this.forestGroup.add(grp);
          }
        }
      );
    }
  }

  private populateSwampLilypadsAndLotus(): void {
    const density = Math.max(0, Math.min(2, this.state.lilypadDensity ?? 1.0));
    if (density <= 0.001) return;

    const tryAddPad = (
      bucket: BiomeSceneBucket,
      placedPads: Array<{ x: number; z: number; r: number }>,
      px: number,
      pz: number,
      waterY: number,
      rng: () => number,
      lotusChance: number
    ): boolean => {
      if (this.evaluator.getTerrainHeight(px, pz) > waterY - 0.03) return false;
      const padScale = 0.62 + rng() * 0.74;
      const padR = 0.56 * padScale;
      for (let i = 0; i < placedPads.length; i++) {
        const o = placedPads[i];
        if (Math.hypot(px - o.x, pz - o.z) < padR + o.r + 0.09) return false;
      }
      placedPads.push({ x: px, z: pz, r: padR });

      const padColor = new THREE.Color(0x5e9440);
      padColor.offsetHSL(
        (rng() - 0.5) * 0.05,
        (rng() - 0.5) * 0.08,
        (rng() - 0.5) * 0.09
      );
      const phase = rng() * Math.PI * 2;
      bucket.lilypadRecords.push({
        x: px,
        baseY: waterY + 0.028,
        z: pz,
        scale: padScale,
        rotY: rng() * Math.PI * 2,
        phase,
        color: padColor,
      });

      if (rng() < lotusChance) {
        const lotusColor = new THREE.Color(
          rng() < 0.72 ? 0xffb4d2 : 0xfff0f6
        );
        lotusColor.offsetHSL((rng() - 0.5) * 0.03, 0, (rng() - 0.5) * 0.05);
        bucket.lotusRecords.push({
          x: px + (rng() - 0.5) * 0.08,
          baseY: waterY + 0.048,
          z: pz + (rng() - 0.5) * 0.08,
          scale: padScale * (0.72 + rng() * 0.36),
          rotY: rng() * Math.PI * 2,
          phase,
          color: lotusColor,
        });
      }
      return true;
    };

    // 1. Swamp Pools (auto & custom Click-Map pools) — seeded strictly by world coordinates
    this.evaluator.puddleSites.forEach((s) => {
      const biome = this.evaluator.getDominantBiomeAt(s.x, s.z);
      if (!biome.hasLilypads) return;
      const bucket = this.getOrCreateBiomeBucket(biome.id);
      const poolPads: Array<{ x: number; z: number; r: number }> = [];
      const rng = mulberry32(
        hashZoneSeed(
          this.state.seed,
          Math.round(s.x * 100),
          Math.round(s.z * 100),
          4201
        )
      );

      const areaRadius = Math.max(0.9, s.halfSide * 0.82);
      const baseTarget = Math.max(
        5,
        Math.min(22, Math.round(areaRadius * areaRadius * 1.25))
      );
      const targetPads = Math.max(0, Math.round(baseTarget * density));
      let placed = 0;
      for (
        let attempt = 0;
        attempt < targetPads * 12 && placed < targetPads;
        attempt++
      ) {
        const ang = rng() * Math.PI * 2;
        const rad = Math.sqrt(rng()) * areaRadius;
        if (
          tryAddPad(
            bucket,
            poolPads,
            s.x + Math.cos(ang) * rad,
            s.z + Math.sin(ang) * rad,
            s.waterY,
            rng,
            0.42
          )
        ) {
          placed++;
        }
      }
    });

    // 2. Contoured Rivers (procedural & manual) wherever they flow through Swamp biomes
    //    Seeded per river sample by world coordinates so extending rivers never shifts pads.
    this.evaluator.evaluatedRivers.forEach((river, rIdx) => {
      const riverPads: Array<{ x: number; z: number; r: number }> = [];
      const samples = river.samples;
      for (let i = 1; i < samples.length - 1; i++) {
        const s = samples[i];
        if (
          this.evaluator.getRiverEffectiveRemovalFactor(
            s.x,
            s.z,
            river.isManual
          ) > 0.45
        ) {
          continue;
        }
        const biome = this.evaluator.getDominantBiomeAt(s.x, s.z);
        if (!biome.hasLilypads) continue;
        const bucket = this.getOrCreateBiomeBucket(biome.id);
        const rng = mulberry32(
          hashZoneSeed(
            this.state.seed,
            Math.round(s.x * 10),
            Math.round(s.z * 10),
            6133 + rIdx * 149
          )
        );

        const riverAttempts = 2 * density;
        const whole = Math.floor(riverAttempts);
        const attemptsHere = whole + (rng() < riverAttempts - whole ? 1 : 0);
        for (let a = 0; a < attemptsHere; a++) {
          const offset = (rng() - 0.5) * s.halfWidth * 1.5;
          const px = s.x + s.nx * offset;
          const pz = s.z + s.nz * offset;
          tryAddPad(bucket, riverPads, px, pz, s.waterY, rng, 0.38);
        }
      }
    });

    // 3. Drawn Custom Lakes / Ponds wherever painted inside Swamp biomes (skip solid ice)
    this.evaluator.drawnWaters.forEach((water, wIdx) => {
      if (water.kind === "ice") return;
      const waterPads: Array<{ x: number; z: number; r: number }> = [];
      const rng = mulberry32(this.state.seed + 7919 + wIdx * 131);
      water.circles.forEach((c) => {
        const biome = this.evaluator.getDominantBiomeAt(c.x, c.z);
        if (!biome.hasLilypads) return;
        const bucket = this.getOrCreateBiomeBucket(biome.id);

        const baseTarget = Math.max(3, Math.min(10, Math.round(c.radius * 1.1)));
        const target = Math.max(0, Math.round(baseTarget * density));
        let placed = 0;
        for (let a = 0; a < target * 8 && placed < target; a++) {
          const ang = rng() * Math.PI * 2;
          const rad = Math.sqrt(rng()) * Math.max(0.6, c.radius * 0.85);
          const px = c.x + Math.cos(ang) * rad;
          const pz = c.z + Math.sin(ang) * rad;
          if (!this.evaluator.getDominantBiomeAt(px, pz).hasLilypads) continue;
          if (tryAddPad(bucket, waterPads, px, pz, water.waterY, rng, 0.44)) {
            placed++;
          }
        }
      });
    });
  }

  private rebuildWorld(): void {
    this.evaluator = new TerrainEvaluator(this.state);
    this.clearForestGroup();

    const b = this.evaluator.bounds;
    const shadowHalf = Math.max(b.width, b.depth) * 0.56 + 10;
    this.sunLight.shadow.camera.left = -shadowHalf;
    this.sunLight.shadow.camera.right = shadowHalf;
    this.sunLight.shadow.camera.top = shadowHalf;
    this.sunLight.shadow.camera.bottom = -shadowHalf;
    this.sunLight.shadow.camera.updateProjectionMatrix();
    this.sunLight.target.position.set(b.centerX, 0, b.centerZ);
    this.sunLight.target.updateMatrixWorld();
    this.applyLighting(this.state.lighting);

    // Recenter ambient particles over active world bounds
    const pRng = mulberry32(this.state.seed + 9911);
    const pAttr = this.particleGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const px = b.centerX + (pRng() - 0.5) * b.width * 0.92;
      const py = 1.6 + pRng() * 14;
      const pz = b.centerZ + (pRng() - 0.5) * b.depth * 0.92;
      this.particleBasePos[i * 3] = px;
      this.particleBasePos[i * 3 + 1] = py;
      this.particleBasePos[i * 3 + 2] = pz;
      pAttr.setXYZ(i, px, py, pz);
    }
    pAttr.needsUpdate = true;

    // 1. Build per-zone seamless terrain meshes inside each zone's biome group
    this.evaluator.activeZones.forEach((zone) => {
      const bucket = this.getOrCreateBiomeBucket(zone.biome);
      const geo = buildZoneTerrainGeometry(this.evaluator, zone);
      const tex = createZoneTerrainTexture(
        this.evaluator,
        zone,
        this.maxAnisotropy,
        this.customOverrides.terrain,
        this.customOverrides.path
      );
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.92,
        metalness: 0.02,
      });
      const mesh = new THREE.Mesh(geo, mat);
      const biome = bucket.biome;
      mesh.name = `${biome.shortName}_Terrain_${zone.gx}_${zone.gz}`;
      mesh.userData.zoneKey = makeZoneKey(zone.gx, zone.gz);
      mesh.receiveShadow = true;
      bucket.group.add(mesh);
      bucket.terrainMeshes.push(mesh);
      this.terrainMeshes.push(mesh);
    });

    // 2. Build per-biome pools, contoured 3D sloped rivers, and drawn lakes/ponds
    this.buildBiomePoolsRiversAndWaters();

    // 3. Populate Swamp floating Lilypads & Lotus Blossoms across pools, rivers, & drawn water
    this.populateSwampLilypadsAndLotus();

    // 4. Place biome-authentic trees, cacti, and geological stones grouped strictly by LOCAL biome.
    //    Each zone uses its own isolated spatial hash grid and coordinate-hashed PRNGs per pass
    //    so expanding or removing terrain zones never changes existing zones for the same seed.
    const spatialCell = 8;
    const halfZone = ZONE_SIZE * 0.5;

    this.evaluator.activeZones.forEach((zone) => {
      const zc = getZoneCenter(zone.gx, zone.gz);
      const halfLimit = halfZone - 2.6;

      const obstacleGrid = new Map<
        string,
        Array<{ x: number; z: number; r: number }>
      >();
      const addObstacle = (x: number, z: number, r: number) => {
        const cx = Math.floor(x / spatialCell);
        const cz = Math.floor(z / spatialCell);
        const k = `${cx},${cz}`;
        const list = obstacleGrid.get(k);
        if (list) list.push({ x, z, r });
        else obstacleGrid.set(k, [{ x, z, r }]);
      };
      const hasObstacleWithin = (
        x: number,
        z: number,
        minPad: number,
        useOtherRadius: boolean
      ): boolean => {
        const cx = Math.floor(x / spatialCell);
        const cz = Math.floor(z / spatialCell);
        const spanCells = Math.ceil((minPad + 6) / spatialCell);
        for (let dz = -spanCells; dz <= spanCells; dz++) {
          for (let dx = -spanCells; dx <= spanCells; dx++) {
            const cell = obstacleGrid.get(`${cx + dx},${cz + dz}`);
            if (!cell) continue;
            for (let i = 0; i < cell.length; i++) {
              const other = cell[i];
              const limit = useOtherRadius ? minPad + other.r : minPad;
              if (Math.hypot(x - other.x, z - other.z) < limit) {
                return true;
              }
            }
          }
        }
        return false;
      };

      // Local puddles overlapping this zone
      const zonePuddleFootprints = this.evaluator.allPuddleFootprints.filter(
        (s) =>
          Math.abs(s.x - zc.x) < halfZone + s.baseCraterR + 2.5 &&
          Math.abs(s.z - zc.z) < halfZone + s.baseCraterR + 2.5
      );
      const zonePuddles = this.evaluator.puddleSites.filter(
        (s) =>
          Math.abs(s.x - zc.x) < halfZone + s.craterR + 2.5 &&
          Math.abs(s.z - zc.z) < halfZone + s.craterR + 2.5
      );

      const treeRng = mulberry32(
        hashZoneSeed(this.state.seed, zone.gx, zone.gz, 19)
      );
      const cactusRng = mulberry32(
        hashZoneSeed(this.state.seed, zone.gx, zone.gz, 1013)
      );
      const rockRng = mulberry32(
        hashZoneSeed(this.state.seed, zone.gx, zone.gz, 2027)
      );

      const zoneBaseBiome = BIOME_PRESETS[zone.biome];
      const baseTrees = 12 + (this.state.density / 100) * 62;
      const targetTrees = Math.max(
        1,
        Math.round(baseTrees * Math.max(0.18, zoneBaseBiome.densityMult))
      );
      const maxAttempts = targetTrees * 20;
      let zonePlaced = 0;

      // 4a. Biome-Dependent Trees
      for (
        let attempt = 0;
        attempt < maxAttempts && zonePlaced < targetTrees;
        attempt++
      ) {
        const x = zc.x + (treeRng() - 0.5) * halfLimit * 2;
        const z = zc.z + (treeRng() - 0.5) * halfLimit * 2;

        if (this.evaluator.isInsideLandformCrater(x, z, 1.5)) continue;
        if (this.evaluator.isOnMountain(x, z, 1.2)) continue;
        if (zone.gx === 0 && zone.gz === 0 && Math.hypot(x, z) < 5.2) continue;
        if (this.evaluator.isInRiver(x, z, 1.6, true)) continue;
        if (this.evaluator.isInDrawnWater(x, z, 1.5)) continue;

        const { rawDistPath } = this.evaluator.getTerrainFeatures(x, z);
        if (rawDistPath < this.state.pathWidth * 0.5 + 1.75) continue;

        let nearPuddle = false;
        for (let i = 0; i < zonePuddleFootprints.length; i++) {
          const s = zonePuddleFootprints[i];
          if (Math.hypot(x - s.x, z - s.z) < s.baseCraterR + 2.0) {
            nearPuddle = true;
            break;
          }
        }
        if (nearPuddle) continue;

        // Evaluate actual local biome (includes transformed Drawn Biome Regions!)
        const localBiome = this.evaluator.getDominantBiomeAt(x, z);
        if (localBiome.densityMult < 0.9 && treeRng() > localBiome.densityMult) {
          continue;
        }

        // Species mix strongly anchored by biome ecology + user slider as offset
        const effectivePineRatio = Math.max(
          0,
          Math.min(
            1,
            localBiome.pineRatioBias + (this.state.pineRatio - 0.5) * 0.52
          )
        );
        const isPine = treeRng() < effectivePineRatio;
        const baseScale = 0.76 + treeRng() * 0.58;
        const sx =
          baseScale *
          (0.92 + treeRng() * 0.16) *
          this.state.canopySpread *
          localBiome.spreadMult;
        const sy = baseScale * (0.94 + treeRng() * 0.14) * localBiome.heightMult;
        const sz =
          baseScale *
          (0.92 + treeRng() * 0.16) *
          this.state.canopySpread *
          localBiome.spreadMult;
        const canopyR =
          (isPine ? 2.05 : 2.25) * Math.max(sx, sz) * this.state.treeSpacing;

        if (hasObstacleWithin(x, z, canopyR, true)) continue;
        addObstacle(x, z, canopyR);
        zonePlaced++;

        const y = this.evaluator.getTerrainHeight(x, z) - 0.08;
        const rotY = treeRng() * Math.PI * 2;
        const leanMult =
          localBiome.id === "swamp" ||
          localBiome.id === "volcanic" ||
          localBiome.id === "muddy"
            ? 1.85
            : 1.0;
        const leanX = (treeRng() - 0.5) * 0.045 * leanMult;
        const leanZ = (treeRng() - 0.5) * 0.045 * leanMult;
        const phase = treeRng() * Math.PI * 2;

        const tintPalette = isPine
          ? localBiome.pineFoliageTints
          : localBiome.broadFoliageTints;
        const foliageColor = new THREE.Color(
          tintPalette[Math.floor(treeRng() * tintPalette.length)]
        );
        foliageColor.offsetHSL(
          (treeRng() - 0.5) * 0.02,
          (treeRng() - 0.5) * (localBiome.snowFoliage ? 0.02 : 0.06),
          (treeRng() - 0.5) * (localBiome.snowFoliage ? 0.03 : 0.07)
        );

        const barkColor = new THREE.Color(localBiome.barkTint);
        barkColor.offsetHSL(0, 0, (treeRng() - 0.5) * 0.07);

        // Filter removed trees or trees swallowed by widened puddles AFTER RNG & slot consumption
        // so erasing trees never spawns replacement trees or shifts other trees.
        if (this.evaluator.isObjectRemoved("tree", x, z, 0.45)) continue;
        let inWidenedPuddle = false;
        for (let i = 0; i < zonePuddles.length; i++) {
          const s = zonePuddles[i];
          if (Math.hypot(x - s.x, z - s.z) < s.craterR + 1.8) {
            inWidenedPuddle = true;
            break;
          }
        }
        if (inWidenedPuddle) continue;

        const bucket = this.getOrCreateBiomeBucket(localBiome.id);
        const rec: TreeRecord = {
          x,
          y,
          z,
          sx,
          sy,
          sz,
          rotY,
          leanX,
          leanZ,
          phase,
          barkColor,
          foliageColor,
        };
        if (isPine) bucket.pines.push(rec);
        else bucket.broads.push(rec);
      }

      // 4b. Cacti (in Desert/Canyon zones OR inside Drawn Desert/Canyon Biome Regions overlapping this zone!)
      const hasAnyCactusBiome =
        zoneBaseBiome.hasCacti ||
        this.evaluator.biomeRegions.some(
          (r) =>
            r.biome.hasCacti &&
            r.maxX >= zc.x - halfZone &&
            r.minX <= zc.x + halfZone &&
            r.maxZ >= zc.z - halfZone &&
            r.minZ <= zc.z + halfZone
        );
      if (hasAnyCactusBiome) {
        const targetCacti = Math.max(
          2,
          Math.round(12 + (this.state.density / 100) * 26)
        );
        let placedCacti = 0;
        for (
          let attempt = 0;
          attempt < targetCacti * 24 && placedCacti < targetCacti;
          attempt++
        ) {
          const x = zc.x + (cactusRng() - 0.5) * (halfLimit - 1.0) * 2;
          const z = zc.z + (cactusRng() - 0.5) * (halfLimit - 1.0) * 2;

          if (this.evaluator.isInsideLandformCrater(x, z, 1.4)) continue;
          if (this.evaluator.isOnMountain(x, z, 1.2)) continue;
          const localBiome = this.evaluator.getDominantBiomeAt(x, z);
          if (!localBiome.hasCacti || cactusRng() > localBiome.cactusDensity) {
            continue;
          }

          if (zone.gx === 0 && zone.gz === 0 && Math.hypot(x, z) < 4.5)
            continue;
          if (this.evaluator.isInRiver(x, z, 1.3, true)) continue;
          if (this.evaluator.isInDrawnWater(x, z, 1.2)) continue;

          const { rawDistPath } = this.evaluator.getTerrainFeatures(x, z);
          if (rawDistPath < this.state.pathWidth * 0.5 + 1.4) continue;

          let nearPool = false;
          for (let i = 0; i < zonePuddleFootprints.length; i++) {
            const s = zonePuddleFootprints[i];
            if (Math.hypot(x - s.x, z - s.z) < s.baseCraterR + 1.5) {
              nearPool = true;
              break;
            }
          }
          if (nearPool) continue;

          if (hasObstacleWithin(x, z, 1.45, true)) continue;

          const cScale = 0.72 + cactusRng() * 0.78;
          addObstacle(x, z, 1.15 * cScale);
          placedCacti++;

          const cactusColor = new THREE.Color(0x558442);
          cactusColor.offsetHSL(
            (cactusRng() - 0.5) * 0.04,
            (cactusRng() - 0.5) * 0.08,
            (cactusRng() - 0.5) * 0.09
          );
          const cSx = cScale * (0.88 + cactusRng() * 0.24);
          const cSy = cScale * (0.85 + cactusRng() * 0.38);
          const cSz = cScale * (0.88 + cactusRng() * 0.24);
          const cRotY = cactusRng() * Math.PI * 2;
          const cLeanX = (cactusRng() - 0.5) * 0.06;
          const cLeanZ = (cactusRng() - 0.5) * 0.06;

          if (this.evaluator.isObjectRemoved("tree", x, z, 0.45)) continue;
          let inWidenedPool = false;
          for (let i = 0; i < zonePuddles.length; i++) {
            const s = zonePuddles[i];
            if (Math.hypot(x - s.x, z - s.z) < s.craterR + 1.3) {
              inWidenedPool = true;
              break;
            }
          }
          if (inWidenedPool) continue;

          const bucket = this.getOrCreateBiomeBucket(localBiome.id);
          bucket.cactusRecords.push({
            x,
            y: this.evaluator.getTerrainHeight(x, z) - 0.06,
            z,
            sx: cSx,
            sy: cSy,
            sz: cSz,
            rotY: cRotY,
            leanX: cLeanX,
            leanZ: cLeanZ,
            color: cactusColor,
          });
        }
      }

      // 4c. Biome-Dependent Geological Stones (strictly driven by localBiome.stoneMix & rockMult)
      const targetRocks = Math.max(
        2,
        Math.round(
          (9 + (this.state.density / 100) * 18) *
            Math.max(0.75, zoneBaseBiome.rockMult)
        )
      );
      let zoneRocks = 0;
      for (
        let attempt = 0;
        attempt < targetRocks * 16 && zoneRocks < targetRocks;
        attempt++
      ) {
        const x = zc.x + (rockRng() - 0.5) * (halfLimit - 1.2) * 2;
        const z = zc.z + (rockRng() - 0.5) * (halfLimit - 1.2) * 2;

        if (this.evaluator.isInRiver(x, z, 0.9, true)) continue;
        if (this.evaluator.isInDrawnWater(x, z, 0.9)) continue;

        let tooClose = false;
        for (let i = 0; i < zonePuddleFootprints.length; i++) {
          const s = zonePuddleFootprints[i];
          if (Math.hypot(x - s.x, z - s.z) < s.baseCraterR + 1.1) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;
        if (hasObstacleWithin(x, z, 1.35, false)) continue;

        const { rawPathMask } = this.evaluator.getTerrainFeatures(x, z);
        if (rawPathMask > 0.62) continue;

        const localBiome = this.evaluator.getDominantBiomeAt(x, z);
        const stoneType = pickBiomeStoneType(localBiome, rockRng());

        const isTall =
          stoneType === "basalt" ||
          stoneType === "crystal" ||
          stoneType === "obsidian";
        const biomeSizeBoost =
          localBiome.id === "volcanic"
            ? 1.18
            : localBiome.id === "alpine" || localBiome.id === "redwood"
            ? 1.1
            : localBiome.id === "swamp" || localBiome.id === "muddy"
            ? 0.88
            : 1.0;
        const rScale =
          (isTall ? 0.72 + rockRng() * 1.05 : 0.48 + rockRng() * 1.1) *
          biomeSizeBoost;
        const rockColor = new THREE.Color(
          stoneType === "sandstone" ||
            stoneType === "slate" ||
            stoneType === "crystal" ||
            stoneType === "obsidian"
            ? 0xffffff
            : localBiome.rockTint
        );
        rockColor.offsetHSL(
          0,
          (rockRng() - 0.5) * 0.04,
          (rockRng() - 0.5) * 0.08
        );
        const rSx =
          rScale *
          (stoneType === "sandstone"
            ? 1.08 + rockRng() * 0.35
            : isTall
            ? 0.85 + rockRng() * 0.32
            : 0.85 + rockRng() * 0.45);
        const rSy =
          rScale *
          (stoneType === "slate"
            ? localBiome.id === "swamp" || localBiome.id === "muddy"
              ? 0.46 + rockRng() * 0.24
              : 0.55 + rockRng() * 0.3
            : isTall
            ? 0.95 + rockRng() * 0.6
            : 0.65 + rockRng() * 0.35);
        const rSz =
          rScale * (isTall ? 0.85 + rockRng() * 0.32 : 0.85 + rockRng() * 0.45);
        const rRotY = rockRng() * Math.PI * 2;
        const rRotX = isTall
          ? (rockRng() - 0.5) * 0.08
          : (rockRng() - 0.5) * 0.22;
        const rRotZ = isTall
          ? (rockRng() - 0.5) * 0.08
          : (rockRng() - 0.5) * 0.22;
        zoneRocks++;

        if (this.evaluator.isObjectRemoved("stone", x, z, 0.35)) continue;
        let inWidenedPool = false;
        for (let i = 0; i < zonePuddles.length; i++) {
          const s = zonePuddles[i];
          if (Math.hypot(x - s.x, z - s.z) < s.craterR + 0.9) {
            inWidenedPool = true;
            break;
          }
        }
        if (inWidenedPool) continue;

        const bucket = this.getOrCreateBiomeBucket(localBiome.id);
        bucket.stoneRecords[stoneType].push({
          x,
          y:
            this.evaluator.getTerrainHeight(x, z) -
            (isTall ? 0.14 : 0.08 * rScale),
          z,
          sx: rSx,
          sy: rSy,
          sz: rSz,
          rotY: rRotY,
          rotX: rRotX,
          rotZ: rRotZ,
          color: rockColor,
        });
      }
    });

    // 4d. User-painted Manual Trees & Manual Stones (strictly respecting local biome ecology)
    this.state.manualTrees.forEach((mt, idx) => {
      const localBiome = this.evaluator.getDominantBiomeAt(mt.x, mt.z);
      const bucket = this.getOrCreateBiomeBucket(localBiome.id);
      const rng = mulberry32(this.state.seed + 13001 + idx * 71);
      const isPine =
        mt.species === "pine"
          ? true
          : mt.species === "broadleaf"
          ? false
          : rng() <
            Math.max(
              0,
              Math.min(
                1,
                localBiome.pineRatioBias + (this.state.pineRatio - 0.5) * 0.52
              )
            );
      const palette = isPine
        ? localBiome.pineFoliageTints
        : localBiome.broadFoliageTints;
      const foliageColor = new THREE.Color(
        palette[Math.floor(rng() * palette.length)]
      );
      const barkColor = new THREE.Color(localBiome.barkTint);
      const sx = mt.scale * this.state.canopySpread * localBiome.spreadMult;
      const sy = mt.scale * localBiome.heightMult;
      const rec: TreeRecord = {
        x: mt.x,
        y: this.evaluator.getTerrainHeight(mt.x, mt.z) - 0.08,
        z: mt.z,
        sx,
        sy,
        sz: sx,
        rotY: rng() * Math.PI * 2,
        leanX: (rng() - 0.5) * 0.04,
        leanZ: (rng() - 0.5) * 0.04,
        phase: rng() * Math.PI * 2,
        barkColor,
        foliageColor,
      };
      if (isPine) bucket.pines.push(rec);
      else bucket.broads.push(rec);
    });

    this.state.manualStones.forEach((ms, idx) => {
      const localBiome = this.evaluator.getDominantBiomeAt(ms.x, ms.z);
      const bucket = this.getOrCreateBiomeBucket(localBiome.id);
      const rng = mulberry32(this.state.seed + 17003 + idx * 89);
      const resolvedStone: StoneTypeId =
        ms.stoneType === "auto"
          ? pickBiomeStoneType(localBiome, rng())
          : ms.stoneType;
      const isTall =
        resolvedStone === "basalt" ||
        resolvedStone === "crystal" ||
        resolvedStone === "obsidian";
      const tint =
        resolvedStone === "granite" || resolvedStone === "basalt"
          ? localBiome.rockTint
          : 0xffffff;
      bucket.stoneRecords[resolvedStone].push({
        x: ms.x,
        y:
          this.evaluator.getTerrainHeight(ms.x, ms.z) -
          (isTall ? 0.14 : 0.08 * ms.scale),
        z: ms.z,
        sx: ms.scale,
        sy:
          resolvedStone === "slate"
            ? ms.scale * 0.72
            : isTall
            ? ms.scale * 1.15
            : ms.scale * 0.85,
        sz: ms.scale,
        rotY: ms.rotY,
        rotX: isTall ? 0.03 : 0.08,
        rotZ: isTall ? -0.02 : 0.06,
        color: new THREE.Color(tint),
      });
    });

    // 5. Materialize separated InstancedMeshes inside each Biome's THREE.Group
    const dummy = new THREE.Object3D();
    const shadowsEnabled =
      !this.isSoftwareGl && this.state.graphicsQuality !== "low";
    let totalPines = 0;
    let totalBroads = 0;
    let totalCacti = 0;
    let totalLilypads = 0;
    let totalRocks = 0;

    this.biomeBuckets.forEach((bucket) => {
      const { biome } = bucket;
      const prefix = biome.shortName;

      const activeBarkTex =
        this.customOverrides.bark ?? this.sharedTextures.bark;
      const activePineTex = biome.snowFoliage
        ? this.customOverrides.pine ?? this.sharedTextures.snowPine
        : this.customOverrides.pine ?? this.sharedTextures.pine;
      const activeBroadTex = biome.snowFoliage
        ? this.customOverrides.broadleaf ?? this.sharedTextures.snowBroadleaf
        : this.customOverrides.broadleaf ?? this.sharedTextures.broadleaf;

      const barkMat =
        bucket.pines.length > 0 || bucket.broads.length > 0
          ? new THREE.MeshStandardMaterial({
              map: activeBarkTex,
              bumpMap: this.sharedTextures.barkBump,
              bumpScale: 0.04,
              roughness: 0.88,
              metalness: 0.02,
            })
          : null;

      if (bucket.pines.length > 0 && barkMat) {
        const count = bucket.pines.length;
        totalPines += count;
        const pineMat = new THREE.MeshStandardMaterial({
          map: activePineTex,
          alphaTest: 0.38,
          side: THREE.DoubleSide,
          vertexColors: true,
          roughness: biome.snowFoliage ? 0.85 : 0.78,
          metalness: 0.01,
        });
        const pTrunk = new THREE.InstancedMesh(
          this.sharedGeos.pineTrunk,
          barkMat,
          count
        );
        const pLeaf = new THREE.InstancedMesh(
          this.sharedGeos.pineFoliage,
          pineMat,
          count
        );
        pTrunk.name = `${prefix}_Pine_Trunks`;
        pLeaf.name = `${prefix}_Pine_Foliage`;
        pTrunk.castShadow = shadowsEnabled;
        pTrunk.receiveShadow = true;
        pLeaf.castShadow = shadowsEnabled;
        pLeaf.receiveShadow = true;
        pTrunk.frustumCulled = false;
        pLeaf.frustumCulled = false;

        for (let i = 0; i < count; i++) {
          const t = bucket.pines[i];
          dummy.position.set(t.x, t.y, t.z);
          dummy.rotation.set(t.leanX, t.rotY, t.leanZ);
          dummy.scale.set(t.sx, t.sy, t.sz);
          dummy.updateMatrix();
          pTrunk.setMatrixAt(i, dummy.matrix);
          pLeaf.setMatrixAt(i, dummy.matrix);
          pTrunk.setColorAt(i, t.barkColor);
          pLeaf.setColorAt(i, t.foliageColor);
        }
        pTrunk.instanceMatrix.needsUpdate = true;
        pLeaf.instanceMatrix.needsUpdate = true;
        if (pTrunk.instanceColor) pTrunk.instanceColor.needsUpdate = true;
        if (pLeaf.instanceColor) pLeaf.instanceColor.needsUpdate = true;
        bucket.group.add(pTrunk, pLeaf);
        bucket.pineTrunk = pTrunk;
        bucket.pineFoliage = pLeaf;
      }

      if (bucket.broads.length > 0 && barkMat) {
        const count = bucket.broads.length;
        totalBroads += count;
        const broadMat = new THREE.MeshStandardMaterial({
          map: activeBroadTex,
          alphaTest: 0.38,
          side: THREE.DoubleSide,
          vertexColors: true,
          roughness: biome.snowFoliage ? 0.84 : 0.72,
          metalness: 0.01,
        });
        const bTrunk = new THREE.InstancedMesh(
          this.sharedGeos.broadTrunk,
          barkMat,
          count
        );
        const bCanopy = new THREE.InstancedMesh(
          this.sharedGeos.broadCanopy,
          broadMat,
          count
        );
        bTrunk.name = `${prefix}_Broadleaf_Trunks`;
        bCanopy.name = `${prefix}_Broadleaf_Canopy`;
        bTrunk.castShadow = shadowsEnabled;
        bTrunk.receiveShadow = true;
        bCanopy.castShadow = shadowsEnabled;
        bCanopy.receiveShadow = true;
        bTrunk.frustumCulled = false;
        bCanopy.frustumCulled = false;

        for (let i = 0; i < count; i++) {
          const t = bucket.broads[i];
          dummy.position.set(t.x, t.y, t.z);
          dummy.rotation.set(t.leanX, t.rotY, t.leanZ);
          dummy.scale.set(t.sx, t.sy, t.sz);
          dummy.updateMatrix();
          bTrunk.setMatrixAt(i, dummy.matrix);
          bCanopy.setMatrixAt(i, dummy.matrix);
          bTrunk.setColorAt(i, t.barkColor);
          bCanopy.setColorAt(i, t.foliageColor);
        }
        bTrunk.instanceMatrix.needsUpdate = true;
        bCanopy.instanceMatrix.needsUpdate = true;
        if (bTrunk.instanceColor) bTrunk.instanceColor.needsUpdate = true;
        if (bCanopy.instanceColor) bCanopy.instanceColor.needsUpdate = true;
        bucket.group.add(bTrunk, bCanopy);
        bucket.broadTrunk = bTrunk;
        bucket.broadCanopy = bCanopy;
      }

      if (bucket.cactusRecords.length > 0) {
        const count = bucket.cactusRecords.length;
        totalCacti += count;
        const cactusMat = new THREE.MeshStandardMaterial({
          map: this.sharedTextures.cactus,
          bumpMap: this.sharedTextures.cactusBump,
          bumpScale: 0.05,
          roughness: 0.78,
          metalness: 0.02,
        });
        const cactusInst = new THREE.InstancedMesh(
          this.sharedGeos.cactus,
          cactusMat,
          count
        );
        cactusInst.name = `${prefix}_Cacti`;
        cactusInst.castShadow = shadowsEnabled;
        cactusInst.receiveShadow = true;
        for (let i = 0; i < count; i++) {
          const c = bucket.cactusRecords[i];
          dummy.position.set(c.x, c.y, c.z);
          dummy.rotation.set(c.leanX, c.rotY, c.leanZ);
          dummy.scale.set(c.sx, c.sy, c.sz);
          dummy.updateMatrix();
          cactusInst.setMatrixAt(i, dummy.matrix);
          cactusInst.setColorAt(i, c.color);
        }
        cactusInst.instanceMatrix.needsUpdate = true;
        if (cactusInst.instanceColor)
          cactusInst.instanceColor.needsUpdate = true;
        cactusInst.computeBoundingSphere();
        bucket.group.add(cactusInst);
        bucket.cacti = cactusInst;
      }

      // Materialize each StoneTypeId mesh separately inside this biome group
      ALL_STONE_TYPES.forEach((stoneType) => {
        const recs = bucket.stoneRecords[stoneType];
        if (!recs || recs.length === 0) return;
        const count = recs.length;
        totalRocks += count;

        let rockGeo: THREE.BufferGeometry;
        let rockMat: THREE.MeshStandardMaterial;
        let label = "Rocks";

        if (stoneType === "basalt") {
          rockGeo = this.sharedGeos.basaltRock;
          rockMat = new THREE.MeshStandardMaterial({
            map: this.sharedTextures.basalt,
            bumpMap: this.sharedTextures.basaltBump,
            bumpScale: 0.065,
            roughness: 0.8,
            metalness: 0.14,
          });
          label = "Basalt";
        } else if (stoneType === "sandstone") {
          rockGeo = this.sharedGeos.sandstoneRock;
          rockMat = new THREE.MeshStandardMaterial({
            map: this.sharedTextures.sandstone,
            bumpMap: this.sharedTextures.sandstoneBump,
            bumpScale: 0.055,
            roughness: 0.9,
            metalness: 0.02,
          });
          label = "Sandstone";
        } else if (stoneType === "slate") {
          rockGeo = this.sharedGeos.slateRock;
          rockMat = new THREE.MeshStandardMaterial({
            map: this.sharedTextures.slate,
            bumpMap: this.sharedTextures.slateBump,
            bumpScale: 0.05,
            roughness: 0.76,
            metalness: 0.08,
          });
          label = "Slate";
        } else if (stoneType === "crystal") {
          rockGeo = this.sharedGeos.crystalRock;
          rockMat = new THREE.MeshStandardMaterial({
            map: this.sharedTextures.crystal,
            color: new THREE.Color(0xeef8ff),
            emissive: new THREE.Color(0x3a6f8f),
            emissiveIntensity: 0.24,
            roughness: 0.15,
            metalness: 0.26,
          });
          label = "Crystal";
        } else if (stoneType === "obsidian") {
          rockGeo = this.sharedGeos.obsidianRock;
          rockMat = new THREE.MeshStandardMaterial({
            map: this.sharedTextures.obsidian,
            emissive: new THREE.Color(0x1a0e2e),
            emissiveIntensity: 0.14,
            roughness: 0.14,
            metalness: 0.36,
          });
          label = "Obsidian";
        } else {
          rockGeo = this.sharedGeos.rock;
          rockMat = new THREE.MeshStandardMaterial({
            map: this.customOverrides.rock ?? this.sharedTextures.rock,
            bumpMap: this.sharedTextures.rockBump,
            bumpScale: 0.045,
            roughness: 0.86,
            metalness: 0.04,
          });
          label = "Granite";
        }

        const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, count);
        rockInst.name = `${prefix}_${label}`;
        rockInst.castShadow = shadowsEnabled;
        rockInst.receiveShadow = true;
        for (let i = 0; i < count; i++) {
          const r = recs[i];
          dummy.position.set(r.x, r.y, r.z);
          dummy.rotation.set(r.rotX, r.rotY, r.rotZ);
          dummy.scale.set(r.sx, r.sy, r.sz);
          dummy.updateMatrix();
          rockInst.setMatrixAt(i, dummy.matrix);
          rockInst.setColorAt(i, r.color);
        }
        rockInst.instanceMatrix.needsUpdate = true;
        if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
        rockInst.computeBoundingSphere();
        bucket.group.add(rockInst);
        bucket.stoneMeshes.push(rockInst);
      });

      if (bucket.lilypadRecords.length > 0) {
        const count = bucket.lilypadRecords.length;
        totalLilypads += count;
        const lilyMat = new THREE.MeshStandardMaterial({
          map: this.sharedTextures.lilypad,
          alphaTest: 0.32,
          side: THREE.DoubleSide,
          roughness: 0.42,
          metalness: 0.02,
        });
        const lilyInst = new THREE.InstancedMesh(
          this.sharedGeos.lilypad,
          lilyMat,
          count
        );
        lilyInst.name = `${prefix}_Lilypads`;
        lilyInst.receiveShadow = true;
        lilyInst.frustumCulled = false;
        for (let i = 0; i < count; i++) {
          const lp = bucket.lilypadRecords[i];
          dummy.position.set(lp.x, lp.baseY, lp.z);
          dummy.rotation.set(0, lp.rotY, 0);
          dummy.scale.set(lp.scale, lp.scale, lp.scale);
          dummy.updateMatrix();
          lilyInst.setMatrixAt(i, dummy.matrix);
          lilyInst.setColorAt(i, lp.color);
        }
        lilyInst.instanceMatrix.needsUpdate = true;
        if (lilyInst.instanceColor) lilyInst.instanceColor.needsUpdate = true;
        bucket.group.add(lilyInst);
        bucket.lilypads = lilyInst;
      }

      if (bucket.lotusRecords.length > 0) {
        const count = bucket.lotusRecords.length;
        const lotusMat = new THREE.MeshStandardMaterial({
          map: this.sharedTextures.lotus,
          vertexColors: true,
          side: THREE.DoubleSide,
          roughness: 0.48,
          metalness: 0.02,
        });
        const lotusInst = new THREE.InstancedMesh(
          this.sharedGeos.lotus,
          lotusMat,
          count
        );
        lotusInst.name = `${prefix}_Lotus_Blossoms`;
        lotusInst.castShadow = shadowsEnabled;
        lotusInst.receiveShadow = true;
        lotusInst.frustumCulled = false;
        for (let i = 0; i < count; i++) {
          const lt = bucket.lotusRecords[i];
          dummy.position.set(lt.x, lt.baseY, lt.z);
          dummy.rotation.set(0, lt.rotY, 0);
          dummy.scale.set(lt.scale, lt.scale, lt.scale);
          dummy.updateMatrix();
          lotusInst.setMatrixAt(i, dummy.matrix);
          lotusInst.setColorAt(i, lt.color);
        }
        lotusInst.instanceMatrix.needsUpdate = true;
        if (lotusInst.instanceColor) lotusInst.instanceColor.needsUpdate = true;
        bucket.group.add(lotusInst);
        bucket.lotusBlossoms = lotusInst;
      }
    });

    this.rebuildSelectionOutline();
    this.rebuildPendingBiomePreview();

    this.callbacks.onStatsChange?.({
      zoneCount: this.evaluator.activeZones.length,
      treeCount: totalPines + totalBroads,
      pineCount: totalPines,
      broadleafCount: totalBroads,
      cactusCount: totalCacti,
      lilypadCount: totalLilypads,
      rockCount: totalRocks,
      puddleCount: this.evaluator.puddleSites.length,
      autoPuddles: this.evaluator.puddleSites
        .filter((s) => s.isAuto)
        .map((s) => ({
          id: s.id,
          indexInZone: s.indexInZone,
          zoneKey: s.zoneKey,
          biome: s.biome,
          x: s.x,
          z: s.z,
          width: Number((s.craterR * 2).toFixed(2)),
          defaultWidth: Number((s.baseCraterR * 2).toFixed(2)),
          puddleWidth: Number((s.halfSide * 2).toFixed(2)),
          depth: Number(s.depth.toFixed(2)),
        })),
      worldWidth: Math.round(b.width),
      worldDepth: Math.round(b.depth),
    });
  }

  private raycastTerrain(e: PointerEvent): THREE.Intersection | null {
    if (this.terrainMeshes.length === 0) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    _pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    _pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(_pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.terrainMeshes, false);
    return hits.length > 0 ? hits[0] : null;
  }

  private handlePointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };

    if (this.state.brushMode !== "orbit" && !this.state.chunkPickActive) {
      const hit = this.raycastTerrain(e);
      if (!hit) return;
      this.isDrawingStroke = true;
      this.activeSculptTargetY = hit.point.y;
      this.activeStrokePoints = [{ x: hit.point.x, z: hit.point.z }];
      const r =
        this.state.brushMode === "remover"
          ? this.state.removerBrushRadius
          : this.state.brushMode === "water"
          ? this.state.waterBrushRadius
          : this.state.brushMode === "objects"
          ? this.state.objectBrushRadius
          : this.state.brushMode === "landform"
          ? this.state.landformBrushRadius
          : this.state.brushMode === "sculpt"
          ? this.state.sculptRadius
          : this.state.biomeBrushRadius;
      this.activeStrokeCircles = [{ x: hit.point.x, z: hit.point.z, radius: r }];
      this.updateActiveStrokePreview();
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.state.brushMode === "orbit" || this.state.chunkPickActive) return;
    const hit = this.raycastTerrain(e);
    if (!hit) {
      if (this.brushCursorLine) this.brushCursorLine.visible = false;
      return;
    }

    const wx = hit.point.x;
    const wz = hit.point.z;
    this.updateBrushCursor(wx, wz);

    if (!this.isDrawingStroke) return;

    const mode = this.state.brushMode;
    if (
      mode === "biome" ||
      mode === "water" ||
      mode === "objects" ||
      mode === "landform" ||
      mode === "sculpt" ||
      mode === "remover"
    ) {
      const r =
        mode === "remover"
          ? this.state.removerBrushRadius
          : mode === "water"
          ? this.state.waterBrushRadius
          : mode === "objects"
          ? this.state.objectBrushRadius
          : mode === "landform"
          ? this.state.landformBrushRadius
          : mode === "sculpt"
          ? this.state.sculptRadius
          : this.state.biomeBrushRadius;
      const last =
        this.activeStrokeCircles[this.activeStrokeCircles.length - 1];
      const spacingScale =
        mode === "objects"
          ? 0.72
          : mode === "remover"
          ? 0.42
          : mode === "landform"
          ? 0.42
          : mode === "sculpt"
          ? 0.3
          : 0.36;
      const minSpacing = Math.max(0.65, r * spacingScale);
      if (!last || Math.hypot(wx - last.x, wz - last.z) >= minSpacing) {
        this.activeStrokeCircles.push({ x: wx, z: wz, radius: r });
        this.updateActiveStrokePreview();
      }
    } else if (mode === "path" || mode === "river") {
      const last = this.activeStrokePoints[this.activeStrokePoints.length - 1];
      if (!last || Math.hypot(wx - last.x, wz - last.z) >= 1.15) {
        this.activeStrokePoints.push({ x: wx, z: wz });
        this.updateActiveStrokePreview();
      }
    }
  }

  private handlePointerLeave(): void {
    if (this.brushCursorLine) this.brushCursorLine.visible = false;
  }

  private handlePointerUp(e: PointerEvent): void {
    if (this.isDrawingStroke) {
      this.isDrawingStroke = false;
      const mode = this.state.brushMode;
      const pts = this.activeStrokePoints.slice();
      const circles = this.activeStrokeCircles.slice();
      this.activeStrokePoints = [];
      this.activeStrokeCircles = [];
      this.clearGroupChildren(this.activeStrokePreviewGroup);

      if (mode === "biome" && circles.length > 0) {
        this.callbacks.onAppendBiomeStrokes?.(circles);
      } else if (mode === "remover" && circles.length > 0) {
        this.callbacks.onAppendRemoverStroke?.(
          this.state.removerTarget,
          circles
        );
      } else if (mode === "water" && circles.length > 0) {
        this.callbacks.onCommitDrawnWater?.(circles);
      } else if (mode === "objects" && circles.length > 0) {
        this.callbacks.onApplyObjectBrush?.(
          this.state.objectBrushAction,
          this.state.objectBrushTarget,
          circles
        );
      } else if (mode === "landform" && circles.length > 0) {
        this.callbacks.onCommitLandform?.(circles);
      } else if (mode === "sculpt" && circles.length > 0) {
        this.callbacks.onCommitSculptStroke?.(
          this.state.sculptOp,
          this.state.sculptStrength,
          this.activeSculptTargetY,
          circles
        );
      } else if (mode === "path" && pts.length >= 2) {
        this.callbacks.onCommitManualPath?.(pts);
      } else if (mode === "river" && pts.length >= 2) {
        this.callbacks.onCommitManualRiver?.(pts);
      }
      this.pointerDownPos = null;
      return;
    }

    if (!this.pointerDownPos || this.terrainMeshes.length === 0) return;
    const dist = Math.hypot(
      e.clientX - this.pointerDownPos.x,
      e.clientY - this.pointerDownPos.y
    );
    this.pointerDownPos = null;
    if (dist > 6) return;

    const hit = this.raycastTerrain(e);
    if (!hit) return;

    if (this.state.puddleMode === "custom" && !this.state.chunkPickActive) {
      this.callbacks.onPlaceCustomPuddle?.(hit.point.x, hit.point.z);
    } else {
      let zKey = hit.object.userData.zoneKey as ZoneKey | undefined;
      if (!zKey) {
        const z = this.evaluator.getZoneAt(hit.point.x, hit.point.z);
        if (z) zKey = makeZoneKey(z.gx, z.gz);
      }
      if (zKey) {
        this.callbacks.onSelectZoneFromViewport?.(
          zKey,
          e.shiftKey || e.ctrlKey || e.metaKey
        );
      }
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== "function") {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private startLoop(): void {
    const tick = () => {
      if (this.disposed) return;
      const delta = Math.min(0.1, this.clock.getDelta());
      const elapsed = this.clock.getElapsedTime();

      if (this.camTransitionActive) {
        const lambda = 6.5;
        this.camera.position.x = THREE.MathUtils.damp(
          this.camera.position.x,
          _targetCamPos.x,
          lambda,
          delta
        );
        this.camera.position.y = THREE.MathUtils.damp(
          this.camera.position.y,
          _targetCamPos.y,
          lambda,
          delta
        );
        this.camera.position.z = THREE.MathUtils.damp(
          this.camera.position.z,
          _targetCamPos.z,
          lambda,
          delta
        );
        this.controls.target.x = THREE.MathUtils.damp(
          this.controls.target.x,
          _targetCtrlPos.x,
          lambda,
          delta
        );
        this.controls.target.y = THREE.MathUtils.damp(
          this.controls.target.y,
          _targetCtrlPos.y,
          lambda,
          delta
        );
        this.controls.target.z = THREE.MathUtils.damp(
          this.controls.target.z,
          _targetCtrlPos.z,
          lambda,
          delta
        );
        if (
          this.camera.position.distanceToSquared(_targetCamPos) < 0.04 &&
          this.controls.target.distanceToSquared(_targetCtrlPos) < 0.04
        ) {
          this.camTransitionActive = false;
          this.callbacks.onCameraChange?.();
        }
      }

      // Gentle water flow scrolling on contoured rivers & drawn lakes
      this.sharedTextures.riverWater.offset.y = -(elapsed * 0.16) % 1;
      this.sharedTextures.riverWaterBump.offset.y = -(elapsed * 0.16) % 1;

      const windAmp = (this.state.wind / 100) * 0.04;
      this.biomeBuckets.forEach((bucket) => {
        if (windAmp > 0.0002 && bucket.pineTrunk && bucket.pineFoliage) {
          for (let i = 0; i < bucket.pines.length; i++) {
            const t = bucket.pines[i];
            const windGust =
              Math.sin(elapsed * 1.45 + t.phase + t.x * 0.08) * windAmp;
            const swayZ =
              Math.cos(elapsed * 1.12 + t.phase * 1.3 + t.z * 0.08) *
              windAmp *
              0.7;
            _animDummy.position.set(t.x, t.y, t.z);
            _animDummy.rotation.set(
              t.leanX + windGust,
              t.rotY,
              t.leanZ + swayZ
            );
            _animDummy.scale.set(t.sx, t.sy, t.sz);
            _animDummy.updateMatrix();
            bucket.pineTrunk.setMatrixAt(i, _animDummy.matrix);
            bucket.pineFoliage.setMatrixAt(i, _animDummy.matrix);
          }
          bucket.pineTrunk.instanceMatrix.needsUpdate = true;
          bucket.pineFoliage.instanceMatrix.needsUpdate = true;
        }

        if (windAmp > 0.0002 && bucket.broadTrunk && bucket.broadCanopy) {
          for (let i = 0; i < bucket.broads.length; i++) {
            const t = bucket.broads[i];
            const windGust =
              Math.sin(elapsed * 1.25 + t.phase + t.x * 0.07) * windAmp * 0.85;
            const swayZ =
              Math.cos(elapsed * 0.98 + t.phase * 1.2 + t.z * 0.07) *
              windAmp *
              0.65;
            _animDummy.position.set(t.x, t.y, t.z);
            _animDummy.rotation.set(
              t.leanX + windGust,
              t.rotY,
              t.leanZ + swayZ
            );
            _animDummy.scale.set(t.sx, t.sy, t.sz);
            _animDummy.updateMatrix();
            bucket.broadTrunk.setMatrixAt(i, _animDummy.matrix);
            bucket.broadCanopy.setMatrixAt(i, _animDummy.matrix);
          }
          bucket.broadTrunk.instanceMatrix.needsUpdate = true;
          bucket.broadCanopy.instanceMatrix.needsUpdate = true;
        }

        if (bucket.lilypads && bucket.lilypadRecords.length > 0) {
          for (let i = 0; i < bucket.lilypadRecords.length; i++) {
            const lp = bucket.lilypadRecords[i];
            const bob = Math.sin(elapsed * 1.35 + lp.phase) * 0.012;
            const yaw = lp.rotY + Math.sin(elapsed * 0.4 + lp.phase) * 0.06;
            _animDummy.position.set(lp.x, lp.baseY + bob, lp.z);
            _animDummy.rotation.set(0, yaw, 0);
            _animDummy.scale.set(lp.scale, lp.scale, lp.scale);
            _animDummy.updateMatrix();
            bucket.lilypads.setMatrixAt(i, _animDummy.matrix);
          }
          bucket.lilypads.instanceMatrix.needsUpdate = true;
        }

        if (bucket.lotusBlossoms && bucket.lotusRecords.length > 0) {
          for (let i = 0; i < bucket.lotusRecords.length; i++) {
            const lt = bucket.lotusRecords[i];
            const bob = Math.sin(elapsed * 1.35 + lt.phase) * 0.012;
            const yaw = lt.rotY + Math.sin(elapsed * 0.4 + lt.phase) * 0.06;
            _animDummy.position.set(lt.x, lt.baseY + bob, lt.z);
            _animDummy.rotation.set(0, yaw, 0);
            _animDummy.scale.set(lt.scale, lt.scale, lt.scale);
            _animDummy.updateMatrix();
            bucket.lotusBlossoms.setMatrixAt(i, _animDummy.matrix);
          }
          bucket.lotusBlossoms.instanceMatrix.needsUpdate = true;
        }
      });

      if (this.magmaPoolMaterials.length > 0) {
        const pulse = 1.22 + Math.sin(elapsed * 2.1) * 0.24;
        for (let i = 0; i < this.magmaPoolMaterials.length; i++) {
          this.magmaPoolMaterials[i].emissiveIntensity = pulse;
        }
      }

      if (this.state.pollenEnabled) {
        const posAttr = this.particleGeo.attributes
          .position as THREE.BufferAttribute;
        const driftSpeed = 0.35 + (this.state.wind / 100) * 1.25;
        for (let i = 0; i < PARTICLE_COUNT; i++) {
          const bx = this.particleBasePos[i * 3];
          const by = this.particleBasePos[i * 3 + 1];
          const bz = this.particleBasePos[i * 3 + 2];
          posAttr.setXYZ(
            i,
            bx +
              Math.sin(elapsed * 0.55 + i) * 1.4 +
              Math.sin(elapsed * 0.18 * driftSpeed) * 2.2,
            by + Math.sin(elapsed * 0.8 + i * 1.7) * 0.75,
            bz + Math.cos(elapsed * 0.48 + i * 1.3) * 1.4
          );
        }
        posAttr.needsUpdate = true;
      }

      this.controls.update();
      this.renderer.render(this.scene, this.camera);

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.renderer.render(this.scene, this.camera);
      this.afterDraw(tick);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private disposeTreeGeos(): void {
    this.sharedGeos.pineTrunk.dispose();
    this.sharedGeos.pineFoliage.dispose();
    this.sharedGeos.broadTrunk.dispose();
    this.sharedGeos.broadCanopy.dispose();
    this.sharedGeos.rock.dispose();
    this.sharedGeos.basaltRock.dispose();
    this.sharedGeos.sandstoneRock.dispose();
    this.sharedGeos.slateRock.dispose();
    this.sharedGeos.crystalRock.dispose();
    this.sharedGeos.obsidianRock.dispose();
    this.sharedGeos.cactus.dispose();
    this.sharedGeos.lilypad.dispose();
    this.sharedGeos.lotus.dispose();
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    window.removeEventListener("resize", this.boundResize);
    this.controls.removeEventListener("end", this.boundControlsEnd);
    this.renderer.domElement.removeEventListener(
      "pointerdown",
      this.boundPointerDown
    );
    this.renderer.domElement.removeEventListener(
      "pointermove",
      this.boundPointerMove
    );
    window.removeEventListener("pointerup", this.boundPointerUp);
    this.renderer.domElement.removeEventListener(
      "pointerleave",
      this.boundPointerLeave
    );
    this.renderer.domElement.removeEventListener(
      "webglcontextlost",
      this.boundContextLost
    );
    this.renderer.domElement.removeEventListener(
      "webglcontextrestored",
      this.boundContextRestored
    );

    this.clearForestGroup();
    this.clearGroupChildren(this.previewGroup);
    this.disposeTreeGeos();

    Object.values(this.sharedTextures).forEach((t) => t.dispose());
    (["mud", "bark", "pine", "broadleaf", "rock"] as const).forEach((k) => {
      this.customOverrides[k]?.dispose();
    });

    this.particleGeo.dispose();
    this.particleMat.dispose();
    this.skyMat.dispose();
    this.envRenderTarget?.dispose();
    this.controls.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
