import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import {
  BiomeId,
  ExportFormatId,
  ExportProgressCallback,
  ExportTextureQualitySettings,
  ExportTextureResolution,
  SurfaceZoneCategory,
} from "../types/world";
import { TerrainEvaluator } from "./terrainMath";
import {
  createZoneTerrainCanvasAsync,
  CustomTextureOverrides,
  ProceduralExportSurfaceId,
  renderHighResExportSurface,
  scaleCanvasHighQuality,
  SharedTextureLibrary,
} from "./textures";
import { saveBlobFile } from "../utils/fileIO";

export const DEFAULT_EXPORT_TEXTURE_QUALITY: ExportTextureQualitySettings = {
  terrain: 4096,
  water: 2048,
  foliage: 1024,
  rocks: 1024,
};

export interface BiomeExportGroup {
  biomeId: BiomeId;
  biomeName: string;
  useBasaltRocks: boolean;
  snowFoliage: boolean;
  poolKind: "mud" | "ice" | "quicksand" | "bog" | "magma";
  terrainMeshes: THREE.Mesh[];
  poolMesh: THREE.Mesh | null;
  poolMeshes?: THREE.Mesh[];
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
}

export interface ExportScenePayload {
  seed: number;
  biomeGroups: BiomeExportGroup[];
  textures: SharedTextureLibrary;
  customOverrides: CustomTextureOverrides;
  evaluator?: TerrainEvaluator;
  textureQuality?: ExportTextureQualitySettings;
  separateSurfaceZones?: boolean;
  onProgress?: ExportProgressCallback;
  signal?: AbortSignal;
}

export function isExportCancelledError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Export cancelled", "AbortError");
  }
}

interface HighResExportResolver {
  quality: ExportTextureQualitySettings;
  getTerrainCanvas: (
    mesh: THREE.Mesh,
    onRowProgress?: (fraction: number) => void
  ) => Promise<HTMLCanvasElement | null>;
  getCanvasForTexture: (
    tex: THREE.Texture | null | undefined,
    fallbackCategory?: keyof ExportTextureQualitySettings
  ) => HTMLCanvasElement | null;
  getCanvasForTextureAsync: (
    tex: THREE.Texture | null | undefined,
    fallbackCategory?: keyof ExportTextureQualitySettings
  ) => Promise<HTMLCanvasElement | null>;
  getThreeTextureForExport: (
    tex: THREE.Texture | null | undefined,
    isColor: boolean,
    fallbackCategory?: keyof ExportTextureQualitySettings
  ) => THREE.Texture | null;
  getThreeTextureForExportAsync: (
    tex: THREE.Texture | null | undefined,
    isColor: boolean,
    fallbackCategory?: keyof ExportTextureQualitySettings
  ) => Promise<THREE.Texture | null>;
  getThreeTerrainTextureForExport: (
    mesh: THREE.Mesh,
    fallbackTex: THREE.Texture | null | undefined,
    onRowProgress?: (fraction: number) => void
  ) => Promise<THREE.Texture | null>;
  getMaxSizeForTexture: (
    tex: THREE.Texture | null | undefined,
    fallbackCategory?: keyof ExportTextureQualitySettings
  ) => ExportTextureResolution;
  dispose: () => void;
}

const nextMacrotask = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0));

function buildHighResExportResolver(
  payload: ExportScenePayload
): HighResExportResolver {
  const quality: ExportTextureQualitySettings =
    payload.textureQuality ?? DEFAULT_EXPORT_TEXTURE_QUALITY;
  const lib = payload.textures;
  const ov = payload.customOverrides;

  // Map every shared viewport texture to its procedural surface id, slot, and quality bucket.
  type TexSlotInfo = {
    surface: ProceduralExportSurfaceId;
    slot: "map" | "bump" | "emissive";
    category: keyof ExportTextureQualitySettings;
    override?: THREE.CanvasTexture | null;
  };
  const infoMap = new Map<THREE.Texture, TexSlotInfo>();
  const reg = (
    tex: THREE.Texture | null | undefined,
    surface: ProceduralExportSurfaceId,
    slot: "map" | "bump" | "emissive",
    category: keyof ExportTextureQualitySettings,
    override?: THREE.CanvasTexture | null
  ) => {
    if (tex) infoMap.set(tex, { surface, slot, category, override });
  };

  reg(lib.bark, "bark", "map", "foliage", ov.bark);
  reg(lib.barkBump, "bark", "bump", "foliage");
  reg(lib.pine, "pine", "map", "foliage", ov.pine);
  reg(lib.broadleaf, "broadleaf", "map", "foliage", ov.broadleaf);
  reg(lib.snowPine, "snowPine", "map", "foliage", ov.pine);
  reg(lib.snowBroadleaf, "snowBroadleaf", "map", "foliage", ov.broadleaf);
  reg(lib.cactus, "cactus", "map", "foliage");
  reg(lib.cactusBump, "cactus", "bump", "foliage");
  reg(lib.lilypad, "lilypad", "map", "foliage");
  reg(lib.lotus, "lotus", "map", "foliage");

  reg(lib.rock, "rock", "map", "rocks", ov.rock);
  reg(lib.rockBump, "rock", "bump", "rocks");
  reg(lib.basalt, "basalt", "map", "rocks");
  reg(lib.basaltBump, "basalt", "bump", "rocks");
  reg(lib.sandstone, "sandstone", "map", "rocks");
  reg(lib.sandstoneBump, "sandstone", "bump", "rocks");
  reg(lib.slate, "slate", "map", "rocks");
  reg(lib.slateBump, "slate", "bump", "rocks");
  reg(lib.crystal, "crystal", "map", "rocks");
  reg(lib.obsidian, "obsidian", "map", "rocks");

  reg(lib.mud, "mud", "map", "water", ov.mud);
  reg(lib.mudBump, "mud", "bump", "water");
  reg(lib.poolIce, "poolIce", "map", "water", ov.mud);
  reg(lib.poolIceBump, "poolIce", "bump", "water");
  reg(lib.poolQuicksand, "poolQuicksand", "map", "water", ov.mud);
  reg(lib.poolQuicksandBump, "poolQuicksand", "bump", "water");
  reg(lib.poolBog, "poolBog", "map", "water", ov.mud);
  reg(lib.poolBogBump, "poolBog", "bump", "water");
  reg(lib.poolMagma, "poolMagma", "map", "water", ov.mud);
  reg(lib.poolMagmaBump, "poolMagma", "bump", "water");
  reg(lib.poolMagmaEmissive, "poolMagma", "emissive", "water");
  reg(lib.riverWater, "riverWater", "map", "water");
  reg(lib.riverWaterBump, "riverWater", "bump", "water");

  // Also map custom override texture instances themselves back to their quality bucket.
  if (ov.bark) reg(ov.bark, "bark", "map", "foliage", ov.bark);
  if (ov.pine) reg(ov.pine, "pine", "map", "foliage", ov.pine);
  if (ov.broadleaf) reg(ov.broadleaf, "broadleaf", "map", "foliage", ov.broadleaf);
  if (ov.rock) reg(ov.rock, "rock", "map", "rocks", ov.rock);
  if (ov.mud) reg(ov.mud, "mud", "map", "water", ov.mud);

  const surfaceCache = new Map<
    string,
    { map: HTMLCanvasElement; bump?: HTMLCanvasElement; emissive?: HTMLCanvasElement }
  >();
  const terrainCanvasCache = new Map<string, HTMLCanvasElement>();
  const threeTexCache = new Map<HTMLCanvasElement, THREE.CanvasTexture>();

  const getOrRenderSurface = (
    surface: ProceduralExportSurfaceId,
    size: number
  ) => {
    const key = `${surface}@${size}`;
    let set = surfaceCache.get(key);
    if (!set) {
      set = renderHighResExportSurface(surface, size);
      surfaceCache.set(key, set);
    }
    return set;
  };

  const getCanvasForTexture = (
    tex: THREE.Texture | null | undefined,
    fallbackCategory: keyof ExportTextureQualitySettings = "foliage"
  ): HTMLCanvasElement | null => {
    if (!tex) return null;
    const info = infoMap.get(tex);
    const targetSize = info ? quality[info.category] : quality[fallbackCategory];

    // Preserve user custom overrides (upscale cleanly if smaller than selected quality)
    if (info && info.slot === "map" && info.override && tex === info.override) {
      const ovCanvas = info.override.image as HTMLCanvasElement | undefined;
      if (ovCanvas && typeof ovCanvas.getContext === "function") {
        return scaleCanvasHighQuality(ovCanvas, targetSize);
      }
    }

    if (info) {
      const set = getOrRenderSurface(info.surface, targetSize);
      return set[info.slot] ?? set.map;
    }

    const src = tex.image as HTMLCanvasElement | undefined;
    if (src && typeof src.toBlob === "function") {
      return src;
    }
    return null;
  };

  const getCanvasForTextureAsync = async (
    tex: THREE.Texture | null | undefined,
    fallbackCategory: keyof ExportTextureQualitySettings = "foliage"
  ): Promise<HTMLCanvasElement | null> => {
    throwIfAborted(payload.signal);
    if (!tex) return null;
    const info = infoMap.get(tex);
    const targetSize = info ? quality[info.category] : quality[fallbackCategory];
    if (info && !surfaceCache.has(`${info.surface}@${targetSize}`)) {
      await nextMacrotask();
      throwIfAborted(payload.signal);
    }
    return getCanvasForTexture(tex, fallbackCategory);
  };

  const getTerrainCanvas = async (
    mesh: THREE.Mesh,
    onRowProgress?: (fraction: number) => void
  ): Promise<HTMLCanvasElement | null> => {
    throwIfAborted(payload.signal);
    const mat = mesh.material as THREE.MeshStandardMaterial;
    const zoneKey = mesh.userData?.zoneKey as string | undefined;
    if (payload.evaluator && zoneKey) {
      const cached = terrainCanvasCache.get(zoneKey);
      if (cached) {
        onRowProgress?.(1);
        return cached;
      }
      const zone = payload.evaluator.activeZones.find(
        (z) => `${z.gx},${z.gz}` === zoneKey
      );
      if (zone) {
        await nextMacrotask();
        throwIfAborted(payload.signal);
        const canvas = await createZoneTerrainCanvasAsync(
          payload.evaluator,
          zone,
          ov.terrain,
          ov.path,
          quality.terrain,
          onRowProgress,
          payload.signal
        );
        terrainCanvasCache.set(zoneKey, canvas);
        return canvas;
      }
    }
    const existing = mat?.map?.image as HTMLCanvasElement | undefined;
    if (existing && typeof existing.toBlob === "function") {
      onRowProgress?.(1);
      return scaleCanvasHighQuality(existing, quality.terrain);
    }
    onRowProgress?.(1);
    return null;
  };

  const wrapCanvas = (
    canvas: HTMLCanvasElement,
    template: THREE.Texture | null | undefined,
    isColor: boolean
  ): THREE.CanvasTexture => {
    let tex = threeTexCache.get(canvas);
    if (!tex) {
      tex = new THREE.CanvasTexture(canvas);
      if (template) {
        tex.wrapS = template.wrapS;
        tex.wrapT = template.wrapT;
        tex.repeat.copy(template.repeat);
        tex.offset.copy(template.offset);
      }
      tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.needsUpdate = true;
      threeTexCache.set(canvas, tex);
    }
    return tex;
  };

  const getThreeTextureForExport = (
    tex: THREE.Texture | null | undefined,
    isColor: boolean,
    fallbackCategory: keyof ExportTextureQualitySettings = "foliage"
  ): THREE.Texture | null => {
    if (!tex) return null;
    const canvas = getCanvasForTexture(tex, fallbackCategory);
    if (!canvas) return tex;
    return wrapCanvas(canvas, tex, isColor);
  };

  const getThreeTextureForExportAsync = async (
    tex: THREE.Texture | null | undefined,
    isColor: boolean,
    fallbackCategory: keyof ExportTextureQualitySettings = "foliage"
  ): Promise<THREE.Texture | null> => {
    if (!tex) return null;
    const canvas = await getCanvasForTextureAsync(tex, fallbackCategory);
    if (!canvas) return tex;
    return wrapCanvas(canvas, tex, isColor);
  };

  const getThreeTerrainTextureForExport = async (
    mesh: THREE.Mesh,
    fallbackTex: THREE.Texture | null | undefined,
    onRowProgress?: (fraction: number) => void
  ): Promise<THREE.Texture | null> => {
    const canvas = await getTerrainCanvas(mesh, onRowProgress);
    if (!canvas) return fallbackTex ?? null;
    return wrapCanvas(canvas, fallbackTex, true);
  };

  const getMaxSizeForTexture = (
    tex: THREE.Texture | null | undefined,
    fallbackCategory: keyof ExportTextureQualitySettings = "foliage"
  ): ExportTextureResolution => {
    if (!tex) return quality[fallbackCategory];
    const info = infoMap.get(tex);
    return info ? quality[info.category] : quality[fallbackCategory];
  };

  const dispose = () => {
    threeTexCache.forEach((t) => t.dispose());
    threeTexCache.clear();
    surfaceCache.clear();
    terrainCanvasCache.clear();
  };

  return {
    quality,
    getTerrainCanvas,
    getCanvasForTexture,
    getCanvasForTextureAsync,
    getThreeTextureForExport,
    getThreeTextureForExportAsync,
    getThreeTerrainTextureForExport,
    getMaxSizeForTexture,
    dispose,
  };
}

