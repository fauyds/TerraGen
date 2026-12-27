import { createInitialWorldState } from "../data/biomes";
import {
  DockPosition,
  DockTabId,
  SavedCameraState,
  SavedMaterialOverride,
  SavedProject,
  SavedUIState,
  TextureTargetId,
  WorldState,
  ZoneConfig,
  ZoneKey,
} from "../types/world";
import { saveBlobFile } from "../utils/fileIO";

const STORAGE_KEY = "sylvan_grove_projects_v1";
const AUTOSAVE_KEY = "sylvan_grove_autosave_v1";

export function createDefaultUIState(): SavedUIState {
  return {
    themeMode: "dark",
    dockCollapsed: false,
    dockTab: "zones",
    dockPosition: "bottom",
    iconsOnly: false,
    terrainScope: "global",
    multiChunkSelect: false,
    matTarget: "terrain",
    matStyle: "woodland",
    matKeywords: "",
  };
}

export function normalizeUIState(raw?: Partial<SavedUIState>): SavedUIState {
  const base = createDefaultUIState();
  if (!raw || typeof raw !== "object") return base;
  const validTabs: DockTabId[] = [
    "zones",
    "draw",
    "terrain",
    "trees",
    "atmosphere",
    "materials",
    "settings",
  ];
  const validPos: DockPosition[] = ["bottom", "left", "right"];
  return {
    themeMode: raw.themeMode === "light" ? "light" : "dark",
    dockCollapsed: Boolean(raw.dockCollapsed),
    dockTab: validTabs.includes(raw.dockTab as DockTabId)
      ? (raw.dockTab as DockTabId)
      : base.dockTab,
    dockPosition: validPos.includes(raw.dockPosition as DockPosition)
      ? (raw.dockPosition as DockPosition)
      : base.dockPosition,
    iconsOnly: Boolean(raw.iconsOnly),
    terrainScope: raw.terrainScope === "chunk" ? "chunk" : "global",
    multiChunkSelect: Boolean(raw.multiChunkSelect),
    matTarget: raw.matTarget ?? base.matTarget,
    matStyle: raw.matStyle ?? base.matStyle,
    matKeywords: typeof raw.matKeywords === "string" ? raw.matKeywords : "",
  };
}

function sanitizeZones(
  rawZones: Record<string, ZoneConfig> | undefined,
  fallbackZones: Record<string, ZoneConfig>
): Record<string, ZoneConfig> {
  if (!rawZones || typeof rawZones !== "object") return fallbackZones;
  const entries = Object.entries(rawZones).filter(
    ([, cfg]) => cfg && typeof cfg.gx === "number" && typeof cfg.gz === "number"
  );
  if (entries.length === 0) return fallbackZones;
  const out: Record<string, ZoneConfig> = {};
  for (const [k, cfg] of entries) {
    const clean: ZoneConfig = {
      gx: cfg.gx,
      gz: cfg.gz,
      biome: cfg.biome,
    };
    if (typeof cfg.terrainRelief === "number")
      clean.terrainRelief = cfg.terrainRelief;
    if (typeof cfg.groundDetail === "number")
      clean.groundDetail = cfg.groundDetail;
    if (typeof cfg.pathCount === "number") clean.pathCount = cfg.pathCount;
    if (typeof cfg.mudCoverage === "number")
      clean.mudCoverage = cfg.mudCoverage;
    if (typeof cfg.puddleDepth === "number")
      clean.puddleDepth = cfg.puddleDepth;
    if (typeof cfg.puddleDepthMin === "number")
      clean.puddleDepthMin = cfg.puddleDepthMin;
    if (typeof cfg.puddleDepthMax === "number")
      clean.puddleDepthMax = cfg.puddleDepthMax;
    if (
      typeof cfg.puddleWidthScale === "number" &&
      Number.isFinite(cfg.puddleWidthScale)
    ) {
      clean.puddleWidthScale = Math.max(
        0.45,
        Math.min(6.0, cfg.puddleWidthScale)
      );
    }
    out[k] = clean;
  }
  return out;
}

