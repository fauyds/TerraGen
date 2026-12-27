import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  CloudFog,
  Compass,
  Focus,
  Globe,
  Moon,
  RefreshCw,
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
      worldStateRef.current,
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

  const scheduleEngineUpdate = useCallback(
    (
      nextState: WorldState,
      opts: {
        rebuildWorld?: boolean;
        rebuildTreeGeos?: boolean;
        updateLighting?: boolean;
        updateGraphics?: boolean;
        updateSelectionOutline?: boolean;
        updatePendingBiomePreview?: boolean;
      } = {},
      delay = 0
    ) => {
      if (rebuildTimerRef.current) {
        window.clearTimeout(rebuildTimerRef.current);
        rebuildTimerRef.current = null;
      }
      const run = () => {
        engineRef.current?.updateState(nextState, opts);
      };
      if (delay > 0) {
        rebuildTimerRef.current = window.setTimeout(run, delay);
      } else {
        run();
      }
    },
    []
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
          engine.updateState(next, { updateSelectionOutline: true });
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
          const next: WorldState = {
            ...prev,
            customPuddles: [...prev.customPuddles, { x, z }],
          };
          engine.updateState(next, { rebuildWorld: true });
          showToast(`Placed pool #${next.customPuddles.length}`);
          return next;
        });
      },
      onAppendBiomeStrokes: (circles: BrushCircle[]) => {
        setWorldState((prev) => {
          const next: WorldState = {
            ...prev,
            pendingBiomeStrokes: [...prev.pendingBiomeStrokes, ...circles],
          };
          engine.updateState(next, { updatePendingBiomePreview: true });
          return next;
        });
      },
      onCommitManualPath: (points: BrushPoint[]) => {
        setWorldState((prev) => {
          const id = `mpath_${Date.now()}_${prev.manualPaths.length}`;
          const next: WorldState = {
            ...prev,
            manualPaths: [
              ...prev.manualPaths,
              { id, points, width: prev.manualPathWidth },
            ],
          };
          engine.updateState(next, { rebuildWorld: true });
          showToast(`Added manual path #${next.manualPaths.length}`);
          return next;
        });
      },
      onCommitManualRiver: (points: BrushPoint[]) => {
        setWorldState((prev) => {
          const id = `mriver_${Date.now()}_${prev.manualRivers.length}`;
          const next: WorldState = {
            ...prev,
            manualRivers: [
              ...prev.manualRivers,
              {
                id,
                points,
                width: prev.riverWidth,
                depth: prev.riverDepth,
              },
            ],
          };
          engine.updateState(next, { rebuildWorld: true });
          showToast(`Carved contoured river #${next.manualRivers.length}`);
          return next;
        });
      },
      onCommitDrawnWater: (circles: BrushCircle[]) => {
        setWorldState((prev) => {
          const id = `dwater_${Date.now()}_${prev.drawnWaters.length}`;
          const next: WorldState = {
            ...prev,
            drawnWaters: [
              ...prev.drawnWaters,
              {
                id,
                kind: prev.surfaceBrushKind,
                circles,
                color: prev.waterBrushColor,
                depth: prev.waterBrushDepth,
              },
            ],
          };
          engine.updateState(next, { rebuildWorld: true });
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
            engine.updateState(next, { rebuildWorld: true });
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
            engine.updateState(next, { rebuildWorld: true });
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
            engine.updateState(next, { rebuildWorld: true });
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
          engine.updateState(next, { rebuildWorld: true });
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
          const next: WorldState = {
            ...prev,
            sculptStrokes: [
              ...prev.sculptStrokes,
              {
                id: `sculpt_${Date.now()}_${prev.sculptStrokes.length}`,
                op,
                strength,
                targetY,
                circles,
              },
            ],
          };
          engine.updateState(next, { rebuildWorld: true });
          showToast(`Applied terrain ${op} stroke`);
          return next;
        });
      },
      onCommitLandform: (circles: BrushCircle[]) => {
        setWorldState((prev) => {
          const kind = prev.landformKind;
          const next: WorldState = {
            ...prev,
            landformFeatures: [
              ...prev.landformFeatures,
              {
                id: `landform_${Date.now()}_${prev.landformFeatures.length}`,
                kind,
                height: prev.landformHeight,
                craterDepth: prev.landformCraterDepth,
                roughness: prev.landformRoughness,
                fillLevel: prev.landformFillLevel,
                circles,
              },
            ],
          };
          engine.updateState(next, { rebuildWorld: true });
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
  }, [initialDraft, scheduleAutosave, showToast]);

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

  // Keyboard shortcut 'H' for Zen / Cinema mode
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
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleUpdateState = useCallback(
    (
      patch: Partial<WorldState>,
      opts?: {
        rebuildWorld?: boolean;
        rebuildTreeGeos?: boolean;
        updateLighting?: boolean;
        updateGraphics?: boolean;
        updateSelectionOutline?: boolean;
        updatePendingBiomePreview?: boolean;
      }
    ) => {
      setWorldState((prev) => {
        const next = { ...prev, ...patch };
        const shouldDebounce = Boolean(
          (opts?.rebuildWorld || opts?.rebuildTreeGeos) && !opts?.updateGraphics
        );
        scheduleEngineUpdate(next, opts ?? {}, shouldDebounce ? 90 : 0);
        return next;
      });
    },
    [scheduleEngineUpdate]
  );

  const handleTransformDrawnBiome = useCallback(() => {
    setWorldState((prev) => {
      if (prev.pendingBiomeStrokes.length === 0) return prev;
      const target = prev.drawnBiomeTarget;
      const next: WorldState = {
        ...prev,
        pendingBiomeStrokes: [],
        drawnBiomeRegions: [
          ...prev.drawnBiomeRegions,
          {
            id: `dbiome_${Date.now()}_${prev.drawnBiomeRegions.length}`,
            biome: target,
            circles: prev.pendingBiomeStrokes,
          },
        ],
      };
      scheduleEngineUpdate(
        next,
        { rebuildWorld: true, updatePendingBiomePreview: true },
        0
      );
      showToast(`Transformed drawn region into ${BIOME_PRESETS[target].name}`);
      return next;
    });
  }, [scheduleEngineUpdate, showToast]);

  const handleClearPendingBiome = useCallback(() => {
    setWorldState((prev) => {
      if (prev.pendingBiomeStrokes.length === 0) return prev;
      const next = { ...prev, pendingBiomeStrokes: [] };
      scheduleEngineUpdate(next, { updatePendingBiomePreview: true }, 0);
      return next;
    });
  }, [scheduleEngineUpdate]);

  const handleResetDrawnBiomes = useCallback(() => {
    setWorldState((prev) => {
      const next = {
        ...prev,
        pendingBiomeStrokes: [],
        drawnBiomeRegions: [],
      };
      scheduleEngineUpdate(
        next,
        { rebuildWorld: true, updatePendingBiomePreview: true },
        0
      );
      showToast("Reset all drawn biome regions");
      return next;
    });
  }, [scheduleEngineUpdate, showToast]);

  const handleUndoManualPath = useCallback(() => {
    setWorldState((prev) => {
      if (prev.manualPaths.length === 0) return prev;
      const next = {
        ...prev,
        manualPaths: prev.manualPaths.slice(0, -1),
      };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      return next;
    });
  }, [scheduleEngineUpdate]);

  const handleClearManualPaths = useCallback(() => {
    setWorldState((prev) => {
      if (prev.manualPaths.length === 0) return prev;
      const next = { ...prev, manualPaths: [] };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      showToast("Cleared manual drawn paths");
      return next;
    });
  }, [scheduleEngineUpdate, showToast]);

  const handleUndoManualRiver = useCallback(() => {
    setWorldState((prev) => {
      if (prev.manualRivers.length === 0) return prev;
      const next = {
        ...prev,
        manualRivers: prev.manualRivers.slice(0, -1),
      };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      return next;
    });
  }, [scheduleEngineUpdate]);

  const handleClearManualRivers = useCallback(() => {
    setWorldState((prev) => {
      if (prev.manualRivers.length === 0) return prev;
      const next = { ...prev, manualRivers: [] };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      showToast("Cleared drawn rivers");
      return next;
    });
  }, [scheduleEngineUpdate, showToast]);

  const handleUndoDrawnWater = useCallback(() => {
    setWorldState((prev) => {
      if (prev.drawnWaters.length === 0) return prev;
      const next = {
        ...prev,
        drawnWaters: prev.drawnWaters.slice(0, -1),
      };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      return next;
    });
  }, [scheduleEngineUpdate]);

  const handleClearDrawnWaters = useCallback(() => {
    setWorldState((prev) => {
      if (prev.drawnWaters.length === 0) return prev;
      const next = { ...prev, drawnWaters: [] };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      showToast("Cleared painted water, ice & mud surfaces");
      return next;
    });
  }, [scheduleEngineUpdate, showToast]);

  const handleUndoObjectBrush = useCallback(() => {
    setWorldState((prev) => {
      const next = {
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
      };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      return next;
    });
  }, [scheduleEngineUpdate]);

  const handleResetObjectBrush = useCallback(() => {
    setWorldState((prev) => {
      const next: WorldState = {
        ...prev,
        manualTrees: [],
        manualStones: [],
        customPuddles: [],
        removedObjects: [],
      };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      showToast("Reset placed & erased ponds, trees, and stones");
      return next;
    });
  }, [scheduleEngineUpdate, showToast]);

  const handleUndoSculptStroke = useCallback(() => {
    setWorldState((prev) => {
      if (prev.sculptStrokes.length === 0) return prev;
      const next = {
        ...prev,
        sculptStrokes: prev.sculptStrokes.slice(0, -1),
      };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      return next;
    });
  }, [scheduleEngineUpdate]);

  const handleResetSculptStrokes = useCallback(() => {
    setWorldState((prev) => {
      if (prev.sculptStrokes.length === 0) return prev;
      const next = { ...prev, sculptStrokes: [] };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      showToast("Reset terrain sculpting strokes");
      return next;
    });
  }, [scheduleEngineUpdate, showToast]);

  const handleUndoLandform = useCallback(() => {
    setWorldState((prev) => {
      if (prev.landformFeatures.length === 0) return prev;
      const next = {
        ...prev,
        landformFeatures: prev.landformFeatures.slice(0, -1),
      };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      return next;
    });
  }, [scheduleEngineUpdate]);

  const handleClearLandforms = useCallback(() => {
    setWorldState((prev) => {
      if (prev.landformFeatures.length === 0) return prev;
      const next = { ...prev, landformFeatures: [] };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      showToast("Cleared drawn mountains & volcanoes");
      return next;
    });
  }, [scheduleEngineUpdate, showToast]);

  const handleSaveProject = useCallback(
    (name: string) => {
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
    [flushAutosave, showToast]
  );

  const handleLoadProject = useCallback(
    async (proj: SavedProject) => {
      const cam = proj.camera;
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
    [showToast]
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
      setWorldState((prev) => {
        if (!prev.zones[key]) return prev;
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
        const next: WorldState = {
          ...prev,
          selectedZone: nextPrimary,
          selectedZones: nextList,
        };
        scheduleEngineUpdate(next, { updateSelectionOutline: true }, 0);
        return next;
      });
    },
    [scheduleEngineUpdate]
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
      setWorldState((prev) => {
        if (prev.zones[key]) return prev;
        const biome = getDefaultBiomeForCoord(gx, gz);
        const nextZones = {
          ...prev.zones,
          [key]: { gx, gz, biome },
        };
        const next: WorldState = {
          ...prev,
          zones: nextZones,
          selectedZone: key,
          selectedZones: [key],
        };
        scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
        showToast(
          `Expanded zone (${gx}, ${gz}) with ${BIOME_PRESETS[biome].name}`
        );
        return next;
      });
    },
    [scheduleEngineUpdate, showToast]
  );

  const handleCollapseZone = useCallback(
    (key: ZoneKey) => {
      if (key === "0,0") return;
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
        const next: WorldState = {
          ...prev,
          zones: nextZones,
          selectedZone: nextSelectedList.includes(nextSelected)
            ? nextSelected
            : nextSelectedList[0],
          selectedZones: nextSelectedList,
        };
        scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
        return next;
      });
    },
    [scheduleEngineUpdate]
  );

  const handleAssignBiome = useCallback(
    (zoneKey: ZoneKey, biome: BiomeId) => {
      setWorldState((prev) => {
        const existing = prev.zones[zoneKey];
        if (!existing || existing.biome === biome) return prev;
        const next: WorldState = {
          ...prev,
          zones: {
            ...prev.zones,
            [zoneKey]: { ...existing, biome },
          },
        };
        scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
        showToast(`Zone updated to ${BIOME_PRESETS[biome].name}`);
        return next;
      });
    },
    [scheduleEngineUpdate, showToast]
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
        const next: WorldState = {
          ...prev,
          zones: nextZones,
        };
        scheduleEngineUpdate(next, { rebuildWorld: true }, 90);
        return next;
      });
    },
    [scheduleEngineUpdate]
  );

  const handleResetZoneTerrain = useCallback(
    (zoneKeys: ZoneKey | ZoneKey[]) => {
      const keys = Array.isArray(zoneKeys) ? zoneKeys : [zoneKeys];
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
        const next: WorldState = {
          ...prev,
          zones: nextZones,
        };
        scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
        showToast(
          resetCount === 1
            ? `Restored defaults for chunk ${keys[0]}`
            : `Restored defaults for ${resetCount} chunks`
        );
        return next;
      });
    },
    [scheduleEngineUpdate, showToast]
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
        const next: WorldState = {
          ...prev,
          zones: nextZones,
          selectedZone: nextSelectedList.includes(nextSelected)
            ? nextSelected
            : nextSelectedList[0],
          selectedZones: nextSelectedList,
        };
        scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
        window.setTimeout(() => {
          engineRef.current?.setCameraPreset("overview", false);
          setCameraPreset("overview");
        }, 40);
        showToast(`Expanded world to ${preset} zone grid`);
        return next;
      });
    },
    [scheduleEngineUpdate, showToast]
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
      const next: WorldState = { ...prev, zones: nextZones };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      showToast("Mixed biomes across active zones");
      return next;
    });
  }, [scheduleEngineUpdate, showToast]);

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
    setWorldState((prev) => {
      const next = {
        ...prev,
        seed: nextSeed,
        removedAutoPaths: [],
        removedAutoRivers: [],
      };
      scheduleEngineUpdate(next, { rebuildWorld: true }, 0);
      return next;
    });
    showToast(`Regenerated world (Seed #${nextSeed})`);
  }, [scheduleEngineUpdate, showToast]);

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
  }, [exportQuality, showToast]);

  const handleExportFBX = useCallback(async () => {
    if (!engineRef.current) return;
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
  }, [exportQuality, showToast]);

  const handleExportMat = useCallback(async () => {
    if (!engineRef.current) return;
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
  }, [exportQuality, showToast]);

  const handleExportZip = useCallback(async () => {
    if (!engineRef.current) return;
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
  }, [exportQuality, showToast]);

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
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold shadow-lg cursor-pointer transition-colors hover:opacity-90"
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
            className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold shadow-lg whitespace-nowrap shrink-0 cursor-pointer transition-transform duration-150 active:scale-[0.98] hover:opacity-92"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Regenerate</span>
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
          className="fixed top-16 left-1/2 -translate-x-1/2 z-30 rounded-full px-4 py-1.5 text-xs font-semibold shadow-xl pointer-events-none"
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