async function canvasToUint8Array(
  canvas: HTMLCanvasElement
): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/png")
  );
  if (!blob) return new Uint8Array();
  return new Uint8Array(await blob.arrayBuffer());
}

function cloneExportMaterial(
  src: THREE.Material,
  forceVertexColors = false,
  mapOverride?: THREE.Texture | null,
  emissiveMapOverride?: THREE.Texture | null
): THREE.MeshStandardMaterial {
  const std = src as THREE.MeshStandardMaterial;
  const mat = new THREE.MeshStandardMaterial({
    map: mapOverride !== undefined ? mapOverride : std.map ?? null,
    emissiveMap:
      emissiveMapOverride !== undefined
        ? emissiveMapOverride
        : std.emissiveMap ?? null,
    color: std.color ? std.color.clone() : new THREE.Color(0xffffff),
    emissive: std.emissive ? std.emissive.clone() : new THREE.Color(0x000000),
    emissiveIntensity: std.emissiveIntensity ?? 1,
    roughness: std.roughness ?? 0.85,
    metalness: std.metalness ?? 0.02,
    alphaTest: std.alphaTest ?? 0,
    transparent: std.transparent ?? false,
    opacity: std.opacity ?? 1,
    side: std.side ?? THREE.FrontSide,
    vertexColors: forceVertexColors || Boolean(std.vertexColors),
  });
  return mat;
}

function bakeInstanceColorIntoGeometry(
  geo: THREE.BufferGeometry,
  color: THREE.Color
): void {
  const pos = geo.attributes.position;
  if (!pos) return;
  const count = pos.count;
  const existing = geo.attributes.color as THREE.BufferAttribute | undefined;
  if (existing) {
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3] = existing.getX(i) * color.r;
      arr[i * 3 + 1] = existing.getY(i) * color.g;
      arr[i * 3 + 2] = existing.getZ(i) * color.b;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  } else {
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3] = color.r;
      arr[i * 3 + 1] = color.g;
      arr[i * 3 + 2] = color.b;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  }
}

async function expandInstancedMeshToGroupAsync(
  instMesh: THREE.InstancedMesh | null,
  targetGroup: THREE.Group,
  resolver: HighResExportResolver,
  category: keyof ExportTextureQualitySettings,
  maxInstances = 220,
  signal?: AbortSignal
): Promise<void> {
  if (!instMesh || instMesh.count === 0) return;
  throwIfAborted(signal);
  const mat4 = new THREE.Matrix4();
  const instColor = new THREE.Color();
  const hasInstColor = Boolean(instMesh.instanceColor);
  const count = Math.min(instMesh.count, maxInstances);
  const srcMat = instMesh.material as THREE.MeshStandardMaterial;
  const mapTex = await resolver.getThreeTextureForExportAsync(
    srcMat.map,
    true,
    category
  );
  const emissiveTex = await resolver.getThreeTextureForExportAsync(
    srcMat.emissiveMap,
    true,
    category
  );
  const sharedMat = cloneExportMaterial(
    srcMat,
    hasInstColor,
    mapTex,
    emissiveTex
  );

  let lastYield = performance.now();
  for (let i = 0; i < count; i++) {
    throwIfAborted(signal);
    instMesh.getMatrixAt(i, mat4);
    const partGeo = instMesh.geometry.clone();
    partGeo.applyMatrix4(mat4);
    if (hasInstColor) {
      instMesh.getColorAt(i, instColor);
      bakeInstanceColorIntoGeometry(partGeo, instColor);
    }
    const partMesh = new THREE.Mesh(partGeo, sharedMat);
    partMesh.name = `${instMesh.name}_${i}`;
    targetGroup.add(partMesh);

    if (performance.now() - lastYield >= 14) {
      await nextMacrotask();
      lastYield = performance.now();
    }
  }
}

export async function buildExportableSceneGroup(
  payload: ExportScenePayload,
  resolver: HighResExportResolver,
  format: ExportFormatId = "GLB",
  startPct = 2,
  endPct = 65
): Promise<THREE.Group> {
  const root = new THREE.Group();
  root.name = `TerraGen_Seed_${payload.seed}`;
  const report = (percent: number, stage: string, detail?: string) => {
    payload.onProgress?.({
      format,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      stage,
      detail,
    });
  };

  try {
    const separate = Boolean(payload.separateSurfaceZones);
    const surfaceGroups = new Map<SurfaceZoneCategory, THREE.Group>();
    const surfaceCounters: Record<SurfaceZoneCategory, number> = {
      Mud: 0,
      Water: 0,
      Ice: 0,
      Magma: 0,
    };

    const resolveCategory = (
      mesh: THREE.Mesh,
      fallback: SurfaceZoneCategory
    ): SurfaceZoneCategory => {
      const tagged = mesh.userData?.surfaceZoneCategory;
      if (
        tagged === "Mud" ||
        tagged === "Water" ||
        tagged === "Ice" ||
        tagged === "Magma"
      ) {
        return tagged;
      }
      const lower = (mesh.name || "").toLowerCase();
      if (lower.includes("ice")) return "Ice";
      if (lower.includes("lava") || lower.includes("magma")) return "Magma";
      if (
        lower.includes("mud") ||
        lower.includes("quicksand") ||
        lower.includes("bog")
      ) {
        return "Mud";
      }
      return fallback;
    };

    const poolFallbackCategory = (
      kind: BiomeExportGroup["poolKind"]
    ): SurfaceZoneCategory => {
      if (kind === "ice") return "Ice";
      if (kind === "magma") return "Magma";
      return "Mud";
    };

    const cloneSurfaceMeshAsync = async (
      srcMesh: THREE.Mesh,
      fallbackName: string,
      fallbackCategory: SurfaceZoneCategory,
      biomeGroup: THREE.Group
    ): Promise<void> => {
      throwIfAborted(payload.signal);
      const geo = srcMesh.geometry.clone();
      const srcMat = srcMesh.material as THREE.MeshStandardMaterial;
      const mapTex = await resolver.getThreeTextureForExportAsync(
        srcMat.map,
        true,
        "water"
      );
      const emissiveTex = await resolver.getThreeTextureForExportAsync(
        srcMat.emissiveMap,
        true,
        "water"
      );
      const mat = cloneExportMaterial(srcMat, false, mapTex, emissiveTex);
      const out = new THREE.Mesh(geo, mat);
      out.position.copy(srcMesh.position);
      out.rotation.copy(srcMesh.rotation);
      out.scale.copy(srcMesh.scale);

      if (separate) {
        const cat = resolveCategory(srcMesh, fallbackCategory);
        surfaceCounters[cat] += 1;
        out.name = `${cat}${surfaceCounters[cat]}`;
        let grp = surfaceGroups.get(cat);
        if (!grp) {
          grp = new THREE.Group();
          grp.name = cat;
          surfaceGroups.set(cat, grp);
        }
        grp.add(out);
      } else {
        out.name = srcMesh.name || fallbackName;
        biomeGroup.add(out);
      }
    };

    const totalTerrainMeshes = payload.biomeGroups.reduce(
      (acc, bg) => acc + bg.terrainMeshes.length,
      0
    );
    const totalBiomeGroups = Math.max(1, payload.biomeGroups.length);
    const terrainSpan =
      totalTerrainMeshes > 0 ? (endPct - startPct) * 0.72 : 0;
    const propsStart = startPct + terrainSpan;
    const propsSpan = endPct - propsStart;

    let terrainIdx = 0;
    const biomeGroupsOut: THREE.Group[] = [];

    // Pass 1: Bake all high-resolution terrain chunks with live row-level progress
    for (let bIdx = 0; bIdx < payload.biomeGroups.length; bIdx++) {
      const bg = payload.biomeGroups[bIdx];
      const biomeGroup = new THREE.Group();
      biomeGroup.name = `Biome_${bg.biomeName}`;
      biomeGroupsOut.push(biomeGroup);

      for (const tm of bg.terrainMeshes) {
        throwIfAborted(payload.signal);
        const curIdx = terrainIdx;
        const label = `Chunk ${curIdx + 1} / ${totalTerrainMeshes} (${resolver.quality.terrain}px)`;
        report(
          startPct + (curIdx / Math.max(1, totalTerrainMeshes)) * terrainSpan,
          "Baking terrain textures",
          `${label} — 0%`
        );
        const tGeo = tm.geometry.clone();
        const srcMat = tm.material as THREE.MeshStandardMaterial;
        const hiMap = await resolver.getThreeTerrainTextureForExport(
          tm,
          srcMat.map,
          (frac) => {
            const pct =
              startPct +
              ((curIdx + frac) / Math.max(1, totalTerrainMeshes)) * terrainSpan;
            report(
              pct,
              "Baking terrain textures",
              `${label} — ${Math.round(frac * 100)}%`
            );
          }
        );
        const tMat = cloneExportMaterial(srcMat, false, hiMap, null);
        const tMesh = new THREE.Mesh(tGeo, tMat);
        tMesh.name = tm.name || `${bg.biomeName}_Terrain`;
        biomeGroup.add(tMesh);
        terrainIdx++;
      }
    }

    // Pass 2: Assemble water surfaces, trees, rocks & foliage per biome
    for (let bIdx = 0; bIdx < payload.biomeGroups.length; bIdx++) {
      throwIfAborted(payload.signal);
      const bg = payload.biomeGroups[bIdx];
      const biomeGroup = biomeGroupsOut[bIdx];
      const basePct = propsStart + (bIdx / totalBiomeGroups) * propsSpan;
      const stepPct = propsSpan / totalBiomeGroups;

      report(
        basePct,
        "Preparing water & surface meshes",
        `${bg.biomeName} (${bIdx + 1} / ${totalBiomeGroups})`
      );
      await nextMacrotask();

      const poolFallback = poolFallbackCategory(bg.poolKind);
      if (bg.poolMeshes && bg.poolMeshes.length > 0) {
        for (let idx = 0; idx < bg.poolMeshes.length; idx++) {
          await cloneSurfaceMeshAsync(
            bg.poolMeshes[idx],
            `${bg.biomeName}_Pool_${idx}`,
            poolFallback,
            biomeGroup
          );
        }
      } else if (bg.poolMesh) {
        await cloneSurfaceMeshAsync(
          bg.poolMesh,
          `${bg.biomeName}_Pools`,
          poolFallback,
          biomeGroup
        );
      }

      for (let idx = 0; idx < bg.riverMeshes.length; idx++) {
        await cloneSurfaceMeshAsync(
          bg.riverMeshes[idx],
          `${bg.biomeName}_River_${idx}`,
          "Water",
          biomeGroup
        );
      }

      for (let idx = 0; idx < bg.drawnWaterMeshes.length; idx++) {
        await cloneSurfaceMeshAsync(
          bg.drawnWaterMeshes[idx],
          `${bg.biomeName}_DrawnWater_${idx}`,
          "Water",
          biomeGroup
        );
      }

      report(
        basePct + stepPct * 0.35,
        "Building trees & foliage meshes",
        `${bg.biomeName} (${bIdx + 1} / ${totalBiomeGroups})`
      );
      await expandInstancedMeshToGroupAsync(
        bg.pineTrunk,
        biomeGroup,
        resolver,
        "foliage",
        200,
        payload.signal
      );
      await expandInstancedMeshToGroupAsync(
        bg.pineFoliage,
        biomeGroup,
        resolver,
        "foliage",
        200,
        payload.signal
      );
      await expandInstancedMeshToGroupAsync(
        bg.broadTrunk,
        biomeGroup,
        resolver,
        "foliage",
        200,
        payload.signal
      );
      await expandInstancedMeshToGroupAsync(
        bg.broadCanopy,
        biomeGroup,
        resolver,
        "foliage",
        200,
        payload.signal
      );
      await expandInstancedMeshToGroupAsync(
        bg.cacti,
        biomeGroup,
        resolver,
        "foliage",
        180,
        payload.signal
      );

      report(
        basePct + stepPct * 0.72,
        "Building rocks & details",
        `${bg.biomeName} (${bIdx + 1} / ${totalBiomeGroups})`
      );
      for (const sm of bg.stoneMeshes) {
        await expandInstancedMeshToGroupAsync(
          sm,
          biomeGroup,
          resolver,
          "rocks",
          180,
          payload.signal
        );
      }
      await expandInstancedMeshToGroupAsync(
        bg.lilypads,
        biomeGroup,
        resolver,
        "foliage",
        480,
        payload.signal
      );
      await expandInstancedMeshToGroupAsync(
        bg.lotusBlossoms,
        biomeGroup,
        resolver,
        "foliage",
        280,
        payload.signal
      );

      if (biomeGroup.children.length > 0) {
        root.add(biomeGroup);
      }
    }

    if (separate) {
      (["Mud", "Water", "Ice", "Magma"] as SurfaceZoneCategory[]).forEach(
        (cat) => {
          const grp = surfaceGroups.get(cat);
          if (grp && grp.children.length > 0) {
            root.add(grp);
          }
        }
      );
    }

    report(endPct, "Scene geometry ready");
    return root;
  } catch (err) {
    disposeExportGroup(root);
    throw err;
  }
}