export function normalizeWorldState(raw: Partial<WorldState>): WorldState {
  const base = createInitialWorldState();
  const zones = sanitizeZones(raw.zones, base.zones);
  const firstZoneKey = (Object.keys(zones)[0] as ZoneKey | undefined) ?? "0,0";
  const selectedZone: ZoneKey =
    raw.selectedZone && zones[raw.selectedZone] ? raw.selectedZone : firstZoneKey;
  const rawSelectedList = Array.isArray(raw.selectedZones)
    ? raw.selectedZones.filter((k): k is ZoneKey => Boolean(zones[k]))
    : [];
  const selectedZones: ZoneKey[] =
    rawSelectedList.length > 0 ? rawSelectedList : [selectedZone];

  const legacyPuddleDepth =
    typeof raw.puddleDepth === "number" && Number.isFinite(raw.puddleDepth)
      ? Math.max(0.05, Math.min(12.0, raw.puddleDepth))
      : base.puddleDepth;
  const rawPuddleMin =
    typeof raw.puddleDepthMin === "number" && Number.isFinite(raw.puddleDepthMin)
      ? Math.max(0.05, Math.min(12.0, raw.puddleDepthMin))
      : typeof raw.puddleDepth === "number"
      ? Math.max(0.05, Number((legacyPuddleDepth * 0.7).toFixed(2)))
      : base.puddleDepthMin;
  const rawPuddleMax =
    typeof raw.puddleDepthMax === "number" && Number.isFinite(raw.puddleDepthMax)
      ? Math.max(0.05, Math.min(12.0, raw.puddleDepthMax))
      : typeof raw.puddleDepth === "number"
      ? Math.min(12.0, Number((legacyPuddleDepth * 1.3).toFixed(2)))
      : base.puddleDepthMax;
  const puddleDepthMin = Math.min(rawPuddleMin, rawPuddleMax);
  const puddleDepthMax = Math.max(rawPuddleMin, rawPuddleMax);

  const legacyWaterDepth =
    typeof raw.waterBrushDepth === "number" && Number.isFinite(raw.waterBrushDepth)
      ? Math.max(0.2, Math.min(4.0, raw.waterBrushDepth))
      : base.waterBrushDepth;
  const rawWaterMin =
    typeof raw.waterBrushDepthMin === "number" &&
    Number.isFinite(raw.waterBrushDepthMin)
      ? Math.max(0.2, Math.min(4.0, raw.waterBrushDepthMin))
      : typeof raw.waterBrushDepth === "number"
      ? Math.max(0.2, Number((legacyWaterDepth * 0.7).toFixed(2)))
      : base.waterBrushDepthMin;
  const rawWaterMax =
    typeof raw.waterBrushDepthMax === "number" &&
    Number.isFinite(raw.waterBrushDepthMax)
      ? Math.max(0.2, Math.min(4.0, raw.waterBrushDepthMax))
      : typeof raw.waterBrushDepth === "number"
      ? Math.min(4.0, Number((legacyWaterDepth * 1.3).toFixed(2)))
      : base.waterBrushDepthMax;
  const waterBrushDepthMin = Math.min(rawWaterMin, rawWaterMax);
  const waterBrushDepthMax = Math.max(rawWaterMin, rawWaterMax);

  const keepElementsInPlace = Boolean(raw.keepElementsInPlace);
  const lockedLayoutSeed =
    keepElementsInPlace &&
    typeof raw.lockedLayoutSeed === "number" &&
    Number.isFinite(raw.lockedLayoutSeed)
      ? raw.lockedLayoutSeed
      : keepElementsInPlace
      ? typeof raw.seed === "number" && Number.isFinite(raw.seed)
        ? raw.seed
        : base.seed
      : null;

  const autoPuddleWidths: Record<string, number> = {};
  if (raw.autoPuddleWidths && typeof raw.autoPuddleWidths === "object") {
    for (const [k, v] of Object.entries(raw.autoPuddleWidths)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        autoPuddleWidths[k] = Number(
          Math.max(2.2, Math.min(32.0, v)).toFixed(2)
        );
      }
    }
  }

  const merged: WorldState = {
    ...base,
    ...raw,
    keepElementsInPlace,
    lockedLayoutSeed,
    puddleDepth: Number(((puddleDepthMin + puddleDepthMax) * 0.5).toFixed(2)),
    puddleDepthMin,
    puddleDepthMax,
    waterBrushDepth: Number(
      ((waterBrushDepthMin + waterBrushDepthMax) * 0.5).toFixed(2)
    ),
    waterBrushDepthMin,
    waterBrushDepthMax,
    zones,
    selectedZone,
    selectedZones,
    chunkPickActive: Boolean(raw.chunkPickActive),
    lilypadDensity:
      typeof raw.lilypadDensity === "number" &&
      Number.isFinite(raw.lilypadDensity)
        ? Math.max(0, Math.min(2, raw.lilypadDensity))
        : base.lilypadDensity,
    autoPuddleWidths,
    separateSurfaceZones: Boolean(raw.separateSurfaceZones),
    terrainSubdiv:
      typeof raw.terrainSubdiv === "number" &&
      Number.isFinite(raw.terrainSubdiv)
        ? Math.max(0.5, Math.min(2.0, raw.terrainSubdiv))
        : base.terrainSubdiv,
    customPuddles: Array.isArray(raw.customPuddles) ? raw.customPuddles : [],
    pendingCustomPuddles: [],
    pendingBiomeStrokes: Array.isArray(raw.pendingBiomeStrokes)
      ? raw.pendingBiomeStrokes
      : [],
    drawnBiomeRegions: Array.isArray(raw.drawnBiomeRegions)
      ? raw.drawnBiomeRegions
      : [],
    manualPaths: Array.isArray(raw.manualPaths) ? raw.manualPaths : [],
    pendingManualPaths: [],
    removedAutoPaths: Array.isArray(raw.removedAutoPaths)
      ? Array.from(
          new Set(
            raw.removedAutoPaths
              .map((n) => Math.round(Number(n)))
              .filter((n) => Number.isFinite(n) && n >= 0 && n < 5)
          )
        )
      : [],
    manualRivers: Array.isArray(raw.manualRivers) ? raw.manualRivers : [],
    pendingManualRivers: [],
    removedAutoRivers: Array.isArray(raw.removedAutoRivers)
      ? Array.from(
          new Set(
            raw.removedAutoRivers
              .map((n) => Math.round(Number(n)))
              .filter((n) => Number.isFinite(n) && n >= 0 && n < 3)
          )
        )
      : [],
    drawnWaters: Array.isArray(raw.drawnWaters)
      ? raw.drawnWaters.map((dw) => ({
          ...dw,
          kind: dw.kind ?? "water",
        }))
      : [],
    pendingDrawnWaters: [],
    manualTrees: Array.isArray(raw.manualTrees) ? raw.manualTrees : [],
    manualStones: Array.isArray(raw.manualStones) ? raw.manualStones : [],
    removedObjects: Array.isArray(raw.removedObjects)
      ? raw.removedObjects
      : [],
    removerTarget: raw.removerTarget ?? base.removerTarget,
    removerBrushRadius:
      typeof raw.removerBrushRadius === "number" &&
      Number.isFinite(raw.removerBrushRadius)
        ? Math.max(1.0, Math.min(20.0, raw.removerBrushRadius))
        : base.removerBrushRadius,
    pendingRemoverStrokes: [],
    landformFeatures: Array.isArray(raw.landformFeatures)
      ? raw.landformFeatures
          .filter(
            (lf) =>
              lf &&
              Array.isArray(lf.circles) &&
              lf.circles.length > 0 &&
              (lf.kind === "mountain" ||
                lf.kind === "mud_volcano" ||
                lf.kind === "volcano")
          )
          .map((lf, idx) => {
            const baseFeature = {
              id: typeof lf.id === "string" ? lf.id : `landform_${idx}`,
              kind: lf.kind,
              height: Number.isFinite(lf.height) ? lf.height : 12.0,
              craterDepth: Number.isFinite(lf.craterDepth)
                ? lf.craterDepth
                : 0.55,
              roughness: Number.isFinite(lf.roughness) ? lf.roughness : 0.55,
              fillLevel: Number.isFinite(lf.fillLevel) ? lf.fillLevel : 0.65,
              circles: lf.circles,
            };
            if (
              lf.summit &&
              Number.isFinite(lf.summit.x) &&
              Number.isFinite(lf.summit.z) &&
              Number.isFinite(lf.summit.maxSpan)
            ) {
              return {
                ...baseFeature,
                summit: {
                  x: lf.summit.x,
                  z: lf.summit.z,
                  maxSpan: lf.summit.maxSpan,
                },
              };
            }
            return baseFeature;
          })
      : [],
    mountainPathsEnabled:
      typeof raw.mountainPathsEnabled === "boolean"
        ? raw.mountainPathsEnabled
        : base.mountainPathsEnabled,
    mountainPathLevels:
      typeof raw.mountainPathLevels === "number" &&
      Number.isFinite(raw.mountainPathLevels)
        ? Math.max(2, Math.min(5, Math.round(raw.mountainPathLevels)))
        : base.mountainPathLevels,
    sculptStrokes: Array.isArray(raw.sculptStrokes) ? raw.sculptStrokes : [],
  };
  return merged;
}

