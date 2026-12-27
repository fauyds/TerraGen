import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  CloudFog,
  Compass,
  Focus,
  Globe,
  Moon,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Sun,
  Trees,
} from "lucide-react";
import { ControlDock, DockTab } from "./components/ControlDock";
import {
  ExpressiveThemeProvider,
  SegmentedSelector,
  ThemeMode,
  useExpressiveTheme,
} from "./components/ExpressiveTheme";
import {
  BIOME_LIST,
  BIOME_PRESETS,
  buildGridPresetZones,
  createInitialWorldState,
  getDefaultBiomeForCoord,
  makeZoneKey,
  ZONE_SIZE,
} from "./data/biomes";
import { ForestSceneEngine } from "./engine/ForestSceneEngine";
import { generateMountainsForZones } from "./engine/terrainMath";
import { DEFAULT_EXPORT_TEXTURE_QUALITY } from "./engine/exporters";
import {
  deleteProjectFromStorage,
  exportProjectJson,
  listSavedProjects,
  loadAutosaveDraft,
  normalizeUIState,
  parseImportedProjectFile,
  saveAutosaveDraft,
  saveProjectToStorage,
} from "./engine/projects";
import {
  BiomeId,
  BrushCircle,
  BrushPoint,
  CameraPresetId,
  DockPosition,
  ExportTextureQualitySettings,
  GridPresetId,
  ManualStoneItem,
  ManualTreeItem,
  ObjectBrushAction,
  ObjectBrushTarget,
  SavedProject,
  SavedUIState,
  SculptOp,
  StylePresetId,
  TextureTargetId,
  WorldState,
  WorldStats,
  ZoneConfig,
  ZoneGridCoord,
  ZoneKey,
} from "./types/world";

interface EngineUpdateOpts {
  rebuildWorld?: boolean;
  rebuildTreeGeos?: boolean;
  updateLighting?: boolean;
  updateGraphics?: boolean;
  updateSelectionOutline?: boolean;
  updatePendingBiomePreview?: boolean;
}

// UI, selection, and 3D brush cursor parameters that update immediately without
// triggering a terrain/scene rebuild or requiring the Apply button.
const IMMEDIATE_TOOL_KEYS = new Set<keyof WorldState>([
  "selectedZone",
  "selectedZones",
  "chunkPickActive",
  "brushMode",
  "drawnBiomeTarget",
  "biomeBrushRadius",
  "pendingBiomeStrokes",
  "manualPathWidth",
  "surfaceBrushKind",
  "waterBrushRadius",
  "waterBrushDepth",
  "waterBrushColor",
  "objectBrushAction",
  "objectBrushTarget",
  "objectBrushRadius",
  "stoneBrushType",
  "treeBrushSpecies",
  "landformKind",
  "landformBrushRadius",
  "landformHeight",
  "landformCraterDepth",
  "landformRoughness",
  "landformFillLevel",
  "sculptOp",
  "sculptRadius",
  "sculptStrength",
]);