function disposeExportGroup(group: THREE.Group): void {
  const mats = new Set<THREE.Material>();
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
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
}

export async function exportSceneGLB(
  payload: ExportScenePayload
): Promise<{ filename: string; cancelled: boolean }> {
  const resolver = buildHighResExportResolver(payload);
  let expGroup: THREE.Group | null = null;
  try {
    payload.onProgress?.({
      format: "GLB",
      percent: 1,
      stage: "Preparing .GLB export",
      detail: `${resolver.quality.terrain}px terrain textures`,
    });
    await nextMacrotask();
    throwIfAborted(payload.signal);

    expGroup = await buildExportableSceneGroup(payload, resolver, "GLB", 2, 66);
    throwIfAborted(payload.signal);

    payload.onProgress?.({
      format: "GLB",
      percent: 68,
      stage: "Encoding .GLB binary",
      detail: "Packing meshes & PNG textures...",
    });
    await nextMacrotask();
    throwIfAborted(payload.signal);

    let encodePct = 68;
    const tickTimer = setInterval(() => {
      if (payload.signal?.aborted) return;
      encodePct = Math.min(91, encodePct + (92 - encodePct) * 0.14);
      payload.onProgress?.({
        format: "GLB",
        percent: Math.round(encodePct),
        stage: "Encoding .GLB binary",
        detail: "Packing meshes & PNG textures...",
      });
    }, 220);

    const glbBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const exporter = new GLTFExporter();
      exporter.parse(
        expGroup!,
        (result) => {
          clearInterval(tickTimer);
          resolve(result as ArrayBuffer);
        },
        (err) => {
          clearInterval(tickTimer);
          reject(err);
        },
        { binary: true }
      );
    });

    disposeExportGroup(expGroup);
    expGroup = null;
    resolver.dispose();
    throwIfAborted(payload.signal);

    const filename = `terragen_${payload.seed}.glb`;
    payload.onProgress?.({
      format: "GLB",
      percent: 95,
      stage: "Saving file",
      detail: filename,
    });
    await nextMacrotask();

    const blob = new Blob([glbBuffer], {
      type: "model/gltf-binary",
    });
    const res = await saveBlobFile(blob, filename);
    payload.onProgress?.({
      format: "GLB",
      percent: 100,
      stage: res.cancelled ? "Export cancelled" : "Export complete",
      detail: res.filename,
    });
    return { filename: res.filename, cancelled: res.cancelled };
  } catch (err) {
    if (expGroup) disposeExportGroup(expGroup);
    resolver.dispose();
    if (isExportCancelledError(err)) {
      return { filename: `terragen_${payload.seed}.glb`, cancelled: true };
    }
    throw err;
  }
}

// Binary FBX 7.4 Exporter with Biome Group Hierarchy & Embedded PNG Textures
type FbxProp =
  | { t: "C"; v: number }
  | { t: "I"; v: number }
  | { t: "L"; v: number }
  | { t: "D"; v: number }
  | { t: "S"; v: Uint8Array }
  | { t: "R"; v: Uint8Array }
  | { t: "d"; v: Float64Array }
  | { t: "i"; v: Int32Array };

interface FbxNode {
  name: string;
  props: FbxProp[];
  children: FbxNode[];
  _pLen?: number;
  _size?: number;
}