function normalizeCamera(raw?: Partial<SavedCameraState>): SavedCameraState {
  if (
    raw &&
    Array.isArray(raw.pos) &&
    raw.pos.length === 3 &&
    Array.isArray(raw.target) &&
    raw.target.length === 3
  ) {
    return {
      pos: [Number(raw.pos[0]), Number(raw.pos[1]), Number(raw.pos[2])],
      target: [
        Number(raw.target[0]),
        Number(raw.target[1]),
        Number(raw.target[2]),
      ],
      preset: raw.preset ?? "overview",
    };
  }
  return {
    pos: [28, 20, 30],
    target: [0, 2, 0],
    preset: "overview",
  };
}

function stripUploadedImagesFromMaterials(
  mats?: Partial<Record<TextureTargetId, SavedMaterialOverride>>
): Partial<Record<TextureTargetId, SavedMaterialOverride>> | undefined {
  if (!mats) return undefined;
  const out: Partial<Record<TextureTargetId, SavedMaterialOverride>> = {};
  (Object.keys(mats) as TextureTargetId[]).forEach((k) => {
    const entry = mats[k];
    if (entry && entry.type === "procedural") {
      out[k] = entry;
    }
  });
  return Object.keys(out).length > 0 ? out : undefined;
}

function buildProjectRecord(
  id: string,
  name: string,
  state: WorldState,
  camera: SavedCameraState,
  ui?: SavedUIState,
  customMaterials?: Partial<Record<TextureTargetId, SavedMaterialOverride>>
): SavedProject {
  return {
    id,
    name,
    savedAt: Date.now(),
    version: 3,
    state: JSON.parse(JSON.stringify(state)) as WorldState,
    camera: JSON.parse(JSON.stringify(camera)) as SavedCameraState,
    ui: ui ? (JSON.parse(JSON.stringify(ui)) as SavedUIState) : undefined,
    customMaterials:
      customMaterials && Object.keys(customMaterials).length > 0
        ? (JSON.parse(JSON.stringify(customMaterials)) as Partial<
            Record<TextureTargetId, SavedMaterialOverride>
          >)
        : undefined,
  };
}