function SylvanWorldApp({
  initialDraft,
  onSetThemeMode,
}: {
  initialDraft: SavedProject | null;
  onSetThemeMode: (mode: ThemeMode) => void;
}) {
  const { mode, colors, toggleMode } = useExpressiveTheme();
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ForestSceneEngine | null>(null);
  const rebuildTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);

  const [worldState, setWorldState] = useState<WorldState>(
    () => initialDraft?.state ?? createInitialWorldState()
  );
  const [savedProjects, setSavedProjects] = useState<SavedProject[]>(() =>
    listSavedProjects()
  );
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>(
    () => initialDraft?.camera?.preset ?? "overview"
  );
  const cameraPresetRef = useRef<CameraPresetId>(cameraPreset);
  cameraPresetRef.current = cameraPreset;
  const [dockCollapsed, setDockCollapsed] = useState(
    () => initialDraft?.ui?.dockCollapsed ?? false
  );
  const [dockTab, setDockTab] = useState<DockTab>(
    () => initialDraft?.ui?.dockTab ?? "zones"
  );
  const dockTabRef = useRef<DockTab>(dockTab);
  dockTabRef.current = dockTab;
  const [dockPosition, setDockPosition] = useState<DockPosition>(
    () => initialDraft?.ui?.dockPosition ?? "bottom"
  );
  const [iconsOnly, setIconsOnly] = useState<boolean>(
    () => initialDraft?.ui?.iconsOnly ?? false
  );
  const [terrainScope, setTerrainScope] = useState<"global" | "chunk">(
    () => initialDraft?.ui?.terrainScope ?? "global"
  );
  const [multiChunkSelect, setMultiChunkSelect] = useState(
    () => initialDraft?.ui?.multiChunkSelect ?? false
  );
  const multiChunkSelectRef = useRef(multiChunkSelect);
  multiChunkSelectRef.current = multiChunkSelect;
  const [matTarget, setMatTarget] = useState<TextureTargetId>(
    () => initialDraft?.ui?.matTarget ?? "terrain"
  );
  const [matStyle, setMatStyle] = useState<StylePresetId>(
    () => initialDraft?.ui?.matStyle ?? "woodland"
  );
  const [matKeywords, setMatKeywords] = useState(
    () => initialDraft?.ui?.matKeywords ?? ""
  );
  const [exportQuality, setExportQuality] =
    useState<ExportTextureQualitySettings>(DEFAULT_EXPORT_TEXTURE_QUALITY);
  const [contextLost, setContextLost] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [stats, setStats] = useState<WorldStats>({
    zoneCount: 1,
    treeCount: 0,
    pineCount: 0,
    broadleafCount: 0,
    cactusCount: 0,
    lilypadCount: 0,
    rockCount: 0,
    puddleCount: 0,
    worldWidth: ZONE_SIZE,
    worldDepth: ZONE_SIZE,
  });

  const showToast = useCallback((msg: string, duration = 2600) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, duration);
  }, []);

  // Stable refs for engine callbacks so engine mounts exactly once
  const worldStateRef = useRef(worldState);
  worldStateRef.current = worldState;
  const committedStateRef = useRef<WorldState>(worldState);
  const pendingOptsRef = useRef<EngineUpdateOpts>({});
  const pendingKeysRef = useRef<Set<string>>(new Set());
  const pendingGridCameraResetRef = useRef<boolean>(false);
  const [pendingChangeCount, setPendingChangeCount] = useState(0);
  const hasPendingChanges = pendingChangeCount > 0;

  const uiStateRef = useRef<SavedUIState>({
    themeMode: mode,
    dockCollapsed,
    dockTab,
    dockPosition,
    iconsOnly,
    terrainScope,
    multiChunkSelect,
    matTarget,
    matStyle,
    matKeywords,
  });
  uiStateRef.current = {
    themeMode: mode,
    dockCollapsed,
    dockTab,
    dockPosition,
    iconsOnly,
    terrainScope,
    multiChunkSelect,
    matTarget,
    matStyle,
    matKeywords,
  };

  const flushAutosave = useCallback(() => {
    if (!engineRef.current) return;
    const cam = engineRef.current.getCameraState(cameraPresetRef.current);
    const customMaterials = engineRef.current.exportCustomMaterials();
    saveAutosaveDraft(
      committedStateRef.current,
      cam,
      uiStateRef.current,
      customMaterials
    );
  }, []);

  const scheduleAutosave = useCallback(
    (delay = 250) => {
      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
      }
      autosaveTimerRef.current = window.setTimeout(() => {
        autosaveTimerRef.current = null;
        flushAutosave();
      }, delay);
    },
    [flushAutosave]
  );

  const stagePendingChange = useCallback(
    (
      keys: string[],
      opts: EngineUpdateOpts = {},
      resetCameraAfterApply = false
    ) => {
      const acc = pendingOptsRef.current;
      if (opts.rebuildWorld) acc.rebuildWorld = true;
      if (opts.rebuildTreeGeos) acc.rebuildTreeGeos = true;
      if (opts.updateLighting) acc.updateLighting = true;
      if (opts.updateGraphics) acc.updateGraphics = true;
      if (opts.updateSelectionOutline) acc.updateSelectionOutline = true;
      if (opts.updatePendingBiomePreview) acc.updatePendingBiomePreview = true;
      if (resetCameraAfterApply) pendingGridCameraResetRef.current = true;
      for (const k of keys) {
        pendingKeysRef.current.add(k);
      }
      setPendingChangeCount(pendingKeysRef.current.size);
    },
    []
  );

  const syncCommittedToolPatch = useCallback(
    (
      patch: Partial<WorldState>,
      opts: Pick<
        EngineUpdateOpts,
        "updateSelectionOutline" | "updatePendingBiomePreview"
      > = {}
    ) => {
      const committed = committedStateRef.current;
      const nextCommitted: WorldState = { ...committed, ...patch };
      // Ensure selection keys passed to engine exist in the currently applied zones
      if (patch.selectedZone !== undefined && !committed.zones[patch.selectedZone]) {
        nextCommitted.selectedZone = committed.selectedZone;
      }
      if (patch.selectedZones !== undefined) {
        const valid = patch.selectedZones.filter((k) => Boolean(committed.zones[k]));
        nextCommitted.selectedZones =
          valid.length > 0 ? valid : committed.selectedZones;
      }
      committedStateRef.current = nextCommitted;
      engineRef.current?.updateState(nextCommitted, opts);
    },
    []
  );

  const applyPendingChanges = useCallback(
    (options?: { silent?: boolean }) => {
      if (rebuildTimerRef.current) {
        window.clearTimeout(rebuildTimerRef.current);
        rebuildTimerRef.current = null;
      }
      const next = worldStateRef.current;
      const pending = pendingOptsRef.current;
      const shouldResetCamera = pendingGridCameraResetRef.current;

      const updateFlags: EngineUpdateOpts = {
        rebuildWorld: Boolean(pending.rebuildWorld),
        rebuildTreeGeos: Boolean(pending.rebuildTreeGeos),
        updateLighting: Boolean(pending.updateLighting),
        updateGraphics: Boolean(pending.updateGraphics),
        updateSelectionOutline: true,
        updatePendingBiomePreview: Boolean(pending.updatePendingBiomePreview),
      };

      committedStateRef.current = next;
      pendingOptsRef.current = {};
      pendingKeysRef.current.clear();
      pendingGridCameraResetRef.current = false;
      setPendingChangeCount(0);

      engineRef.current?.updateState(next, updateFlags);

      if (shouldResetCamera) {
        window.setTimeout(() => {
          engineRef.current?.setCameraPreset("overview", false);
          setCameraPreset("overview");
        }, 40);
      }

      scheduleAutosave(100);
      if (!options?.silent) {
        showToast("Applied changes");
      }
    },
    [scheduleAutosave, showToast]
  );

  const handleDiscardChanges = useCallback(() => {
    const committed = committedStateRef.current;
    pendingOptsRef.current = {};
    pendingKeysRef.current.clear();
    pendingGridCameraResetRef.current = false;
    setPendingChangeCount(0);
    setWorldState(committed);
    engineRef.current?.updateState(committed, {
      updateSelectionOutline: true,
      updatePendingBiomePreview: true,
    });
    showToast("Discarded unapplied changes");
  }, [showToast]);

  const commitCanvasMutation = useCallback(
    (
      engine: ForestSceneEngine,
      patch: Partial<WorldState>,
      opts: EngineUpdateOpts = { rebuildWorld: true }
    ) => {
      const nextCommitted: WorldState = {
        ...committedStateRef.current,
        ...patch,
      };
      committedStateRef.current = nextCommitted;
      engine.updateState(nextCommitted, opts);
      scheduleAutosave(250);
    },
    [scheduleAutosave]
  );

  // Mount Three.js engine once
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    const engine = new ForestSceneEngine(mountEl, worldStateRef.current, {
      onStatsChange: (s) => setStats(s),
      onContextLostChange: (lost) => setContextLost(lost),
      onCameraChange: () => scheduleAutosave(300),
      onSelectZoneFromViewport: (zoneKey, shiftMulti) => {
        const additive = shiftMulti || multiChunkSelectRef.current;
        let nextCount = 1;
        let selectedLabel: string = zoneKey;
        let shouldToast = false;
        setWorldState((prev) => {
          const z = prev.zones[zoneKey];
          if (!z) return prev;
          const baseList =
            prev.selectedZones && prev.selectedZones.length > 0
              ? prev.selectedZones
              : [prev.selectedZone];
          let nextList: ZoneKey[];
          if (additive) {
            if (baseList.includes(zoneKey)) {
              nextList =
                baseList.length > 1
                  ? baseList.filter((k) => k !== zoneKey)
                  : baseList;
            } else {
              nextList = [...baseList, zoneKey];
            }
          } else {
            nextList = [zoneKey];
          }
          const nextPrimary = nextList.includes(zoneKey)
            ? zoneKey
            : nextList[nextList.length - 1];
          nextCount = nextList.length;
          selectedLabel = `(${z.gx}, ${z.gz})`;
          shouldToast =
            dockTabRef.current === "terrain" ||
            prev.chunkPickActive ||
            nextCount > 1;
          const next: WorldState = {
            ...prev,
            selectedZone: nextPrimary,
            selectedZones: nextList,
          };
          syncCommittedToolPatch(
            { selectedZone: nextPrimary, selectedZones: nextList },
            { updateSelectionOutline: true }
          );
          return next;
        });
        if (dockTabRef.current === "terrain" || worldStateRef.current.chunkPickActive) {
          setTerrainScope("chunk");
        }
        if (shouldToast) {
          showToast(
            nextCount > 1
              ? `Selected ${nextCount} chunks`
              : `Selected chunk ${selectedLabel}`
          );
        }
      },
      onPlaceCustomPuddle: (x, z) => {
        setWorldState((prev) => {
          const nextCustomPuddles = [...prev.customPuddles, { x, z }];
          const next: WorldState = {
            ...prev,
            customPuddles: nextCustomPuddles,
          };
          commitCanvasMutation(engine, {
            customPuddles: [...committedStateRef.current.customPuddles, { x, z }],
          });
          showToast(`Placed pool #${next.customPuddles.length}`);
          return next;
        });
      },
      onAppendBiomeStrokes: (circles: BrushCircle[]) => {
        setWorldState((prev) => {
          const nextStrokes = [...prev.pendingBiomeStrokes, ...circles];
          const next: WorldState = {
            ...prev,
            pendingBiomeStrokes: nextStrokes,
          };
          syncCommittedToolPatch(
            { pendingBiomeStrokes: nextStrokes },
            { updatePendingBiomePreview: true }
          );
          return next;
        });
      },
      onCommitManualPath: (points: BrushPoint[]) => {
        setWorldState((prev) => {
          const id = `mpath_${Date.now()}_${prev.manualPaths.length}`;
          const item = { id, points, width: prev.manualPathWidth };
          const next: WorldState = {
            ...prev,
            manualPaths: [...prev.manualPaths, item],
          };
          commitCanvasMutation(engine, {
            manualPaths: [...committedStateRef.current.manualPaths, item],
          });
          showToast(`Added manual path #${next.manualPaths.length}`);
          return next;
        });
      },
      onCommitManualRiver: (points: BrushPoint[]) => {
        setWorldState((prev) => {
          const id = `mriver_${Date.now()}_${prev.manualRivers.length}`;
          const item = {
            id,
            points,
            width: prev.riverWidth,
            depth: prev.riverDepth,
          };
          const next: WorldState = {
            ...prev,
            manualRivers: [...prev.manualRivers, item],
          };
          commitCanvasMutation(engine, {
            manualRivers: [...committedStateRef.current.manualRivers, item],
          });
          showToast(`Carved contoured river #${next.manualRivers.length}`);
          return next;
        });
      },
      onCommitDrawnWater: (circles: BrushCircle[]) => {
        setWorldState((prev) => {
          const id = `dwater_${Date.now()}_${prev.drawnWaters.length}`;
          const item = {
            id,
            kind: prev.surfaceBrushKind,
            circles,
            color: prev.waterBrushColor,
            depth: prev.waterBrushDepth,
          };
          const next: WorldState = {
            ...prev,
            drawnWaters: [...prev.drawnWaters, item],
          };
          commitCanvasMutation(engine, {
            drawnWaters: [...committedStateRef.current.drawnWaters, item],
          });
          const label =
            prev.surfaceBrushKind === "ice"
              ? "cracked ice sheet"
              : prev.surfaceBrushKind === "mud"
              ? "wet mud basin"
              : "custom lake";
          showToast(`Painted ${label} #${next.drawnWaters.length}`);
          return next;
        });
      },
      onApplyObjectBrush: (
        action: ObjectBrushAction,
        target: ObjectBrushTarget,
        circles: BrushCircle[]
      ) => {
        setWorldState((prev) => {
          const inBrush = (x: number, z: number, extra = 0) =>
            circles.some((c) => {
              const r = c.radius + extra;
              return (x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) <= r * r;
            });

          if (action === "remove") {
            const removeTrees = target === "tree" || target === "all";
            const removeStones = target === "stone" || target === "all";
            const removePonds = target === "pond" || target === "all";

            const nextManualTrees = removeTrees
              ? prev.manualTrees.filter((t) => !inBrush(t.x, t.z))
              : prev.manualTrees;
            const nextManualStones = removeStones
              ? prev.manualStones.filter((s) => !inBrush(s.x, s.z))
              : prev.manualStones;
            const nextCustomPuddles = removePonds
              ? prev.customPuddles.filter((p) => !inBrush(p.x, p.z, 1.5))
              : prev.customPuddles;
            const nextDrawnWaters = removePonds
              ? prev.drawnWaters.filter(
                  (w) => !w.circles.some((wc) => inBrush(wc.x, wc.z, wc.radius * 0.5))
                )
              : prev.drawnWaters;

            const newMasks = circles.map((c, i) => ({
              id: `rem_${Date.now()}_${i}`,
              target,
              x: c.x,
              z: c.z,
              radius: c.radius,
            }));

            const next: WorldState = {
              ...prev,
              manualTrees: nextManualTrees,
              manualStones: nextManualStones,
              customPuddles: nextCustomPuddles,
              drawnWaters: nextDrawnWaters,
              removedObjects: [...prev.removedObjects, ...newMasks],
            };
            commitCanvasMutation(engine, {
              manualTrees: removeTrees
                ? committedStateRef.current.manualTrees.filter((t) => !inBrush(t.x, t.z))
                : committedStateRef.current.manualTrees,
              manualStones: removeStones
                ? committedStateRef.current.manualStones.filter((s) => !inBrush(s.x, s.z))
                : committedStateRef.current.manualStones,
              customPuddles: removePonds
                ? committedStateRef.current.customPuddles.filter((p) => !inBrush(p.x, p.z, 1.5))
                : committedStateRef.current.customPuddles,
              drawnWaters: removePonds
                ? committedStateRef.current.drawnWaters.filter(
                    (w) => !w.circles.some((wc) => inBrush(wc.x, wc.z, wc.radius * 0.5))
                  )
                : committedStateRef.current.drawnWaters,
              removedObjects: [...committedStateRef.current.removedObjects, ...newMasks],
            });
            showToast(`Removed ${target === "all" ? "objects" : target + "s"} in brush`);
            return next;
          }

          if (target === "pond") {
            const addedPonds: Array<{ x: number; z: number }> = [];
            circles.forEach((c) => {
              const tooClose =
                prev.customPuddles.some(
                  (p) => Math.hypot(p.x - c.x, p.z - c.z) < 4.5
                ) ||
                addedPonds.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < 4.5);
              if (!tooClose) addedPonds.push({ x: c.x, z: c.z });
            });
            const next: WorldState = {
              ...prev,
              customPuddles: [...prev.customPuddles, ...addedPonds],
            };
            commitCanvasMutation(engine, {
              customPuddles: [...committedStateRef.current.customPuddles, ...addedPonds],
            });
            showToast(`Added ${addedPonds.length} pond${addedPonds.length === 1 ? "" : "s"}`);
            return next;
          }

          if (target === "stone") {
            const addedStones: ManualStoneItem[] = [];
            circles.forEach((c, idx) => {
              const countHere = Math.max(1, Math.round(c.radius * 0.45));
              for (let k = 0; k < countHere; k++) {
                const ang = Math.random() * Math.PI * 2;
                const rad = Math.sqrt(Math.random()) * Math.max(0.4, c.radius * 0.78);
                addedStones.push({
                  id: `mstone_${Date.now()}_${idx}_${k}`,
                  x: c.x + Math.cos(ang) * rad,
                  z: c.z + Math.sin(ang) * rad,
                  stoneType: prev.stoneBrushType,
                  scale: 0.65 + Math.random() * 0.85,
                  rotY: Math.random() * Math.PI * 2,
                });
              }
            });
            const next: WorldState = {
              ...prev,
              manualStones: [...prev.manualStones, ...addedStones],
            };
            commitCanvasMutation(engine, {
              manualStones: [...committedStateRef.current.manualStones, ...addedStones],
            });
            const stoneLabel =
              prev.stoneBrushType === "auto"
                ? "biome-matched"
                : prev.stoneBrushType;
            showToast(
              `Placed ${addedStones.length} ${stoneLabel} stone${
                addedStones.length === 1 ? "" : "s"
              }`
            );
            return next;
          }

          // target === "tree"
          const addedTrees: ManualTreeItem[] = [];
          circles.forEach((c, idx) => {
            const countHere = Math.max(1, Math.round(c.radius * 0.28));
            for (let k = 0; k < countHere; k++) {
              const ang = Math.random() * Math.PI * 2;
              const rad =
                circles.length === 1 && countHere === 1
                  ? 0
                  : Math.sqrt(Math.random()) * Math.max(0.5, c.radius * 0.78);
              const tx = c.x + Math.cos(ang) * rad;
              const tz = c.z + Math.sin(ang) * rad;
              const crowded = addedTrees.some(
                (t) => Math.hypot(t.x - tx, t.z - tz) < 2.2
              );
              if (!crowded) {
                addedTrees.push({
                  id: `mtree_${Date.now()}_${idx}_${k}`,
                  x: tx,
                  z: tz,
                  species: prev.treeBrushSpecies,
                  scale: 0.82 + Math.random() * 0.48,
                });
              }
            }
          });
          const next: WorldState = {
            ...prev,
            manualTrees: [...prev.manualTrees, ...addedTrees],
          };
          commitCanvasMutation(engine, {
            manualTrees: [...committedStateRef.current.manualTrees, ...addedTrees],
          });
          showToast(`Planted ${addedTrees.length} tree${addedTrees.length === 1 ? "" : "s"}`);
          return next;
        });
      },
      onCommitSculptStroke: (
        op: SculptOp,
        strength: number,
        targetY: number,
        circles: BrushCircle[]
      ) => {
        setWorldState((prev) => {
          const item = {
            id: `sculpt_${Date.now()}_${prev.sculptStrokes.length}`,
            op,
            strength,
            targetY,
            circles,
          };
          const next: WorldState = {
            ...prev,
            sculptStrokes: [...prev.sculptStrokes, item],
          };
          commitCanvasMutation(engine, {
            sculptStrokes: [...committedStateRef.current.sculptStrokes, item],
          });
          showToast(`Applied terrain ${op} stroke`);
          return next;
        });
      },
      onCommitLandform: (circles: BrushCircle[]) => {
        setWorldState((prev) => {
          const kind = prev.landformKind;
          const item = {
            id: `landform_${Date.now()}_${prev.landformFeatures.length}`,
            kind,
            height: prev.landformHeight,
            craterDepth: prev.landformCraterDepth,
            roughness: prev.landformRoughness,
            fillLevel: prev.landformFillLevel,
            circles,
          };
          const next: WorldState = {
            ...prev,
            landformFeatures: [...prev.landformFeatures, item],
          };
          commitCanvasMutation(engine, {
            landformFeatures: [...committedStateRef.current.landformFeatures, item],
          });
          const label =
            kind === "volcano"
              ? "volcano"
              : kind === "mud_volcano"
              ? "mud volcano"
              : "mountain";
          showToast(
            `Generated ${label}${circles.length > 1 ? " range" : ""}`
          );
          return next;
        });
      },
    });
    engineRef.current = engine;

    if (initialDraft?.camera) {
      engine.setCameraState(initialDraft.camera);
    }
    if (initialDraft?.customMaterials) {
      void engine.restoreCustomMaterials(initialDraft.customMaterials);
    }

    return () => {
      if (rebuildTimerRef.current) window.clearTimeout(rebuildTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
      engine.dispose();
      engineRef.current = null;
    };
  }, [commitCanvasMutation, initialDraft, scheduleAutosave, showToast, syncCommittedToolPatch]);

  // Persist live workspace state (sliders, toggles, buttons, chunks, UI, camera, materials)
  useEffect(() => {
    scheduleAutosave(250);
  }, [
    worldState,
    mode,
    dockCollapsed,
    dockTab,
    dockPosition,
    iconsOnly,
    terrainScope,
    multiChunkSelect,
    matTarget,
    matStyle,
    matKeywords,
    cameraPreset,
    scheduleAutosave,
  ]);

  useEffect(() => {
    const onUnload = () => flushAutosave();
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("pagehide", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("pagehide", onUnload);
    };
  }, [flushAutosave]);

  // Keyboard shortcuts: 'H' for Zen/Cinema mode, 'Enter' to apply pending edits
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === "h" || e.key === "H") {
        setDockCollapsed((prev) => !prev);
      } else if (e.key === "Enter" && pendingKeysRef.current.size > 0) {
        e.preventDefault();
        applyPendingChanges();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applyPendingChanges]);

  const handleUpdateState = useCallback(
    (patch: Partial<WorldState>, opts?: EngineUpdateOpts) => {
      const patchKeys = Object.keys(patch) as Array<keyof WorldState>;
      const isToolOnlyUpdate =
        patchKeys.length > 0 &&
        patchKeys.every((k) => IMMEDIATE_TOOL_KEYS.has(k)) &&
        !opts?.rebuildWorld &&
        !opts?.rebuildTreeGeos &&
        !opts?.updateLighting &&
        !opts?.updateGraphics;

      setWorldState((prev) => ({ ...prev, ...patch }));

      if (isToolOnlyUpdate) {
        syncCommittedToolPatch(patch, {
          updateSelectionOutline: opts?.updateSelectionOutline,
          updatePendingBiomePreview: opts?.updatePendingBiomePreview,
        });
      } else {
        stagePendingChange(patchKeys.map(String), opts ?? {});
      }
    },
    [stagePendingChange, syncCommittedToolPatch]
  );

  const handleTransformDrawnBiome = useCallback(() => {
    setWorldState((prev) => {
      if (prev.pendingBiomeStrokes.length === 0) return prev;
      const target = prev.drawnBiomeTarget;
      const region = {
        id: `dbiome_${Date.now()}_${prev.drawnBiomeRegions.length}`,
        biome: target,
        circles: prev.pendingBiomeStrokes,
      };
      const next: WorldState = {
        ...prev,
        pendingBiomeStrokes: [],
        drawnBiomeRegions: [...prev.drawnBiomeRegions, region],
      };
      if (engineRef.current) {
        commitCanvasMutation(
          engineRef.current,
          {
            pendingBiomeStrokes: [],
            drawnBiomeRegions: [
              ...committedStateRef.current.drawnBiomeRegions,
              region,
            ],
          },
          { rebuildWorld: true, updatePendingBiomePreview: true }
        );
      }
      showToast(`Transformed drawn region into ${BIOME_PRESETS[target].name}`);
      return next;
    });
  }, [commitCanvasMutation, showToast]);

  const handleClearPendingBiome = useCallback(() => {
    setWorldState((prev) => {
      if (prev.pendingBiomeStrokes.length === 0) return prev;
      const next = { ...prev, pendingBiomeStrokes: [] };
      syncCommittedToolPatch(
        { pendingBiomeStrokes: [] },
        { updatePendingBiomePreview: true }
      );
      return next;
    });
  }, [syncCommittedToolPatch]);

  const handleResetDrawnBiomes = useCallback(() => {
    if (
      worldStateRef.current.pendingBiomeStrokes.length === 0 &&
      worldStateRef.current.drawnBiomeRegions.length === 0
    ) {
      return;
    }
    setWorldState((prev) => ({
      ...prev,
      pendingBiomeStrokes: [],
      drawnBiomeRegions: [],
    }));
    stagePendingChange(["drawnBiomeRegions"], {
      rebuildWorld: true,
      updatePendingBiomePreview: true,
    });
  }, [stagePendingChange]);

  const handleUndoManualPath = useCallback(() => {
    if (worldStateRef.current.manualPaths.length === 0) return;
    setWorldState((prev) => ({
      ...prev,
      manualPaths: prev.manualPaths.slice(0, -1),
    }));
    stagePendingChange(["manualPaths"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleClearManualPaths = useCallback(() => {
    if (worldStateRef.current.manualPaths.length === 0) return;
    setWorldState((prev) => ({ ...prev, manualPaths: [] }));
    stagePendingChange(["manualPaths"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleUndoManualRiver = useCallback(() => {
    if (worldStateRef.current.manualRivers.length === 0) return;
    setWorldState((prev) => ({
      ...prev,
      manualRivers: prev.manualRivers.slice(0, -1),
    }));
    stagePendingChange(["manualRivers"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleClearManualRivers = useCallback(() => {
    if (worldStateRef.current.manualRivers.length === 0) return;
    setWorldState((prev) => ({ ...prev, manualRivers: [] }));
    stagePendingChange(["manualRivers"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleUndoDrawnWater = useCallback(() => {
    if (worldStateRef.current.drawnWaters.length === 0) return;
    setWorldState((prev) => ({
      ...prev,
      drawnWaters: prev.drawnWaters.slice(0, -1),
    }));
    stagePendingChange(["drawnWaters"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleClearDrawnWaters = useCallback(() => {
    if (worldStateRef.current.drawnWaters.length === 0) return;
    setWorldState((prev) => ({ ...prev, drawnWaters: [] }));
    stagePendingChange(["drawnWaters"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleUndoObjectBrush = useCallback(() => {
    const cur = worldStateRef.current;
    if (
      cur.manualTrees.length === 0 &&
      cur.manualStones.length === 0 &&
      cur.customPuddles.length === 0 &&
      cur.removedObjects.length === 0
    ) {
      return;
    }
    setWorldState((prev) => ({
      ...prev,
      manualTrees:
        prev.manualTrees.length > 0
          ? prev.manualTrees.slice(0, -1)
          : prev.manualTrees,
      manualStones:
        prev.manualTrees.length === 0 && prev.manualStones.length > 0
          ? prev.manualStones.slice(0, -1)
          : prev.manualStones,
      customPuddles:
        prev.manualTrees.length === 0 &&
        prev.manualStones.length === 0 &&
        prev.customPuddles.length > 0
          ? prev.customPuddles.slice(0, -1)
          : prev.customPuddles,
      removedObjects:
        prev.manualTrees.length === 0 &&
        prev.manualStones.length === 0 &&
        prev.customPuddles.length === 0 &&
        prev.removedObjects.length > 0
          ? prev.removedObjects.slice(0, -1)
          : prev.removedObjects,
    }));
    stagePendingChange(["objects"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleResetObjectBrush = useCallback(() => {
    setWorldState((prev) => ({
      ...prev,
      manualTrees: [],
      manualStones: [],
      customPuddles: [],
      removedObjects: [],
    }));
    stagePendingChange(["objects"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleUndoSculptStroke = useCallback(() => {
    if (worldStateRef.current.sculptStrokes.length === 0) return;
    setWorldState((prev) => ({
      ...prev,
      sculptStrokes: prev.sculptStrokes.slice(0, -1),
    }));
    stagePendingChange(["sculptStrokes"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleResetSculptStrokes = useCallback(() => {
    if (worldStateRef.current.sculptStrokes.length === 0) return;
    setWorldState((prev) => ({ ...prev, sculptStrokes: [] }));
    stagePendingChange(["sculptStrokes"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleUndoLandform = useCallback(() => {
    if (worldStateRef.current.landformFeatures.length === 0) return;
    setWorldState((prev) => ({
      ...prev,
      landformFeatures: prev.landformFeatures.slice(0, -1),
    }));
    stagePendingChange(["landformFeatures"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleClearLandforms = useCallback(() => {
    if (worldStateRef.current.landformFeatures.length === 0) return;
    setWorldState((prev) => ({ ...prev, landformFeatures: [] }));
    stagePendingChange(["landformFeatures"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const mountainGenVariantRef = useRef(0);

  const handleGenerateMountains = useCallback(
    (zoneKeys?: ZoneKey[]) => {
      const curr = worldStateRef.current;
      const targetZones =
        zoneKeys && zoneKeys.length > 0
          ? zoneKeys
              .map((k) => curr.zones[k])
              .filter((z): z is ZoneConfig => Boolean(z))
          : Object.values(curr.zones);
      if (targetZones.length === 0) return;

      const variant = mountainGenVariantRef.current++;
      const generated = generateMountainsForZones(targetZones, curr.seed, {
        height: curr.landformHeight,
        roughness: curr.landformRoughness,
        variant,
      });
      if (generated.length === 0) return;

      setWorldState((prev) => ({
        ...prev,
        landformFeatures: [...prev.landformFeatures, ...generated],
      }));
      stagePendingChange(["landformFeatures"], { rebuildWorld: true });
    },
    [stagePendingChange]
  );

  const handleClearMountains = useCallback(() => {
    const hasMountains = worldStateRef.current.landformFeatures.some(
      (f) => f.kind === "mountain"
    );
    if (!hasMountains) return;
    setWorldState((prev) => ({
      ...prev,
      landformFeatures: prev.landformFeatures.filter(
        (f) => f.kind !== "mountain"
      ),
    }));
    stagePendingChange(["landformFeatures"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleSaveProject = useCallback(
    (name: string) => {
      if (pendingKeysRef.current.size > 0) {
        applyPendingChanges({ silent: true });
      }
      const cam = engineRef.current?.getCameraState(cameraPresetRef.current) ?? {
        pos: [28, 20, 30] as [number, number, number],
        target: [0, 2, 0] as [number, number, number],
        preset: cameraPresetRef.current,
      };
      const customMaterials = engineRef.current?.exportCustomMaterials();
      const updated = saveProjectToStorage(
        name,
        worldStateRef.current,
        cam,
        uiStateRef.current,
        customMaterials
      );
      setSavedProjects(updated);
      flushAutosave();
      showToast(`Saved project "${updated[0]?.name}"`);
    },
    [applyPendingChanges, flushAutosave, showToast]
  );

  const handleLoadProject = useCallback(
    async (proj: SavedProject) => {
      const cam = proj.camera;
      pendingOptsRef.current = {};
      pendingKeysRef.current.clear();
      pendingGridCameraResetRef.current = false;
      setPendingChangeCount(0);
      committedStateRef.current = proj.state;
      setCameraPreset(cam?.preset ?? "overview");
      setWorldState(proj.state);
      if (proj.ui) {
        const ui = normalizeUIState(proj.ui);
        onSetThemeMode(ui.themeMode);
        setIconsOnly(ui.iconsOnly);
        setDockCollapsed(ui.dockCollapsed);
        setDockTab(ui.dockTab);
        setDockPosition(ui.dockPosition);
        setTerrainScope(ui.terrainScope);
        setMultiChunkSelect(ui.multiChunkSelect);
        setMatTarget(ui.matTarget);
        setMatStyle(ui.matStyle);
        setMatKeywords(ui.matKeywords);
      }
      engineRef.current?.updateState(proj.state, {
        rebuildTreeGeos: true,
        rebuildWorld: true,
        updateLighting: true,
        updateGraphics: true,
        updateSelectionOutline: true,
        updatePendingBiomePreview: true,
      });
      await engineRef.current?.restoreCustomMaterials(proj.customMaterials);
      if (cam) {
        engineRef.current?.setCameraState(cam);
      }
      scheduleAutosave(80);
      showToast(`Loaded project "${proj.name}"`);
    },
    [onSetThemeMode, scheduleAutosave, showToast]
  );

  const handleDeleteProject = useCallback(
    (id: string) => {
      setSavedProjects(deleteProjectFromStorage(id));
      showToast("Deleted saved project");
    },
    [showToast]
  );

  const handleExportProjectJson = useCallback(
    (name: string) => {
      if (pendingKeysRef.current.size > 0) {
        applyPendingChanges({ silent: true });
      }
      const cam = engineRef.current?.getCameraState(cameraPresetRef.current) ?? {
        pos: [28, 20, 30] as [number, number, number],
        target: [0, 2, 0] as [number, number, number],
        preset: cameraPresetRef.current,
      };
      const customMaterials = engineRef.current?.exportCustomMaterials();
      void (async () => {
        try {
          const { filename, cancelled } = await exportProjectJson(
            name,
            worldStateRef.current,
            cam,
            uiStateRef.current,
            customMaterials
          );
          if (cancelled) {
            showToast("JSON export cancelled");
          } else {
            showToast(`Saved ${filename}`);
          }
        } catch (err) {
          showToast(
            `JSON export failed: ${err instanceof Error ? err.message : "error"}`
          );
        }
      })();
    },
    [applyPendingChanges, showToast]
  );

  const handleImportProjectJson = useCallback(
    async (file: File) => {
      try {
        const proj = await parseImportedProjectFile(file);
        handleLoadProject(proj);
      } catch (err) {
        showToast(
          `Import failed: ${err instanceof Error ? err.message : "invalid JSON"}`
        );
      }
    },
    [handleLoadProject, showToast]
  );

  const handleSelectZone = useCallback(
    (key: ZoneKey, additive = false) => {
      const prev = worldStateRef.current;
      if (!prev.zones[key]) return;
      const baseList =
        prev.selectedZones && prev.selectedZones.length > 0
          ? prev.selectedZones
          : [prev.selectedZone];
      let nextList: ZoneKey[];
      if (additive) {
        if (baseList.includes(key)) {
          nextList =
            baseList.length > 1 ? baseList.filter((k) => k !== key) : baseList;
        } else {
          nextList = [...baseList, key];
        }
      } else {
        nextList = [key];
      }
      const nextPrimary = nextList.includes(key)
        ? key
        : nextList[nextList.length - 1];
      setWorldState((curr) => ({
        ...curr,
        selectedZone: nextPrimary,
        selectedZones: nextList,
      }));
      syncCommittedToolPatch(
        { selectedZone: nextPrimary, selectedZones: nextList },
        { updateSelectionOutline: true }
      );
    },
    [syncCommittedToolPatch]
  );

  const handleTabChange = useCallback(
    (tab: DockTab) => {
      setDockTab(tab);
      if (tab !== "terrain" && worldStateRef.current.chunkPickActive) {
        handleUpdateState(
          { chunkPickActive: false },
          { updateSelectionOutline: true }
        );
      }
    },
    [handleUpdateState]
  );

  const handleToggleExpandZone = useCallback(
    (gx: ZoneGridCoord, gz: ZoneGridCoord) => {
      const key = makeZoneKey(gx, gz);
      if (worldStateRef.current.zones[key]) return;
      const biome = getDefaultBiomeForCoord(gx, gz);
      setWorldState((prev) => {
        if (prev.zones[key]) return prev;
        return {
          ...prev,
          zones: {
            ...prev.zones,
            [key]: { gx, gz, biome },
          },
          selectedZone: key,
          selectedZones: [key],
        };
      });
      stagePendingChange(["zones"], { rebuildWorld: true });
    },
    [stagePendingChange]
  );

  const handleCollapseZone = useCallback(
    (key: ZoneKey) => {
      if (key === "0,0") return;
      if (!worldStateRef.current.zones[key]) return;
      setWorldState((prev) => {
        if (!prev.zones[key]) return prev;
        const nextZones = { ...prev.zones };
        delete nextZones[key];
        const nextSelected: ZoneKey =
          prev.selectedZone === key ? "0,0" : prev.selectedZone;
        const filtered = (prev.selectedZones ?? [prev.selectedZone]).filter(
          (k) => k !== key && Boolean(nextZones[k])
        );
        const nextSelectedList =
          filtered.length > 0 ? filtered : [nextSelected];
        return {
          ...prev,
          zones: nextZones,
          selectedZone: nextSelectedList.includes(nextSelected)
            ? nextSelected
            : nextSelectedList[0],
          selectedZones: nextSelectedList,
        };
      });
      stagePendingChange(["zones"], { rebuildWorld: true });
    },
    [stagePendingChange]
  );

  const handleAssignBiome = useCallback(
    (zoneKey: ZoneKey, biome: BiomeId) => {
      const existing = worldStateRef.current.zones[zoneKey];
      if (!existing || existing.biome === biome) return;
      setWorldState((prev) => {
        const z = prev.zones[zoneKey];
        if (!z || z.biome === biome) return prev;
        return {
          ...prev,
          zones: {
            ...prev.zones,
            [zoneKey]: { ...z, biome },
          },
        };
      });
      stagePendingChange([`zoneBiome:${zoneKey}`], { rebuildWorld: true });
    },
    [stagePendingChange]
  );

  const handleUpdateZoneTerrain = useCallback(
    (
      zoneKeys: ZoneKey | ZoneKey[],
      patch: Partial<
        Pick<
          ZoneConfig,
          | "terrainRelief"
          | "groundDetail"
          | "pathCount"
          | "mudCoverage"
          | "puddleDepth"
        >
      >
    ) => {
      const keys = Array.isArray(zoneKeys) ? zoneKeys : [zoneKeys];
      const hasAny = keys.some((k) => Boolean(worldStateRef.current.zones[k]));
      if (!hasAny) return;
      setWorldState((prev) => {
        const nextZones = { ...prev.zones };
        let changed = false;
        for (const k of keys) {
          const existing = nextZones[k];
          if (existing) {
            nextZones[k] = { ...existing, ...patch };
            changed = true;
          }
        }
        if (!changed) return prev;
        return {
          ...prev,
          zones: nextZones,
        };
      });
      const patchFieldNames = Object.keys(patch).map(
        (f) => `chunkTerrain:${f}`
      );
      stagePendingChange(patchFieldNames, { rebuildWorld: true });
    },
    [stagePendingChange]
  );

  const handleResetZoneTerrain = useCallback(
    (zoneKeys: ZoneKey | ZoneKey[]) => {
      const keys = Array.isArray(zoneKeys) ? zoneKeys : [zoneKeys];
      const hasAny = keys.some((k) => Boolean(worldStateRef.current.zones[k]));
      if (!hasAny) return;
      setWorldState((prev) => {
        const nextZones = { ...prev.zones };
        let resetCount = 0;
        for (const k of keys) {
          const existing = nextZones[k];
          if (existing) {
            nextZones[k] = {
              gx: existing.gx,
              gz: existing.gz,
              biome: existing.biome,
            };
            resetCount++;
          }
        }
        if (resetCount === 0) return prev;
        return {
          ...prev,
          zones: nextZones,
        };
      });
      stagePendingChange(["chunkTerrain:reset"], { rebuildWorld: true });
    },
    [stagePendingChange]
  );

  const handleApplyGridPreset = useCallback(
    (preset: GridPresetId) => {
      setWorldState((prev) => {
        const nextZones = buildGridPresetZones(preset, prev.zones);
        const nextSelected: ZoneKey = nextZones[prev.selectedZone]
          ? prev.selectedZone
          : "0,0";
        const filtered = (prev.selectedZones ?? [prev.selectedZone]).filter(
          (k) => Boolean(nextZones[k])
        );
        const nextSelectedList =
          filtered.length > 0 ? filtered : [nextSelected];
        return {
          ...prev,
          zones: nextZones,
          selectedZone: nextSelectedList.includes(nextSelected)
            ? nextSelected
            : nextSelectedList[0],
          selectedZones: nextSelectedList,
        };
      });
      stagePendingChange(["gridPreset"], { rebuildWorld: true }, true);
    },
    [stagePendingChange]
  );

  const handleRandomizeBiomes = useCallback(() => {
    setWorldState((prev) => {
      const shuffled = [...BIOME_LIST].sort(() => Math.random() - 0.5);
      const nextZones = { ...prev.zones };
      Object.keys(nextZones).forEach((k, i) => {
        nextZones[k] = {
          ...nextZones[k],
          biome: shuffled[i % shuffled.length].id,
        };
      });
      return { ...prev, zones: nextZones };
    });
    stagePendingChange(["zones"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleCameraPreset = useCallback((preset: CameraPresetId) => {
    setCameraPreset(preset);
    engineRef.current?.setCameraPreset(preset, false);
  }, []);

  const handleFocusZone = useCallback((zoneKey: ZoneKey) => {
    setCameraPreset("zone");
    engineRef.current?.focusZone(zoneKey);
  }, []);

  const handleRegenerate = useCallback(() => {
    const nextSeed = Math.floor(1000 + Math.random() * 8999);
    setWorldState((prev) => ({
      ...prev,
      seed: nextSeed,
      removedAutoPaths: [],
      removedAutoRivers: [],
    }));
    stagePendingChange(["seed"], { rebuildWorld: true });
  }, [stagePendingChange]);

  const handleApplyMaterialStyle = useCallback(
    (target: TextureTargetId, presetId: StylePresetId, keywords: string) => {
      engineRef.current?.applyProceduralMaterialStyle(target, presetId, keywords);
      scheduleAutosave(150);
      showToast(`Synthesized seamless ${target} texture`);
    },
    [scheduleAutosave, showToast]
  );

  const handleUploadTexture = useCallback(
    async (target: TextureTargetId, file: File) => {
      try {
        await engineRef.current?.applyUploadedTexture(target, file);
        scheduleAutosave(150);
        showToast(`Applied custom ${target} texture`);
      } catch (err) {
        showToast(
          `Texture load failed: ${err instanceof Error ? err.message : "error"}`
        );
      }
    },
    [scheduleAutosave, showToast]
  );

  const handleResetMaterials = useCallback(() => {
    engineRef.current?.resetCustomMaterials();
    scheduleAutosave(150);
    showToast("Restored default procedural materials");
  }, [scheduleAutosave, showToast]);

  const handleExportGLB = useCallback(async () => {
    if (!engineRef.current) return;
    if (pendingKeysRef.current.size > 0) {
      applyPendingChanges({ silent: true });
    }
    showToast(
      `Exporting .GLB (${exportQuality.terrain}px terrain)...`,
      6000
    );
    try {
      const { filename, cancelled } =
        await engineRef.current.exportGLB(exportQuality);
      showToast(cancelled ? "GLB export cancelled" : `Exported ${filename}`);
    } catch (err) {
      showToast(
        `GLB export failed: ${err instanceof Error ? err.message : "error"}`
      );
    }
  }, [applyPendingChanges, exportQuality, showToast]);

  const handleExportFBX = useCallback(async () => {
    if (!engineRef.current) return;
    if (pendingKeysRef.current.size > 0) {
      applyPendingChanges({ silent: true });
    }
    showToast(
      `Building .FBX 7.4 (${exportQuality.terrain}px terrain)...`,
      6000
    );
    try {
      const { filename, meshCount, cancelled } =
        await engineRef.current.exportFBX(exportQuality);
      showToast(
        cancelled
          ? "FBX export cancelled"
          : `Exported ${filename} (${meshCount} meshes + textures)`
      );
    } catch (err) {
      showToast(
        `FBX export failed: ${err instanceof Error ? err.message : "error"}`
      );
    }
  }, [applyPendingChanges, exportQuality, showToast]);

  const handleExportMat = useCallback(async () => {
    if (!engineRef.current) return;
    if (pendingKeysRef.current.size > 0) {
      applyPendingChanges({ silent: true });
    }
    showToast(
      `Exporting Unity .MAT + assigned textures (${exportQuality.terrain}px terrain)...`,
      6000
    );
    try {
      const { filename, materialCount, textureCount, cancelled } =
        await engineRef.current.exportMaterialsMat(exportQuality);
      showToast(
        cancelled
          ? ".MAT export cancelled"
          : `Exported ${filename} (${materialCount} mats, ${textureCount} textures)`
      );
    } catch (err) {
      showToast(
        `.MAT export failed: ${err instanceof Error ? err.message : "error"}`
      );
    }
  }, [applyPendingChanges, exportQuality, showToast]);

  const handleExportZip = useCallback(async () => {
    if (!engineRef.current) return;
    if (pendingKeysRef.current.size > 0) {
      applyPendingChanges({ silent: true });
    }
    showToast(
      `Packaging PNG textures (${exportQuality.terrain}px terrain)...`,
      6000
    );
    try {
      const { filename, count, cancelled } =
        await engineRef.current.exportTexturesZip(exportQuality);
      showToast(
        cancelled
          ? "ZIP export cancelled"
          : `Exported ${filename} (${count} textures)`
      );
    } catch (err) {
      showToast(
        `ZIP export failed: ${err instanceof Error ? err.message : "error"}`
      );
    }
  }, [applyPendingChanges, exportQuality, showToast]);

  return (
    <div
      className="relative w-full h-full overflow-hidden"
      style={{ backgroundColor: colors.appBackground }}
    >
      {/* Dedicated WebGL Canvas Container */}
      <div ref={canvasMountRef} className="fixed inset-0 w-full h-full" />

      {/* WebGL Context Lost Fallback */}
      {contextLost && (
        <div
          style={{
            backgroundColor: colors.appBackground,
            color: colors.textPrimary,
          }}
          className="fixed inset-0 z-40 flex items-center justify-center p-6"
        >
          <div
            style={{ backgroundColor: colors.cardSurface }}
            className="rounded-[16px] p-6 max-w-sm text-center"
          >
            <h2 className="text-base font-semibold">3D Viewport Paused</h2>
            <p
              className="text-xs mt-1.5"
              style={{ color: colors.textSecondary }}
            >
              WebGL context was interrupted. Waiting for graphics context
              recovery.
            </p>
          </div>
        </div>
      )}

      {/* Top Bar: Minimal Title + Metadata + Camera Controls + Regenerate */}
      <header className="fixed top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div
          style={{
            backgroundColor: colors.appBackground,
            border: `1px solid ${colors.hairline}`,
          }}
          className="pointer-events-auto rounded-[20px] sm:rounded-full px-4 py-1.5 flex flex-wrap items-center gap-3 shadow-lg"
        >
          <div className="flex items-baseline gap-2.5">
            <h1
              className="text-sm font-bold tracking-tight whitespace-nowrap shrink-0"
              style={{ color: colors.textPrimary }}
            >
              TerraGen 3D
            </h1>
            <div
              className="hidden sm:flex items-center gap-1.5 text-[11px] font-mono-tabular whitespace-nowrap shrink-0"
              style={{ color: colors.textSecondary }}
            >
              <span>Seed #{worldState.seed}</span>
              <span aria-hidden="true">·</span>
              <span>
                {stats.zoneCount} {stats.zoneCount === 1 ? "zone" : "zones"}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {stats.worldWidth}×{stats.worldDepth}m
              </span>
              <span aria-hidden="true">·</span>
              <span>{stats.treeCount} trees</span>
              {stats.cactusCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{stats.cactusCount} cacti</span>
                </>
              )}
              {stats.lilypadCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{stats.lilypadCount} lilypads</span>
                </>
              )}
            </div>
          </div>

          <div className="hidden md:block">
            <SegmentedSelector<CameraPresetId>
              ariaLabel="Camera view presets"
              compact
              value={cameraPreset}
              options={[
                {
                  value: "overview",
                  label: "Overview",
                  icon: <Globe className="w-3 h-3" />,
                },
                {
                  value: "clearing",
                  label: "Clearing",
                  icon: <Compass className="w-3 h-3" />,
                },
                {
                  value: "canopy",
                  label: "Canopy",
                  icon: <Trees className="w-3 h-3" />,
                },
                {
                  value: "zone",
                  label: "Zone",
                  icon: <Focus className="w-3 h-3" />,
                },
              ]}
              onChange={handleCameraPreset}
            />
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          {worldState.chunkPickActive && (
            <div
              style={{
                backgroundColor: colors.cardSurface,
                color: colors.textPrimary,
                border: `1px solid ${colors.hairline}`,
              }}
              className="hidden lg:flex items-center gap-2 rounded-full pl-3.5 pr-1.5 py-1 text-[11px] font-medium shadow-md"
            >
              <span>
                Click 3D chunks to select ({worldState.selectedZones.length})
              </span>
              <button
                type="button"
                title="Done picking chunks"
                aria-label="Done picking chunks"
                onClick={() =>
                  handleUpdateState(
                    { chunkPickActive: false },
                    { updateSelectionOutline: true }
                  )
                }
                style={{
                  backgroundColor: colors.buttonPrimary,
                  color: colors.buttonPrimaryText,
                }}
                className="inline-flex items-center justify-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer hover:opacity-90"
              >
                <Check className="w-3 h-3" />
                <span>Done</span>
              </button>
            </div>
          )}

          {!worldState.chunkPickActive && worldState.brushMode !== "orbit" && (
            <div
              style={{
                backgroundColor: colors.cardSurface,
                color: colors.textPrimary,
                border: `1px solid ${colors.hairline}`,
              }}
              className="hidden lg:flex items-center gap-2 rounded-full pl-3.5 pr-1.5 py-1 text-[11px] font-medium shadow-md"
            >
              <span>
                {worldState.brushMode === "biome"
                  ? `Sketching ${BIOME_PRESETS[worldState.drawnBiomeTarget].shortName} Region`
                  : worldState.brushMode === "path"
                  ? "Drawing Path"
                  : worldState.brushMode === "river"
                  ? "Drawing Contoured River"
                  : worldState.brushMode === "objects"
                  ? `${worldState.objectBrushAction === "remove" ? "Removing" : "Adding"} ${worldState.objectBrushTarget}`
                  : worldState.brushMode === "sculpt"
                  ? `Sculpting (${worldState.sculptOp})`
                  : `Painting ${worldState.surfaceBrushKind}`}
              </span>
              {worldState.brushMode === "biome" &&
                worldState.pendingBiomeStrokes.length > 0 && (
                  <button
                    type="button"
                    title="Transform drawn into biome"
                    aria-label="Transform drawn into biome"
                    onClick={handleTransformDrawnBiome}
                    style={{
                      backgroundColor: colors.buttonPrimary,
                      color: colors.buttonPrimaryText,
                    }}
                    className="inline-flex items-center justify-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer hover:opacity-90"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Transform</span>
                  </button>
                )}
              <button
                type="button"
                title="Done"
                aria-label="Exit brush mode"
                onClick={() => handleUpdateState({ brushMode: "orbit" })}
                style={{
                  backgroundColor: colors.nestedElementSurface,
                  color: colors.textPrimary,
                }}
                className="inline-flex items-center justify-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer hover:opacity-85"
              >
                <Check className="w-3 h-3" />
                <span>Done</span>
              </button>
            </div>
          )}

          {!worldState.chunkPickActive &&
            worldState.brushMode === "orbit" &&
            worldState.puddleMode === "custom" && (
              <div
                style={{
                  backgroundColor: colors.cardSurface,
                  color: colors.textPrimary,
                  border: `1px solid ${colors.hairline}`,
                }}
                className="hidden md:block rounded-full px-3.5 py-1.5 text-[11px] font-medium shadow-md"
              >
                Click terrain to place a pool
              </div>
            )}

          {hasPendingChanges && (
            <div className="hidden md:flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleDiscardChanges}
                title="Discard unapplied changes"
                aria-label="Discard unapplied changes"
                style={{
                  backgroundColor: colors.cardSurface,
                  color: colors.textPrimary,
                  border: `1px solid ${colors.hairline}`,
                }}
                className="inline-flex items-center gap-1 rounded-full px-3 py-2 text-xs font-semibold shadow-lg whitespace-nowrap shrink-0 cursor-pointer hover:opacity-90"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Discard</span>
              </button>
              <button
                type="button"
                onClick={() => applyPendingChanges()}
                title="Apply pending changes to 3D scene (Enter)"
                aria-label="Apply pending changes"
                style={{
                  backgroundColor: colors.buttonPrimary,
                  color: colors.buttonPrimaryText,
                }}
                className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold shadow-lg whitespace-nowrap shrink-0 cursor-pointer transition-transform duration-150 active:scale-[0.98] hover:opacity-92"
              >
                <Check className="w-3.5 h-3.5" />
                <span className="tabular-nums">Apply ({pendingChangeCount})</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() =>
              handleUpdateState(
                { fogEnabled: !worldState.fogEnabled },
                { updateLighting: true }
              )
            }
            title={worldState.fogEnabled ? "Fog On" : "Fog Off"}
            aria-label="Toggle atmospheric fog"
            style={{
              backgroundColor: worldState.fogEnabled
                ? colors.buttonPrimary
                : colors.cardSurface,
              color: worldState.fogEnabled
                ? colors.buttonPrimaryText
                : colors.textPrimary,
              border: `1px solid ${colors.hairline}`,
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-full min-w-[36px] min-h-[36px] sm:px-3 sm:py-2 text-xs font-semibold shadow-lg cursor-pointer transition-colors hover:opacity-90"
          >
            <CloudFog className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">
              {worldState.fogEnabled ? "Fog On" : "Fog Off"}
            </span>
          </button>

          <button
            type="button"
            onClick={toggleMode}
            title={`Switch to ${mode === "dark" ? "light" : "dark"} theme`}
            aria-label={`Switch to ${mode === "dark" ? "light" : "dark"} theme`}
            style={{
              backgroundColor: colors.cardSurface,
              color: colors.textPrimary,
              border: `1px solid ${colors.hairline}`,
            }}
            className="w-9 h-9 rounded-full inline-flex items-center justify-center shadow-lg cursor-pointer transition-opacity hover:opacity-90"
          >
            {mode === "dark" ? (
              <Sun className="w-4 h-4" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={handleRegenerate}
            title="Regenerate world"
            aria-label="Regenerate world"
            style={{
              backgroundColor: colors.buttonPrimary,
              color: colors.buttonPrimaryText,
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-full min-w-[36px] min-h-[36px] sm:px-4 sm:py-2 text-xs font-semibold shadow-lg whitespace-nowrap shrink-0 cursor-pointer transition-transform duration-150 active:scale-[0.98] hover:opacity-92"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Regenerate</span>
          </button>
        </div>
      </header>

      {/* Collapsible / Movable Control Dock */}
      <ControlDock
        state={worldState}
        savedProjects={savedProjects}
        collapsed={dockCollapsed}
        activeTab={dockTab}
        dockPosition={dockPosition}
        iconsOnly={iconsOnly}
        cameraPreset={cameraPreset}
        terrainScope={terrainScope}
        multiChunkSelect={multiChunkSelect}
        matTarget={matTarget}
        matStyle={matStyle}
        matKeywords={matKeywords}
        hasPendingChanges={hasPendingChanges}
        pendingChangeCount={pendingChangeCount}
        onApplyChanges={() => applyPendingChanges()}
        onDiscardChanges={handleDiscardChanges}
        onTabChange={handleTabChange}
        onDockPositionChange={setDockPosition}
        onToggleIconsOnly={() => setIconsOnly((v) => !v)}
        onCameraPreset={handleCameraPreset}
        onRegenerate={handleRegenerate}
        onTerrainScopeChange={setTerrainScope}
        onToggleMultiChunkSelect={() => setMultiChunkSelect((m) => !m)}
        onMatTargetChange={setMatTarget}
        onMatStyleChange={setMatStyle}
        onMatKeywordsChange={setMatKeywords}
        onToggleCollapse={() => setDockCollapsed((c) => !c)}
        onUpdateState={handleUpdateState}
        onSelectZone={handleSelectZone}
        onToggleExpandZone={handleToggleExpandZone}
        onCollapseZone={handleCollapseZone}
        onAssignBiome={handleAssignBiome}
        onUpdateZoneTerrain={handleUpdateZoneTerrain}
        onResetZoneTerrain={handleResetZoneTerrain}
        onApplyGridPreset={handleApplyGridPreset}
        onRandomizeBiomes={handleRandomizeBiomes}
        onFocusZone={handleFocusZone}
        onTransformDrawnBiome={handleTransformDrawnBiome}
        onClearPendingBiome={handleClearPendingBiome}
        onResetDrawnBiomes={handleResetDrawnBiomes}
        onUndoManualPath={handleUndoManualPath}
        onClearManualPaths={handleClearManualPaths}
        onUndoManualRiver={handleUndoManualRiver}
        onClearManualRivers={handleClearManualRivers}
        onUndoDrawnWater={handleUndoDrawnWater}
        onClearDrawnWaters={handleClearDrawnWaters}
        onUndoObjectBrush={handleUndoObjectBrush}
        onResetObjectBrush={handleResetObjectBrush}
        onUndoLandform={handleUndoLandform}
        onClearLandforms={handleClearLandforms}
        onGenerateMountains={handleGenerateMountains}
        onClearMountains={handleClearMountains}
        onUndoSculptStroke={handleUndoSculptStroke}
        onResetSculptStrokes={handleResetSculptStrokes}
        onSaveProject={handleSaveProject}
        onLoadProject={handleLoadProject}
        onDeleteProject={handleDeleteProject}
        onExportProjectJson={handleExportProjectJson}
        onImportProjectJson={handleImportProjectJson}
        onApplyMaterialStyle={handleApplyMaterialStyle}
        onUploadTexture={handleUploadTexture}
        onResetMaterials={handleResetMaterials}
        onExportGLB={handleExportGLB}
        onExportFBX={handleExportFBX}
        onExportMat={handleExportMat}
        onExportZip={handleExportZip}
        exportQuality={exportQuality}
        onExportQualityChange={setExportQuality}
      />

      {/* Toast Notification */}
      {toastMsg && (
        <div
          style={{
            backgroundColor: colors.cardSurface,
            color: colors.textPrimary,
            border: `1px solid ${colors.hairline}`,
          }}
          className="fixed top-14 sm:top-16 left-1/2 -translate-x-1/2 z-30 max-w-[90vw] truncate rounded-full px-4 py-1.5 text-xs font-semibold shadow-xl pointer-events-none"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [initialDraft] = useState<SavedProject | null>(() =>
    loadAutosaveDraft()
  );
  const [themeMode, setThemeMode] = useState<ThemeMode>(
    () => initialDraft?.ui?.themeMode ?? "dark"
  );

  useEffect(() => {
    document.documentElement.classList.toggle("dark", themeMode === "dark");
  }, [themeMode]);

  return (
    <ExpressiveThemeProvider
      mode={themeMode}
      toggleMode={() =>
        setThemeMode((m) => (m === "dark" ? "light" : "dark"))
      }
    >
      <SylvanWorldApp
        initialDraft={initialDraft}
        onSetThemeMode={setThemeMode}
      />
    </ExpressiveThemeProvider>
  );
}