export async function exportSceneFBX(
  payload: ExportScenePayload
): Promise<{ filename: string; meshCount: number; cancelled: boolean }> {
  const resolver = buildHighResExportResolver(payload);
  let expGroup: THREE.Group | null = null;
  const report = (percent: number, stage: string, detail?: string) => {
    payload.onProgress?.({
      format: "FBX",
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      stage,
      detail,
    });
  };
  try {
    report(1, "Preparing .FBX 7.4 export", `${resolver.quality.terrain}px terrain textures`);
    await nextMacrotask();
    throwIfAborted(payload.signal);

    expGroup = await buildExportableSceneGroup(payload, resolver, "FBX", 2, 48);
    throwIfAborted(payload.signal);
    const enc = new TextEncoder();

  const propC = (v: number): FbxProp => ({ t: "C", v: v ? 1 : 0 });
  const propI = (v: number): FbxProp => ({ t: "I", v: v | 0 });
  const propL = (v: number): FbxProp => ({ t: "L", v: Math.trunc(v) });
  const propD = (v: number): FbxProp => ({ t: "D", v: Number(v) });
  const propS = (v: string): FbxProp => ({ t: "S", v: enc.encode(String(v)) });
  const propR = (u8: Uint8Array): FbxProp => ({ t: "R", v: u8 });
  const propDArr = (arr: Float64Array | number[]): FbxProp => ({
    t: "d",
    v: arr instanceof Float64Array ? arr : Float64Array.from(arr),
  });
  const propIArr = (arr: Int32Array | number[]): FbxProp => ({
    t: "i",
    v: arr instanceof Int32Array ? arr : Int32Array.from(arr),
  });
  const node = (
    name: string,
    props: FbxProp[] = [],
    children: FbxNode[] = []
  ): FbxNode => ({ name, props, children });
  const p70 = (
    pName: string,
    t1: string,
    t2: string,
    flags: string,
    ...vals: FbxProp[]
  ) => node("P", [propS(pName), propS(t1), propS(t2), propS(flags), ...vals]);

  const objectNodes: FbxNode[] = [];
  const connNodes: FbxNode[] = [];
  let idCounter = 100000;
  let geoCount = 0;
  let modelCount = 0;
  let meshModelCount = 0;
  let matCount = 0;
  let texCount = 0;
  let vidCount = 0;

  const texCache = new Map<THREE.Texture, number>();
  async function getOrCreateFbxTexture(
    threeTex: THREE.Texture | null,
    baseName: string
  ): Promise<number | null> {
    if (!threeTex || !threeTex.image) return null;
    if (texCache.has(threeTex)) return texCache.get(threeTex)!;
    const canvas = threeTex.image as HTMLCanvasElement;
    if (typeof canvas.toBlob !== "function") return null;

    const pngBytes = await canvasToUint8Array(canvas);
    if (
      pngBytes.length < 8 ||
      pngBytes[0] !== 0x89 ||
      pngBytes[1] !== 0x50 ||
      pngBytes[2] !== 0x4e ||
      pngBytes[3] !== 0x47
    ) {
      return null;
    }
    const vidId = idCounter++;
    const texId = idCounter++;
    const cleanBase =
      baseName
        .replace(/[^\w.-]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 80) || "texture";
    const uniqueBase = `${cleanBase}_${texId}`;
    const fileName = `${uniqueBase}.png`;
    vidCount++;
    texCount++;

    objectNodes.push(
      node(
        "Video",
        [propL(vidId), propS(`${uniqueBase}\x00\x01Video`), propS("Clip")],
        [
          node("Type", [propS("Clip")]),
          node("Properties70", [], [
            p70("Path", "KString", "XRefUrl", "", propS(fileName)),
          ]),
          node("UseMipMap", [propI(0)]),
          node("Filename", [propS(fileName)]),
          node("RelativeFilename", [propS(fileName)]),
          node("Content", [propR(pngBytes)]),
        ]
      )
    );

    objectNodes.push(
      node(
        "Texture",
        [propL(texId), propS(`${uniqueBase}\x00\x01Texture`), propS("")],
        [
          node("Type", [propS("TextureVideoClip")]),
          node("Version", [propI(202)]),
          node("TextureName", [propS(`${uniqueBase}\x00\x01Texture`)]),
          node("Properties70", [], [
            p70("CurrentTextureBlendMode", "enum", "", "", propI(0)),
            p70("UVSet", "KString", "", "", propS("UVMap")),
            p70("UseMaterial", "bool", "", "", propI(1)),
          ]),
          node("Media", [propS(`${uniqueBase}\x00\x01Video`)]),
          node("FileName", [propS(fileName)]),
          node("RelativeFilename", [propS(fileName)]),
          node("ModelUVTranslation", [propD(0), propD(0)]),
          node("ModelUVScaling", [propD(1), propD(1)]),
          node("Texture_Alpha_Source", [propS("None")]),
          node("Cropping", [propI(0), propI(0), propI(0), propI(0)]),
        ]
      )
    );

    connNodes.push(node("C", [propS("OO"), propL(vidId), propL(texId)]));
    texCache.set(threeTex, texId);
    return texId;
  }

  async function processMeshNode(mesh: THREE.Mesh, parentId: number) {
    if (!mesh.geometry) return;
    const geo = mesh.geometry;
    const posAttr = geo.attributes.position;
    if (!posAttr || posAttr.count < 3) return;

    if (!geo.attributes.normal) geo.computeVertexNormals();
    const normAttr = geo.attributes.normal;
    const uvAttr = geo.attributes.uv;
    const idxAttr = geo.index;

    const safeFloat = (v: number): number => (Number.isFinite(v) ? v : 0);
    const vertCount = posAttr.count;
    const verts = new Float64Array(vertCount * 3);
    const normals = new Float64Array(vertCount * 3);
    const uvs = new Float64Array(vertCount * 2);

    for (let i = 0; i < vertCount; i++) {
      verts[i * 3] = safeFloat(posAttr.getX(i));
      verts[i * 3 + 1] = safeFloat(posAttr.getY(i));
      verts[i * 3 + 2] = safeFloat(posAttr.getZ(i));
      normals[i * 3] = safeFloat(normAttr.getX(i));
      normals[i * 3 + 1] = safeFloat(normAttr.getY(i));
      normals[i * 3 + 2] = safeFloat(normAttr.getZ(i));
      if (uvAttr) {
        uvs[i * 2] = safeFloat(uvAttr.getX(i));
        uvs[i * 2 + 1] = safeFloat(uvAttr.getY(i));
      }
    }

    const rawTriCount = idxAttr
      ? Math.floor(idxAttr.count / 3)
      : Math.floor(vertCount / 3);
    const polyVertList: number[] = [];
    const uvIndexList: number[] = [];

    for (let t = 0; t < rawTriCount; t++) {
      const base = t * 3;
      const i0 = idxAttr ? idxAttr.getX(base) : base;
      const i1 = idxAttr ? idxAttr.getX(base + 1) : base + 1;
      const i2 = idxAttr ? idxAttr.getX(base + 2) : base + 2;
      if (
        i0 < 0 ||
        i1 < 0 ||
        i2 < 0 ||
        i0 >= vertCount ||
        i1 >= vertCount ||
        i2 >= vertCount ||
        i0 === i1 ||
        i1 === i2 ||
        i0 === i2
      ) {
        continue;
      }
      polyVertList.push(i0, i1, -(i2 + 1));
      uvIndexList.push(i0, i1, i2);
    }

    if (polyVertList.length < 3) return;
    const polyVertIndices = Int32Array.from(polyVertList);
    const uvIndices = Int32Array.from(uvIndexList);

    const geoId = idCounter++;
    const modelId = idCounter++;
    const matId = idCounter++;
    geoCount++;
    modelCount++;
    meshModelCount++;
    matCount++;

    const safeName = (mesh.name || `Mesh_${meshModelCount}`)
      .replace(/[^\w .()-]+/g, "_")
      .slice(0, 120);
    const stdMat = mesh.material as THREE.MeshStandardMaterial;
    const c = stdMat?.color ?? new THREE.Color(0xd9d9d9);
    const e = stdMat?.emissive ?? new THREE.Color(0x000000);
    const clamp01 = (v: number): number =>
      Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;

    objectNodes.push(
      node(
        "Geometry",
        [propL(geoId), propS(`${safeName}\x00\x01Geometry`), propS("Mesh")],
        [
          node("Vertices", [propDArr(verts)]),
          node("PolygonVertexIndex", [propIArr(polyVertIndices)]),
          node("GeometryVersion", [propI(124)]),
          node("LayerElementNormal", [propI(0)], [
            node("Version", [propI(101)]),
            node("Name", [propS("")]),
            node("MappingInformationType", [propS("ByVertice")]),
            node("ReferenceInformationType", [propS("Direct")]),
            node("Normals", [propDArr(normals)]),
          ]),
          node("LayerElementUV", [propI(0)], [
            node("Version", [propI(101)]),
            node("Name", [propS("UVMap")]),
            node("MappingInformationType", [propS("ByPolygonVertex")]),
            node("ReferenceInformationType", [propS("IndexToDirect")]),
            node("UV", [propDArr(uvs)]),
            node("UVIndex", [propIArr(uvIndices)]),
          ]),
          node("LayerElementMaterial", [propI(0)], [
            node("Version", [propI(101)]),
            node("Name", [propS("")]),
            node("MappingInformationType", [propS("AllSame")]),
            node("ReferenceInformationType", [propS("IndexToDirect")]),
            node("Materials", [propIArr([0])]),
          ]),
          node("Layer", [propI(0)], [
            node("Version", [propI(100)]),
            node("LayerElement", [], [
              node("Type", [propS("LayerElementNormal")]),
              node("TypedIndex", [propI(0)]),
            ]),
            node("LayerElement", [], [
              node("Type", [propS("LayerElementUV")]),
              node("TypedIndex", [propI(0)]),
            ]),
            node("LayerElement", [], [
              node("Type", [propS("LayerElementMaterial")]),
              node("TypedIndex", [propI(0)]),
            ]),
          ]),
        ]
      )
    );

    objectNodes.push(
      node(
        "Model",
        [propL(modelId), propS(`${safeName}\x00\x01Model`), propS("Mesh")],
        [
          node("Version", [propI(232)]),
          node("Properties70", [], [
            p70(
              "Lcl Translation",
              "Lcl Translation",
              "",
              "A",
              propD(0),
              propD(0),
              propD(0)
            ),
            p70(
              "Lcl Rotation",
              "Lcl Rotation",
              "",
              "A",
              propD(0),
              propD(0),
              propD(0)
            ),
            p70(
              "Lcl Scaling",
              "Lcl Scaling",
              "",
              "A",
              propD(1),
              propD(1),
              propD(1)
            ),
            p70("DefaultAttributeIndex", "int", "Integer", "", propI(0)),
          ]),
          node("Shading", [propC(1)]),
          node("Culling", [propS("CullingOff")]),
        ]
      )
    );

    objectNodes.push(
      node(
        "Material",
        [propL(matId), propS(`${safeName}_Mat\x00\x01Material`), propS("")],
        [
          node("Version", [propI(102)]),
          node("ShadingModel", [propS("phong")]),
          node("MultiLayer", [propI(0)]),
          node("Properties70", [], [
            p70(
              "DiffuseColor",
              "Color",
              "",
              "A",
              propD(clamp01(c.r)),
              propD(clamp01(c.g)),
              propD(clamp01(c.b))
            ),
            p70(
              "EmissiveColor",
              "Color",
              "",
              "A",
              propD(clamp01(e.r)),
              propD(clamp01(e.g)),
              propD(clamp01(e.b))
            ),
            p70(
              "SpecularColor",
              "Color",
              "",
              "A",
              propD(0.1),
              propD(0.1),
              propD(0.1)
            ),
            p70("Shininess", "Number", "", "A", propD(8.0)),
            p70("Opacity", "Number", "", "A", propD(1.0)),
          ]),
        ]
      )
    );

    connNodes.push(node("C", [propS("OO"), propL(geoId), propL(modelId)]));
    connNodes.push(node("C", [propS("OO"), propL(modelId), propL(parentId)]));
    connNodes.push(node("C", [propS("OO"), propL(matId), propL(modelId)]));

    if (stdMat && stdMat.map) {
      const texId = await getOrCreateFbxTexture(
        stdMat.map,
        `${safeName.toLowerCase()}_albedo`
      );
      if (texId !== null) {
        connNodes.push(
          node("C", [
            propS("OP"),
            propL(texId),
            propL(matId),
            propS("DiffuseColor"),
          ])
        );
      }
    }
    if (stdMat && stdMat.emissiveMap) {
      const emTexId = await getOrCreateFbxTexture(
        stdMat.emissiveMap,
        `${safeName.toLowerCase()}_emissive`
      );
      if (emTexId !== null) {
        connNodes.push(
          node("C", [
            propS("OP"),
            propL(emTexId),
            propL(matId),
            propS("EmissiveColor"),
          ])
        );
      }
    }
  }

  let totalMeshesToEncode = 0;
  for (const child of expGroup.children) {
    if (child instanceof THREE.Group) {
      for (const sub of child.children) {
        if (sub instanceof THREE.Mesh) totalMeshesToEncode++;
      }
    } else if (child instanceof THREE.Mesh) {
      totalMeshesToEncode++;
    }
  }
  let encodedMeshes = 0;
  let lastEncodeYield = performance.now();

  report(49, "Encoding FBX meshes & textures", `0 / ${totalMeshesToEncode} meshes`);
  await nextMacrotask();

  for (const child of expGroup.children) {
    throwIfAborted(payload.signal);
    if (child instanceof THREE.Group) {
      const grpId = idCounter++;
      modelCount++;
      const grpName = (child.name || `Biome_Group_${modelCount}`)
        .replace(/[^\w .()-]+/g, "_")
        .slice(0, 120);
      objectNodes.push(
        node(
          "Model",
          [propL(grpId), propS(`${grpName}\x00\x01Model`), propS("Null")],
          [
            node("Version", [propI(232)]),
            node("Properties70", [], [
              p70(
                "Lcl Translation",
                "Lcl Translation",
                "",
                "A",
                propD(0),
                propD(0),
                propD(0)
              ),
              p70(
                "Lcl Rotation",
                "Lcl Rotation",
                "",
                "A",
                propD(0),
                propD(0),
                propD(0)
              ),
              p70(
                "Lcl Scaling",
                "Lcl Scaling",
                "",
                "A",
                propD(1),
                propD(1),
                propD(1)
              ),
            ]),
            node("Shading", [propC(1)]),
            node("Culling", [propS("CullingOff")]),
          ]
        )
      );
      connNodes.push(node("C", [propS("OO"), propL(grpId), propL(0)]));

      for (const sub of child.children) {
        if (sub instanceof THREE.Mesh) {
          throwIfAborted(payload.signal);
          await processMeshNode(sub, grpId);
          encodedMeshes++;
          if (performance.now() - lastEncodeYield >= 14) {
            const pct =
              49 +
              (encodedMeshes / Math.max(1, totalMeshesToEncode)) * 27;
            report(
              pct,
              "Encoding FBX meshes & textures",
              `Mesh ${encodedMeshes} / ${totalMeshesToEncode}`
            );
            await nextMacrotask();
            lastEncodeYield = performance.now();
          }
        }
      }
    } else if (child instanceof THREE.Mesh) {
      throwIfAborted(payload.signal);
      await processMeshNode(child, 0);
      encodedMeshes++;
      if (performance.now() - lastEncodeYield >= 14) {
        const pct =
          49 + (encodedMeshes / Math.max(1, totalMeshesToEncode)) * 27;
        report(
          pct,
          "Encoding FBX meshes & textures",
          `Mesh ${encodedMeshes} / ${totalMeshesToEncode}`
        );
        await nextMacrotask();
        lastEncodeYield = performance.now();
      }
    }
  }

  const defChildren: FbxNode[] = [
    node("Version", [propI(100)]),
    node("Count", [
      propI(1 + geoCount + modelCount + matCount + texCount + vidCount),
    ]),
    node("ObjectType", [propS("GlobalSettings")], [node("Count", [propI(1)])]),
  ];
  if (geoCount > 0) {
    defChildren.push(
      node("ObjectType", [propS("Geometry")], [node("Count", [propI(geoCount)])])
    );
  }
  if (modelCount > 0) {
    defChildren.push(
      node("ObjectType", [propS("Model")], [node("Count", [propI(modelCount)])])
    );
  }
  if (matCount > 0) {
    defChildren.push(
      node("ObjectType", [propS("Material")], [node("Count", [propI(matCount)])])
    );
  }
  if (texCount > 0) {
    defChildren.push(
      node("ObjectType", [propS("Texture")], [node("Count", [propI(texCount)])])
    );
  }
  if (vidCount > 0) {
    defChildren.push(
      node("ObjectType", [propS("Video")], [node("Count", [propI(vidCount)])])
    );
  }

  // Fixed CreationTime / FileId / FOOT_ID triple matching Blender's io_scene_fbx/encode_bin.py
  // so strict Autodesk FBX SDK importers (Unity) pass header/footer integrity checks.
  const creationTimeStr = "1970-01-01 10:00:00:000";
  const fileIdBytes = new Uint8Array([
    0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2, 0xbf, 0xc8, 0xb0, 0x2a,
    0xa9, 0x2b, 0xfc, 0xf1,
  ]);

  const rootNodes: FbxNode[] = [
    node("FBXHeaderExtension", [], [
      node("FBXHeaderVersion", [propI(1003)]),
      node("FBXVersion", [propI(7400)]),
      node("EncryptionType", [propI(0)]),
      node("CreationTimeStamp", [], [
        node("Version", [propI(1000)]),
        node("Year", [propI(1970)]),
        node("Month", [propI(1)]),
        node("Day", [propI(1)]),
        node("Hour", [propI(10)]),
        node("Minute", [propI(0)]),
        node("Second", [propI(0)]),
        node("Millisecond", [propI(0)]),
      ]),
      node("Creator", [propS("TerraGen 3D")]),
      node("OtherFlags", [], [node("TCDefinition", [propI(127)])]),
      node(
        "SceneInfo",
        [propS("GlobalInfo\x00\x01SceneInfo"), propS("UserData")],
        [
          node("Type", [propS("UserData")]),
          node("Version", [propI(100)]),
          node("MetaData", [], [
            node("Version", [propI(100)]),
            node("Title", [propS("")]),
            node("Subject", [propS("")]),
            node("Author", [propS("")]),
            node("Keywords", [propS("")]),
            node("Revision", [propS("")]),
            node("Comment", [propS("")]),
          ]),
          node("Properties70", [], [
            p70(
              "DocumentUrl",
              "KString",
              "Url",
              "",
              propS(`terragen_${payload.seed}.fbx`)
            ),
            p70(
              "SrcDocumentUrl",
              "KString",
              "Url",
              "",
              propS(`terragen_${payload.seed}.fbx`)
            ),
            p70("Original", "Compound", "", ""),
            p70(
              "Original|ApplicationVendor",
              "KString",
              "",
              "",
              propS("TerraGen 3D")
            ),
            p70(
              "Original|ApplicationName",
              "KString",
              "",
              "",
              propS("TerraGen 3D")
            ),
            p70("Original|ApplicationVersion", "KString", "", "", propS("1.0")),
            p70(
              "Original|DateTime_GMT",
              "DateTime",
              "",
              "",
              propS("01/01/1970 00:00:00.000")
            ),
            p70("LastSaved", "Compound", "", ""),
            p70(
              "LastSaved|ApplicationVendor",
              "KString",
              "",
              "",
              propS("TerraGen 3D")
            ),
            p70(
              "LastSaved|ApplicationName",
              "KString",
              "",
              "",
              propS("TerraGen 3D")
            ),
            p70("LastSaved|ApplicationVersion", "KString", "", "", propS("1.0")),
            p70(
              "LastSaved|DateTime_GMT",
              "DateTime",
              "",
              "",
              propS("01/01/1970 00:00:00.000")
            ),
          ]),
        ]
      ),
    ]),
    node("FileId", [propR(fileIdBytes)]),
    node("CreationTime", [propS(creationTimeStr)]),
    node("Creator", [propS("TerraGen 3D")]),
    node("GlobalSettings", [], [
      node("Version", [propI(1000)]),
      node("Properties70", [], [
        p70("UpAxis", "int", "Integer", "", propI(1)),
        p70("UpAxisSign", "int", "Integer", "", propI(1)),
        p70("FrontAxis", "int", "Integer", "", propI(2)),
        p70("FrontAxisSign", "int", "Integer", "", propI(1)),
        p70("CoordAxis", "int", "Integer", "", propI(0)),
        p70("CoordAxisSign", "int", "Integer", "", propI(1)),
        p70("OriginalUpAxis", "int", "Integer", "", propI(1)),
        p70("OriginalUpAxisSign", "int", "Integer", "", propI(1)),
        p70("UnitScaleFactor", "double", "Number", "", propD(100.0)),
        p70("OriginalUnitScaleFactor", "double", "Number", "", propD(100.0)),
        p70(
          "AmbientColor",
          "ColorRGB",
          "Color",
          "",
          propD(0),
          propD(0),
          propD(0)
        ),
        p70("DefaultCamera", "KString", "", "", propS("Producer Perspective")),
      ]),
    ]),
    node("Documents", [], [
      node("Count", [propI(1)]),
      node("Document", [propL(1000), propS("Scene"), propS("Scene")], [
        node("Properties70", [], [
          p70("SourceObject", "object", "", ""),
          p70("ActiveAnimStackName", "KString", "", "", propS("")),
        ]),
        node("RootNode", [propL(0)]),
      ]),
    ]),
    node("References", [], []),
    node("Definitions", [], defChildren),
    node("Objects", [], objectNodes),
    node("Connections", [], connNodes),
    node("Takes", [], [node("Current", [propS("")])]),
  ];

  function calcPropSize(p: FbxProp): number {
    switch (p.t) {
      case "C":
        return 2;
      case "I":
        return 5;
      case "L":
      case "D":
        return 9;
      case "S":
      case "R":
        return 5 + p.v.length;
      case "d":
        return 13 + p.v.length * 8;
      case "i":
        return 13 + p.v.length * 4;
    }
  }

  function calcNodeSize(n: FbxNode): number {
    let pLen = 0;
    for (let i = 0; i < n.props.length; i++) pLen += calcPropSize(n.props[i]);
    let cLen = 0;
    for (let i = 0; i < n.children.length; i++) cLen += calcNodeSize(n.children[i]);
    const needsNull = n.children.length > 0 || n.props.length === 0;
    n._pLen = pLen;
    n._size = 13 + n.name.length + pLen + cLen + (needsNull ? 13 : 0);
    return n._size;
  }

  report(77, "Calculating FBX 7.4 binary layout");
  await nextMacrotask();
  throwIfAborted(payload.signal);

  let bodySize = 0;
  for (const rn of rootNodes) bodySize += calcNodeSize(rn);

  const headerSize = 27;
  const afterFooterId = headerSize + bodySize + 13 + 16;
  const padLen = 16 - (afterFooterId % 16);
  const totalSize = afterFooterId + padLen + 4 + 4 + 120 + 16;
  if (totalSize > 0xffffffff) {
    throw new Error("Scene exceeds FBX 7.4 4GB limit; try exporting as .GLB");
  }

  report(
    79,
    "Writing FBX 7.4 binary",
    `${(totalSize / (1024 * 1024)).toFixed(1)} MB`
  );
  await nextMacrotask();
  throwIfAborted(payload.signal);

  const buf = new ArrayBuffer(totalSize);
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);

  u8.set(enc.encode("Kaydara FBX Binary  \0"), 0);
  u8[21] = 0x1a;
  u8[22] = 0x00;
  dv.setUint32(23, 7400, true);

  let cursor = 27;

  function writeProp(p: FbxProp) {
    u8[cursor++] = p.t.charCodeAt(0);
    switch (p.t) {
      case "C":
        u8[cursor++] = p.v ? 1 : 0;
        break;
      case "I":
        dv.setInt32(cursor, p.v, true);
        cursor += 4;
        break;
      case "L": {
        const lo = p.v >>> 0;
        const hi = Math.floor(p.v / 4294967296) >>> 0;
        dv.setUint32(cursor, lo, true);
        dv.setUint32(cursor + 4, hi, true);
        cursor += 8;
        break;
      }
      case "D":
        dv.setFloat64(cursor, p.v, true);
        cursor += 8;
        break;
      case "S":
      case "R":
        dv.setUint32(cursor, p.v.length, true);
        cursor += 4;
        u8.set(p.v, cursor);
        cursor += p.v.length;
        break;
      case "d": {
        const byteLen = p.v.length * 8;
        dv.setUint32(cursor, p.v.length, true);
        dv.setUint32(cursor + 4, 0, true);
        dv.setUint32(cursor + 8, byteLen, true);
        cursor += 12;
        for (let i = 0; i < p.v.length; i++) {
          dv.setFloat64(cursor, p.v[i], true);
          cursor += 8;
        }
        break;
      }
      case "i": {
        const byteLen = p.v.length * 4;
        dv.setUint32(cursor, p.v.length, true);
        dv.setUint32(cursor + 4, 0, true);
        dv.setUint32(cursor + 8, byteLen, true);
        cursor += 12;
        for (let i = 0; i < p.v.length; i++) {
          dv.setInt32(cursor, p.v[i], true);
          cursor += 4;
        }
        break;
      }
    }
  }

  function writeNode(n: FbxNode) {
    const endOffset = cursor + (n._size ?? 0);
    dv.setUint32(cursor, endOffset, true);
    dv.setUint32(cursor + 4, n.props.length, true);
    dv.setUint32(cursor + 8, n._pLen ?? 0, true);
    u8[cursor + 12] = n.name.length;
    cursor += 13;
    for (let i = 0; i < n.name.length; i++) u8[cursor++] = n.name.charCodeAt(i);
    for (let i = 0; i < n.props.length; i++) writeProp(n.props[i]);
    for (let i = 0; i < n.children.length; i++) writeNode(n.children[i]);
    if (n.children.length > 0 || n.props.length === 0) cursor += 13;
  }

  let lastWriteYield = performance.now();
  async function writeRootNodeAsync(n: FbxNode) {
    const endOffset = cursor + (n._size ?? 0);
    dv.setUint32(cursor, endOffset, true);
    dv.setUint32(cursor + 4, n.props.length, true);
    dv.setUint32(cursor + 8, n._pLen ?? 0, true);
    u8[cursor + 12] = n.name.length;
    cursor += 13;
    for (let i = 0; i < n.name.length; i++) u8[cursor++] = n.name.charCodeAt(i);
    for (let i = 0; i < n.props.length; i++) writeProp(n.props[i]);
    for (let i = 0; i < n.children.length; i++) {
      throwIfAborted(payload.signal);
      writeNode(n.children[i]);
      if (performance.now() - lastWriteYield >= 14) {
        const writeFrac = Math.min(1, cursor / Math.max(1, totalSize));
        report(
          79 + writeFrac * 15,
          "Writing FBX 7.4 binary",
          `${Math.round(writeFrac * 100)}% (${(totalSize / (1024 * 1024)).toFixed(1)} MB)`
        );
        await nextMacrotask();
        lastWriteYield = performance.now();
      }
    }
    if (n.children.length > 0 || n.props.length === 0) cursor += 13;
  }

  for (const rn of rootNodes) {
    await writeRootNodeAsync(rn);
  }
  cursor += 13;

  u8.set(
    [
      0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83,
      0x1c, 0xf7, 0x26, 0x7e,
    ],
    cursor
  );
  cursor += 16 + padLen + 4;
  dv.setUint32(cursor, 7400, true);
  cursor += 4 + 120;
  u8.set(
    [
      0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3,
      0x75, 0x8f, 0x29, 0x0b,
    ],
    cursor
  );

  disposeExportGroup(expGroup);
  expGroup = null;
  resolver.dispose();
  throwIfAborted(payload.signal);

  const filename = `terragen_${payload.seed}.fbx`;
  report(96, "Saving file", filename);
  await nextMacrotask();

  const res = await saveBlobFile(
    new Blob([buf], { type: "application/octet-stream" }),
    filename
  );
  report(
    100,
    res.cancelled ? "Export cancelled" : "Export complete",
    res.filename
  );
  return {
    filename: res.filename,
    meshCount: meshModelCount,
    cancelled: res.cancelled,
  };
  } catch (err) {
    if (expGroup) disposeExportGroup(expGroup);
    resolver.dispose();
    if (isExportCancelledError(err)) {
      return {
        filename: `terragen_${payload.seed}.fbx`,
        meshCount: 0,
        cancelled: true,
      };
    }
    throw err;
  }
}