export function listSavedProjects(): SavedProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && typeof p.id === "string" && p.state)
      .map((p) => ({
        ...p,
        state: normalizeWorldState(p.state),
        camera: normalizeCamera(p.camera),
        ui: p.ui ? normalizeUIState(p.ui) : undefined,
      }))
      .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  } catch {
    return [];
  }
}

export function saveProjectToStorage(
  name: string,
  state: WorldState,
  camera: SavedCameraState,
  ui?: SavedUIState,
  customMaterials?: Partial<Record<TextureTargetId, SavedMaterialOverride>>
): SavedProject[] {
  const cleanName = name.trim() || `TerraGen Seed #${state.seed}`;
  const project = buildProjectRecord(
    `proj_${Date.now()}_${Math.floor(Math.random() * 999)}`,
    cleanName,
    state,
    camera,
    ui,
    customMaterials
  );
  const existing = listSavedProjects();
  const next = [project, ...existing].slice(0, 24);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Quota fallback: strip uploaded base64 image payloads if storage is tight
    const compactProject: SavedProject = {
      ...project,
      customMaterials: stripUploadedImagesFromMaterials(
        project.customMaterials
      ),
    };
    const compactNext = [compactProject, ...existing].slice(0, 24);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(compactNext));
      return compactNext;
    } catch {
      return existing;
    }
  }
  return next;
}