// Pure-JS Uncompressed ZIP Builder (Store Method 0 + CRC32)
const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function buildZipBlobAsync(
  entries: Array<{ name: string; data: Uint8Array }>,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal
): Promise<Blob> {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();
  let lastYield = performance.now();

  for (let i = 0; i < entries.length; i++) {
    throwIfAborted(signal);
    const e = entries[i];
    const nameBytes = enc.encode(e.name);
    const crc = crc32(e.data);
    const size = e.data.length;

    const lh = new DataView(new ArrayBuffer(30 + nameBytes.length));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, size, true);
    lh.setUint32(22, size, true);
    lh.setUint16(26, nameBytes.length, true);
    new Uint8Array(lh.buffer, 30).set(nameBytes);
    localParts.push(new Uint8Array(lh.buffer), e.data);

    const ch = new DataView(new ArrayBuffer(46 + nameBytes.length));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, size, true);
    ch.setUint32(24, size, true);
    ch.setUint16(28, nameBytes.length, true);
    ch.setUint32(42, offset, true);
    new Uint8Array(ch.buffer, 46).set(nameBytes);
    centralParts.push(new Uint8Array(ch.buffer));

    offset += 30 + nameBytes.length + size;

    if (performance.now() - lastYield >= 14) {
      onProgress?.((i + 1) / Math.max(1, entries.length));
      await nextMacrotask();
      lastYield = performance.now();
    }
  }
  onProgress?.(1);

  let centralSize = 0;
  centralParts.forEach((p) => (centralSize += p.length));
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, centralSize, true);
  eocd.setUint32(16, offset, true);

  const blobParts: BlobPart[] = [
    ...localParts.map((u) => u.slice().buffer as ArrayBuffer),
    ...centralParts.map((u) => u.slice().buffer as ArrayBuffer),
    eocd.buffer,
  ];
  return new Blob(blobParts, { type: "application/zip" });
}

function deterministicUnityGuid(seedKey: string): string {
  // Generate a stable 32-hex-char Unity asset GUID from the asset path
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < seedKey.length; i++) {
    const ch = seedKey.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i * 17), 0x27d4eb2d) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31 + i), 0x165667b1) >>> 0;
    h4 = Math.imul(h4 ^ (ch + i * 53), 0x9e3779b1) >>> 0;
  }
  const hex = (n: number) => n.toString(16).padStart(8, "0");
  return `${hex(h1)}${hex(h2)}${hex(h3)}${hex(h4)}`;
}

function buildUnityTextureMeta(
  guid: string,
  maxSize: number,
  isSRGB: boolean,
  isNormalFromHeight: boolean,
  alphaIsTransparency: boolean
): string {
  return `fileFormatVersion: 2
guid: ${guid}
TextureImporter:
  internalIDToNameTable: []
  externalObjects: {}
  serializedVersion: 12
  mipmaps:
    mipMapMode: 0
    enableMipMap: 1
    sRGBTexture: ${isSRGB ? 1 : 0}
    linearTexture: ${isSRGB ? 0 : 1}
    fadeOut: 0
    borderMipMap: 0
    mipMapsPreserveCoverage: ${alphaIsTransparency ? 1 : 0}
    alphaTestReferenceValue: 0.5
    mipMapFadeDistanceStart: 1
    mipMapFadeDistanceEnd: 3
  bumpmap:
    convertToNormalMap: ${isNormalFromHeight ? 1 : 0}
    externalNormalMap: 0
    heightScale: 0.25
    normalMapFilter: 0
    flipGreenChannel: 0
  textureType: ${isNormalFromHeight ? 1 : 0}
  textureShape: 1
  maxTextureSize: ${maxSize}
  textureCompression: 1
  compressionQuality: 50
  alphaSource: ${alphaIsTransparency ? 1 : 0}
  alphaIsTransparency: ${alphaIsTransparency ? 1 : 0}
  readable: 0
  crunchedCompression: 0
  mipmapLimitGroupName: 
  userData: 
  assetBundleName: 
  assetBundleVariant: 
`;
}

function buildUnityMatMeta(guid: string): string {
  return `fileFormatVersion: 2
guid: ${guid}
NativeFormatImporter:
  externalObjects: {}
  mainObjectFileID: 2100000
  userData: 
  assetBundleName: 
  assetBundleVariant: 
`;
}

function buildUnityMatYaml(
  matName: string,
  stdMat: THREE.MeshStandardMaterial,
  assignedTex: {
    mainTexGuid?: string;
    bumpMapGuid?: string;
    emissionMapGuid?: string;
  }
): string {
  const c = stdMat.color ?? new THREE.Color(0xffffff);
  const e = stdMat.emissive ?? new THREE.Color(0x000000);
  const eInt = stdMat.emissiveIntensity ?? 1;
  const smoothness = Math.max(0, Math.min(1, 1 - (stdMat.roughness ?? 0.85)));
  const metallic = Math.max(0, Math.min(1, stdMat.metalness ?? 0.0));
  const cutoff = stdMat.alphaTest ?? 0;
  const alpha = stdMat.transparent ? Math.max(0, Math.min(1, stdMat.opacity ?? 1)) : 1;
  const isCutout = cutoff > 0;
  const isTransparent = !isCutout && Boolean(stdMat.transparent && alpha < 0.999);
  const mode = isCutout ? 1 : isTransparent ? 3 : 0;
  const renderQueue = isCutout ? 2450 : isTransparent ? 3000 : -1;
  const keywords: string[] = [];
  if (assignedTex.bumpMapGuid) keywords.push("_NORMALMAP");
  if (assignedTex.emissionMapGuid) keywords.push("_EMISSION");
  if (isCutout) keywords.push("_ALPHATEST_ON");
  if (isTransparent) keywords.push("_ALPHAPREMULTIPLY_ON");

  // Emit ONLY texture slots that are actually assigned to this material.
  const texEnvs: string[] = [];
  if (assignedTex.mainTexGuid) {
    const sx = stdMat.map?.repeat?.x ?? 1;
    const sy = stdMat.map?.repeat?.y ?? 1;
    const ox = stdMat.map?.offset?.x ?? 0;
    const oy = stdMat.map?.offset?.y ?? 0;
    texEnvs.push(`    - _MainTex:
        m_Texture: {fileID: 2800000, guid: ${assignedTex.mainTexGuid}, type: 3}
        m_Scale: {x: ${sx}, y: ${sy}}
        m_Offset: {x: ${ox}, y: ${oy}}`);
  }
  if (assignedTex.bumpMapGuid) {
    const sx = stdMat.bumpMap?.repeat?.x ?? stdMat.map?.repeat?.x ?? 1;
    const sy = stdMat.bumpMap?.repeat?.y ?? stdMat.map?.repeat?.y ?? 1;
    const ox = stdMat.bumpMap?.offset?.x ?? stdMat.map?.offset?.x ?? 0;
    const oy = stdMat.bumpMap?.offset?.y ?? stdMat.map?.offset?.y ?? 0;
    texEnvs.push(`    - _BumpMap:
        m_Texture: {fileID: 2800000, guid: ${assignedTex.bumpMapGuid}, type: 3}
        m_Scale: {x: ${sx}, y: ${sy}}
        m_Offset: {x: ${ox}, y: ${oy}}`);
  }
  if (assignedTex.emissionMapGuid) {
    const sx = stdMat.emissiveMap?.repeat?.x ?? 1;
    const sy = stdMat.emissiveMap?.repeat?.y ?? 1;
    const ox = stdMat.emissiveMap?.offset?.x ?? 0;
    const oy = stdMat.emissiveMap?.offset?.y ?? 0;
    texEnvs.push(`    - _EmissionMap:
        m_Texture: {fileID: 2800000, guid: ${assignedTex.emissionMapGuid}, type: 3}
        m_Scale: {x: ${sx}, y: ${sy}}
        m_Offset: {x: ${ox}, y: ${oy}}`);
  }

  const fmt = (n: number) => (Number.isFinite(n) ? Number(n.toFixed(4)) : 0);
  const texEnvsBlock = texEnvs.length > 0 ? `\n${texEnvs.join("\n")}` : " []";
  const kwBlock =
    keywords.length > 0
      ? `\n${keywords.map((k) => `  - ${k}`).join("\n")}`
      : " []";

  return `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!21 &2100000
Material:
  serializedVersion: 8
  m_ObjectHideFlags: 0
  m_CorrespondingSourceObject: {fileID: 0}
  m_PrefabInstance: {fileID: 0}
  m_PrefabAsset: {fileID: 0}
  m_Name: ${matName}
  m_Shader: {fileID: 46, guid: 0000000000000000f000000000000000, type: 0}
  m_Parent: {fileID: 0}
  m_ModifiedSerializedProperties: 0
  m_ValidKeywords:${kwBlock}
  m_InvalidKeywords: []
  m_LightmapFlags: ${assignedTex.emissionMapGuid ? 2 : 4}
  m_EnableInstancingVariants: 0
  m_DoubleSidedGI: ${isCutout ? 1 : 0}
  m_CustomRenderQueue: ${renderQueue}
  stringTagMap:
    RenderType: ${isCutout ? "TransparentCutout" : isTransparent ? "Transparent" : "Opaque"}
  disabledShaderPasses: []
  m_LockedProperties: 
  m_SavedProperties:
    serializedVersion: 3
    m_TexEnvs:${texEnvsBlock}
    m_Ints: []
    m_Floats:
    - _BumpScale: ${fmt(stdMat.bumpScale ?? 1)}
    - _Cutoff: ${fmt(cutoff > 0 ? cutoff : 0.5)}
    - _DstBlend: ${isTransparent ? 10 : 0}
    - _Glossiness: ${fmt(smoothness)}
    - _Metallic: ${fmt(metallic)}
    - _Mode: ${mode}
    - _SrcBlend: ${isTransparent ? 5 : 1}
    - _ZWrite: ${isTransparent ? 0 : 1}
    m_Colors:
    - _Color: {r: ${fmt(c.r)}, g: ${fmt(c.g)}, b: ${fmt(c.b)}, a: ${fmt(alpha)}}
    - _EmissionColor: {r: ${fmt(e.r * eInt)}, g: ${fmt(e.g * eInt)}, b: ${fmt(e.b * eInt)}, a: 1}
  m_BuildTextureStacks: []
`;
}