export function deleteProjectFromStorage(id: string): SavedProject[] {
  const next = listSavedProjects().filter((p) => p.id !== id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage write issues on delete
  }
  return next;
}

export function saveAutosaveDraft(
  state: WorldState,
  camera: SavedCameraState,
  ui: SavedUIState,
  customMaterials?: Partial<Record<TextureTargetId, SavedMaterialOverride>>
): void {
  const draft = buildProjectRecord(
    "autosave_current",
    "Workspace Autosave",
    state,
    camera,
    ui,
    customMaterials
  );
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(draft));
  } catch {
    try {
      const compactDraft: SavedProject = {
        ...draft,
        customMaterials: stripUploadedImagesFromMaterials(
          draft.customMaterials
        ),
      };
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(compactDraft));
    } catch {
      // Ignore quota errors cleanly
    }
  }
}

export function loadAutosaveDraft(): SavedProject | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.state) return null;
    return {
      id: "autosave_current",
      name: "Workspace Autosave",
      savedAt: Number(parsed.savedAt ?? Date.now()),
      version: Number(parsed.version ?? 3),
      state: normalizeWorldState(parsed.state),
      camera: normalizeCamera(parsed.camera),
      ui: parsed.ui ? normalizeUIState(parsed.ui) : undefined,
      customMaterials: parsed.customMaterials,
    };
  } catch {
    return null;
  }
}

export async function exportProjectJson(
  name: string,
  state: WorldState,
  camera: SavedCameraState,
  ui?: SavedUIState,
  customMaterials?: Partial<Record<TextureTargetId, SavedMaterialOverride>>
): Promise<{ filename: string; cancelled: boolean }> {
  const cleanName = name.trim() || `terragen_${state.seed}`;
  const payload = buildProjectRecord(
    `export_${Date.now()}`,
    cleanName,
    state,
    camera,
    ui,
    customMaterials
  );
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  const filename = `${slug || "terragen"}_${state.seed}.json`;
  const res = await saveBlobFile(blob, filename);
  return { filename: res.filename, cancelled: res.cancelled };
}

export async function parseImportedProjectFile(
  file: File
): Promise<SavedProject> {
  const text = await file.text();
  const parsed = JSON.parse(text);
  // Support either full SavedProject envelope or raw WorldState object
  const rawState: Partial<WorldState> =
    parsed && parsed.state ? parsed.state : parsed;
  if (!rawState || typeof rawState !== "object" || !rawState.zones) {
    throw new Error("Invalid TerraGen 3D project JSON file");
  }
  const state = normalizeWorldState(rawState);
  const camera = normalizeCamera(parsed?.camera);
  const ui = parsed?.ui ? normalizeUIState(parsed.ui) : undefined;
  return {
    id: `imp_${Date.now()}`,
    name:
      typeof parsed?.name === "string" && parsed.name.trim()
        ? parsed.name.trim()
        : file.name.replace(/\.json$/i, ""),
    savedAt: Date.now(),
    version: Number(parsed?.version ?? 3),
    state,
    camera,
    ui,
    customMaterials:
      parsed?.customMaterials && typeof parsed.customMaterials === "object"
        ? parsed.customMaterials
        : undefined,
  };
}