export async function exportSceneTexturesZip(
  payload: ExportScenePayload
): Promise<{ filename: string; count: number; cancelled: boolean }> {
  const resolver = buildHighResExportResolver(payload);
  const entries: Array<{ name: string; data: Uint8Array }> = [];
  const seenNames = new Set<string>();
  const report = (percent: number, stage: string, detail?: string) => {
    payload.onProgress?.({
      format: "ZIP",
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      stage,
      detail,
    });
  };

  const addCanvas = async (name: string, canvas: HTMLCanvasElement | null) => {
    throwIfAborted(payload.signal);
    if (!canvas || seenNames.has(name)) return;
    if (typeof canvas.toBlob !== "function") return;
    seenNames.add(name);
    const data = await canvasToUint8Array(canvas);
    throwIfAborted(payload.signal);
    if (data.length > 0) entries.push({ name, data });
  };

  try {
    report(1, "Preparing texture package", `${resolver.quality.terrain}px terrain`);
    await nextMacrotask();
    throwIfAborted(payload.signal);

    const totalTerrainMeshes = payload.biomeGroups.reduce(
      (acc, bg) => acc + bg.terrainMeshes.length,
      0
    );
    const totalBiomeGroups = Math.max(1, payload.biomeGroups.length);
    const terrainSpan = totalTerrainMeshes > 0 ? 64 : 0;
    const texStart = 2 + terrainSpan;
    const texSpan = 85 - texStart;

    // Pass 1: Bake & PNG-encode terrain chunks with smooth row-level progress
    let terrainIdx = 0;
    for (const bg of payload.biomeGroups) {
      const dir = bg.biomeName.toLowerCase().replace(/[^\w.-]+/g, "_");
      for (const tm of bg.terrainMeshes) {
        throwIfAborted(payload.signal);
        const curIdx = terrainIdx;
        const label = `Chunk ${curIdx + 1} / ${totalTerrainMeshes} (${resolver.quality.terrain}px)`;
        report(
          2 + (curIdx / Math.max(1, totalTerrainMeshes)) * terrainSpan,
          "Baking terrain textures",
          `${label} — 0%`
        );
        const canvas = await resolver.getTerrainCanvas(tm, (frac) => {
          const pct =
            2 +
            ((curIdx + frac * 0.88) / Math.max(1, totalTerrainMeshes)) *
              terrainSpan;
          report(
            pct,
            "Baking terrain textures",
            `${label} — ${Math.round(frac * 100)}%`
          );
        });
        report(
          2 + ((curIdx + 0.92) / Math.max(1, totalTerrainMeshes)) * terrainSpan,
          "Encoding terrain PNG",
          label
        );
        await addCanvas(
          `${dir}/${(tm.name || "zone").toLowerCase().replace(/[^\w.-]+/g, "_")}_albedo.png`,
          canvas
        );
        terrainIdx++;
      }
    }

    // Pass 2: Export water, foliage, and rock textures per biome
    for (let bIdx = 0; bIdx < payload.biomeGroups.length; bIdx++) {
      throwIfAborted(payload.signal);
      const bg = payload.biomeGroups[bIdx];
      const dir = bg.biomeName.toLowerCase().replace(/[^\w.-]+/g, "_");
      const basePct = texStart + (bIdx / totalBiomeGroups) * texSpan;

      report(
        basePct,
        "Encoding biome textures",
        `${bg.biomeName} (${bIdx + 1} / ${totalBiomeGroups})`
      );
      await nextMacrotask();

      const repPoolMesh = bg.poolMesh ?? bg.poolMeshes?.[0] ?? null;
      if (repPoolMesh) {
        const pMat = repPoolMesh.material as THREE.MeshStandardMaterial;
        await addCanvas(
          `${dir}/${bg.poolKind}_pool_albedo.png`,
          await resolver.getCanvasForTextureAsync(pMat?.map, "water")
        );
        if (pMat?.emissiveMap) {
          await addCanvas(
            `${dir}/${bg.poolKind}_pool_emissive.png`,
            await resolver.getCanvasForTextureAsync(pMat.emissiveMap, "water")
          );
        }
        if (pMat?.bumpMap) {
          await addCanvas(
            `${dir}/${bg.poolKind}_pool_bump.png`,
            await resolver.getCanvasForTextureAsync(pMat.bumpMap, "water")
          );
        }
      }

      if (bg.riverMeshes.length > 0) {
        const rMat = bg.riverMeshes[0].material as THREE.MeshStandardMaterial;
        await addCanvas(
          `${dir}/river_water_albedo.png`,
          await resolver.getCanvasForTextureAsync(rMat?.map, "water")
        );
        if (rMat?.bumpMap) {
          await addCanvas(
            `${dir}/river_water_bump.png`,
            await resolver.getCanvasForTextureAsync(rMat.bumpMap, "water")
          );
        }
      }

      for (const wm of bg.drawnWaterMeshes) {
        const wMat = wm.material as THREE.MeshStandardMaterial;
        const wBase = (wm.name || "drawn_surface")
          .toLowerCase()
          .replace(/[^\w.-]+/g, "_");
        await addCanvas(
          `${dir}/${wBase}.png`,
          await resolver.getCanvasForTextureAsync(wMat?.map, "water")
        );
        if (wMat?.bumpMap) {
          await addCanvas(
            `${dir}/${wBase}_bump.png`,
            await resolver.getCanvasForTextureAsync(wMat.bumpMap, "water")
          );
        }
      }

      if (bg.pineTrunk || bg.broadTrunk) {
        const barkSrc = payload.customOverrides.bark ?? payload.textures.bark;
        await addCanvas(
          `${dir}/bark.png`,
          await resolver.getCanvasForTextureAsync(barkSrc, "foliage")
        );
        await addCanvas(
          `${dir}/bark_bump.png`,
          await resolver.getCanvasForTextureAsync(
            payload.textures.barkBump,
            "foliage"
          )
        );
      }
      if (bg.pineFoliage) {
        const pineTex = bg.snowFoliage
          ? payload.customOverrides.pine ?? payload.textures.snowPine
          : payload.customOverrides.pine ?? payload.textures.pine;
        await addCanvas(
          `${dir}/${bg.snowFoliage ? "snow_pine_needles" : "pine_needles"}.png`,
          await resolver.getCanvasForTextureAsync(pineTex, "foliage")
        );
      }
      if (bg.broadCanopy) {
        const broadTex = bg.snowFoliage
          ? payload.customOverrides.broadleaf ?? payload.textures.snowBroadleaf
          : payload.customOverrides.broadleaf ?? payload.textures.broadleaf;
        await addCanvas(
          `${dir}/${bg.snowFoliage ? "snow_broadleaf" : "broadleaf_canopy"}.png`,
          await resolver.getCanvasForTextureAsync(broadTex, "foliage")
        );
      }
      if (bg.cacti) {
        await addCanvas(
          `${dir}/cactus.png`,
          await resolver.getCanvasForTextureAsync(
            payload.textures.cactus,
            "foliage"
          )
        );
        await addCanvas(
          `${dir}/cactus_bump.png`,
          await resolver.getCanvasForTextureAsync(
            payload.textures.cactusBump,
            "foliage"
          )
        );
      }
      for (const sm of bg.stoneMeshes) {
        const sMat = sm.material as THREE.MeshStandardMaterial;
        const sBase = (sm.name || "stone")
          .toLowerCase()
          .replace(/[^\w.-]+/g, "_");
        await addCanvas(
          `${dir}/${sBase}.png`,
          await resolver.getCanvasForTextureAsync(sMat?.map, "rocks")
        );
        if (sMat?.bumpMap) {
          await addCanvas(
            `${dir}/${sBase}_bump.png`,
            await resolver.getCanvasForTextureAsync(sMat.bumpMap, "rocks")
          );
        }
      }
      if (bg.lilypads) {
        await addCanvas(
          `${dir}/lilypad.png`,
          await resolver.getCanvasForTextureAsync(
            payload.textures.lilypad,
            "foliage"
          )
        );
      }
      if (bg.lotusBlossoms) {
        await addCanvas(
          `${dir}/lotus_blossom.png`,
          await resolver.getCanvasForTextureAsync(
            payload.textures.lotus,
            "foliage"
          )
        );
      }
    }

    if (payload.customOverrides.terrain) {
      await addCanvas(
        "shared/custom_ground_tile.png",
        scaleCanvasHighQuality(
          payload.customOverrides.terrain,
          resolver.quality.terrain
        )
      );
    }
    if (payload.customOverrides.path) {
      await addCanvas(
        "shared/custom_path_tile.png",
        scaleCanvasHighQuality(
          payload.customOverrides.path,
          resolver.quality.terrain
        )
      );
    }

    report(86, "Packaging .ZIP archive", `${entries.length} textures`);
    await nextMacrotask();
    const zipBlob = await buildZipBlobAsync(
      entries,
      (frac) => {
        report(
          86 + frac * 10,
          "Packaging .ZIP archive",
          `${Math.round(frac * 100)}% (${entries.length} files)`
        );
      },
      payload.signal
    );

    const filename = `terragen_textures_${payload.seed}.zip`;
    report(97, "Saving file", filename);
    await nextMacrotask();
    const res = await saveBlobFile(zipBlob, filename);
    report(
      100,
      res.cancelled ? "Export cancelled" : "Export complete",
      res.filename
    );
    return {
      filename: res.filename,
      count: entries.length,
      cancelled: res.cancelled,
    };
  } catch (err) {
    if (isExportCancelledError(err)) {
      return {
        filename: `terragen_textures_${payload.seed}.zip`,
        count: 0,
        cancelled: true,
      };
    }
    throw err;
  } finally {
    resolver.dispose();
  }
}

/**
 * Exports Unity .mat YAML material assets together with ONLY their assigned
 * high-resolution PNG textures and matching .meta GUID files so materials
 * import into Unity with every texture already hooked up.
 */
export async function exportSceneMaterialsMat(
  payload: ExportScenePayload
): Promise<{
  filename: string;
  materialCount: number;
  textureCount: number;
  cancelled: boolean;
}> {
  const resolver = buildHighResExportResolver(payload);
  const enc = new TextEncoder();
  const entries: Array<{ name: string; data: Uint8Array }> = [];
  const writtenTexPaths = new Set<string>();
  const writtenMatPaths = new Set<string>();
  let textureCount = 0;
  let materialCount = 0;
  const report = (percent: number, stage: string, detail?: string) => {
    payload.onProgress?.({
      format: "MAT",
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      stage,
      detail,
    });
  };

  const sanitize = (s: string) =>
    s
      .replace(/[^\w.-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80) || "item";

  const ensureTextureEntry = async (
    relTexName: string,
    canvas: HTMLCanvasElement | null,
    maxSize: number,
    isSRGB: boolean,
    isNormalFromHeight: boolean,
    alphaIsTransparency: boolean
  ): Promise<string | undefined> => {
    throwIfAborted(payload.signal);
    if (!canvas || typeof canvas.toBlob !== "function") return undefined;
    const pngPath = `Textures/${relTexName}.png`;
    const guid = deterministicUnityGuid(`${payload.seed}:${pngPath}`);
    if (!writtenTexPaths.has(pngPath)) {
      const pngBytes = await canvasToUint8Array(canvas);
      throwIfAborted(payload.signal);
      if (pngBytes.length === 0) return undefined;
      writtenTexPaths.add(pngPath);
      textureCount++;
      entries.push({ name: pngPath, data: pngBytes });
      entries.push({
        name: `${pngPath}.meta`,
        data: enc.encode(
          buildUnityTextureMeta(
            guid,
            maxSize,
            isSRGB,
            isNormalFromHeight,
            alphaIsTransparency
          )
        ),
      });
    }
    return guid;
  };

  const emitMaterial = async (
    matBaseName: string,
    stdMat: THREE.MeshStandardMaterial | null | undefined,
    category: keyof ExportTextureQualitySettings,
    terrainMesh?: THREE.Mesh,
    alphaCutout?: boolean,
    onTerrainProgress?: (fraction: number) => void
  ) => {
    throwIfAborted(payload.signal);
    if (!stdMat) return;
    const cleanName = sanitize(matBaseName);
    const matPath = `Materials/${cleanName}.mat`;
    if (writtenMatPaths.has(matPath)) return;

    const assigned: {
      mainTexGuid?: string;
      bumpMapGuid?: string;
      emissionMapGuid?: string;
    } = {};

    if (terrainMesh) {
      if (stdMat.map) {
        const hiTerrain = await resolver.getTerrainCanvas(
          terrainMesh,
          onTerrainProgress
        );
        assigned.mainTexGuid = await ensureTextureEntry(
          `${cleanName}_albedo`,
          hiTerrain,
          resolver.quality.terrain,
          true,
          false,
          false
        );
      }
    } else {
      if (stdMat.map) {
        const c = await resolver.getCanvasForTextureAsync(stdMat.map, category);
        assigned.mainTexGuid = await ensureTextureEntry(
          `${cleanName}_albedo`,
          c,
          resolver.getMaxSizeForTexture(stdMat.map, category),
          true,
          false,
          Boolean(alphaCutout || stdMat.alphaTest > 0)
        );
      }
      if (stdMat.bumpMap) {
        const c = await resolver.getCanvasForTextureAsync(
          stdMat.bumpMap,
          category
        );
        assigned.bumpMapGuid = await ensureTextureEntry(
          `${cleanName}_normal`,
          c,
          resolver.getMaxSizeForTexture(stdMat.bumpMap, category),
          false,
          true,
          false
        );
      }
      if (stdMat.emissiveMap) {
        const c = await resolver.getCanvasForTextureAsync(
          stdMat.emissiveMap,
          category
        );
        assigned.emissionMapGuid = await ensureTextureEntry(
          `${cleanName}_emissive`,
          c,
          resolver.getMaxSizeForTexture(stdMat.emissiveMap, category),
          true,
          false,
          false
        );
      }
    }

    writtenMatPaths.add(matPath);
    materialCount++;
    const matGuid = deterministicUnityGuid(`${payload.seed}:${matPath}`);
    entries.push({
      name: matPath,
      data: enc.encode(buildUnityMatYaml(cleanName, stdMat, assigned)),
    });
    entries.push({
      name: `${matPath}.meta`,
      data: enc.encode(buildUnityMatMeta(matGuid)),
    });
  };

  try {
    report(
      1,
      "Preparing Unity .MAT package",
      `${resolver.quality.terrain}px terrain`
    );
    await nextMacrotask();
    throwIfAborted(payload.signal);

    const totalTerrainMeshes = payload.biomeGroups.reduce(
      (acc, bg) => acc + bg.terrainMeshes.length,
      0
    );
    const totalBiomeGroups = Math.max(1, payload.biomeGroups.length);
    const terrainSpan = totalTerrainMeshes > 0 ? 64 : 0;
    const matStart = 2 + terrainSpan;
    const matSpan = 85 - matStart;

    // Pass 1: Terrain materials & high-res terrain textures
    let terrainIdx = 0;
    for (const bg of payload.biomeGroups) {
      const bKey = sanitize(bg.biomeName);
      for (const tm of bg.terrainMeshes) {
        throwIfAborted(payload.signal);
        const curIdx = terrainIdx;
        const label = `Chunk ${curIdx + 1} / ${totalTerrainMeshes} (${resolver.quality.terrain}px)`;
        report(
          2 + (curIdx / Math.max(1, totalTerrainMeshes)) * terrainSpan,
          "Baking terrain materials",
          `${label} — 0%`
        );
        await emitMaterial(
          `${tm.name || `${bKey}_Terrain`}`,
          tm.material as THREE.MeshStandardMaterial,
          "terrain",
          tm,
          false,
          (frac) => {
            const pct =
              2 +
              ((curIdx + frac * 0.9) / Math.max(1, totalTerrainMeshes)) *
                terrainSpan;
            report(
              pct,
              "Baking terrain materials",
              `${label} — ${Math.round(frac * 100)}%`
            );
          }
        );
        terrainIdx++;
      }
    }

    // Pass 2: Water, foliage, and rock Unity materials + assigned textures
    for (let bIdx = 0; bIdx < payload.biomeGroups.length; bIdx++) {
      throwIfAborted(payload.signal);
      const bg = payload.biomeGroups[bIdx];
      const bKey = sanitize(bg.biomeName);
      const basePct = matStart + (bIdx / totalBiomeGroups) * matSpan;

      report(
        basePct,
        "Building Unity .MAT materials",
        `${bg.biomeName} (${bIdx + 1} / ${totalBiomeGroups})`
      );
      await nextMacrotask();

      const repPoolMesh = bg.poolMesh ?? bg.poolMeshes?.[0] ?? null;
      if (repPoolMesh) {
        await emitMaterial(
          `${bKey}_${bg.poolKind}_Pool`,
          repPoolMesh.material as THREE.MeshStandardMaterial,
          "water"
        );
      }

      if (bg.riverMeshes.length > 0) {
        await emitMaterial(
          `${bKey}_River`,
          bg.riverMeshes[0].material as THREE.MeshStandardMaterial,
          "water"
        );
      }

      for (const wm of bg.drawnWaterMeshes) {
        await emitMaterial(
          `${bKey}_${wm.name || "DrawnWater"}`,
          wm.material as THREE.MeshStandardMaterial,
          "water"
        );
      }

      if (bg.pineTrunk && bg.pineTrunk.count > 0) {
        await emitMaterial(
          `${bKey}_Bark`,
          bg.pineTrunk.material as THREE.MeshStandardMaterial,
          "foliage"
        );
      } else if (bg.broadTrunk && bg.broadTrunk.count > 0) {
        await emitMaterial(
          `${bKey}_Bark`,
          bg.broadTrunk.material as THREE.MeshStandardMaterial,
          "foliage"
        );
      }

      if (bg.pineFoliage && bg.pineFoliage.count > 0) {
        await emitMaterial(
          `${bKey}_${bg.snowFoliage ? "SnowPine" : "PineFoliage"}`,
          bg.pineFoliage.material as THREE.MeshStandardMaterial,
          "foliage",
          undefined,
          true
        );
      }

      if (bg.broadCanopy && bg.broadCanopy.count > 0) {
        await emitMaterial(
          `${bKey}_${bg.snowFoliage ? "SnowBroadleaf" : "BroadleafCanopy"}`,
          bg.broadCanopy.material as THREE.MeshStandardMaterial,
          "foliage",
          undefined,
          true
        );
      }

      if (bg.cacti && bg.cacti.count > 0) {
        await emitMaterial(
          `${bKey}_Cactus`,
          bg.cacti.material as THREE.MeshStandardMaterial,
          "foliage"
        );
      }

      for (const sm of bg.stoneMeshes) {
        if (sm.count > 0) {
          await emitMaterial(
            `${bKey}_${sm.name || "Stone"}`,
            sm.material as THREE.MeshStandardMaterial,
            "rocks"
          );
        }
      }

      if (bg.lilypads && bg.lilypads.count > 0) {
        await emitMaterial(
          `${bKey}_Lilypad`,
          bg.lilypads.material as THREE.MeshStandardMaterial,
          "foliage",
          undefined,
          true
        );
      }

      if (bg.lotusBlossoms && bg.lotusBlossoms.count > 0) {
        await emitMaterial(
          `${bKey}_Lotus`,
          bg.lotusBlossoms.material as THREE.MeshStandardMaterial,
          "foliage"
        );
      }
    }

    report(
      86,
      "Packaging Unity .MAT archive",
      `${materialCount} materials, ${textureCount} textures`
    );
    await nextMacrotask();
    const zipBlob = await buildZipBlobAsync(
      entries,
      (frac) => {
        report(
          86 + frac * 10,
          "Packaging Unity .MAT archive",
          `${Math.round(frac * 100)}% (${entries.length} files)`
        );
      },
      payload.signal
    );

    const filename = `terragen_materials_${payload.seed}.zip`;
    report(97, "Saving file", filename);
    await nextMacrotask();
    const res = await saveBlobFile(zipBlob, filename);
    report(
      100,
      res.cancelled ? "Export cancelled" : "Export complete",
      res.filename
    );
    return {
      filename: res.filename,
      materialCount,
      textureCount,
      cancelled: res.cancelled,
    };
  } catch (err) {
    if (isExportCancelledError(err)) {
      return {
        filename: `terragen_materials_${payload.seed}.zip`,
        materialCount: 0,
        textureCount: 0,
        cancelled: true,
      };
    }
    throw err;
  } finally {
    resolver.dispose();
  }
}
