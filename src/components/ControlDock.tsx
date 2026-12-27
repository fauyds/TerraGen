import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Box,
  Brush,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CloudFog,
  Compass,
  Crosshair,
  Download,
  Droplets,
  Eraser,
  Flame,
  Focus,
  FolderOpen,
  Globe,
  Grid2x2,
  Hexagon,
  ImagePlus,
  Layers,
  LayoutGrid,
  Lock,
  MapPin,
  Minus,
  Moon,
  Mountain,
  Move,
  Package,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Plus,
  RefreshCw,
  RotateCcw,
  Route,
  Save,
  Settings,
  Shapes,
  Shuffle,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Sprout,
  Sun,
  Trash2,
  TreePine,
  Trees,
  Undo2,
  Unlock,
  Upload,
  Waves,
  X,
} from "lucide-react";
import {
  ALL_ZONE_COORDS,
  BIOME_LIST,
  BIOME_PRESETS,
  LIGHTING_CONFIGS,
  MATERIAL_STYLE_PRESETS,
  STONE_TYPE_LIST,
} from "../data/biomes";
import { isTauriRuntime, pickJsonProjectFile } from "../utils/fileIO";
import { getZoneTerrainSegments } from "../engine/geometry";
import {
  AutoPuddleInfo,
  BiomeId,
  CameraPresetId,
  DockPosition,
  DockTabId,
  ExportTextureQualitySettings,
  ExportTextureResolution,
  GraphicsQuality,
  GridPresetId,
  LandformKind,
  LightingPresetId,
  ObjectBrushAction,
  ObjectBrushTarget,
  PuddleMode,
  RemoverTarget,
  SavedProject,
  SculptOp,
  StoneBrushChoice,
  StylePresetId,
  SurfacePaintKind,
  TerrainBrushMode,
  TextureTargetId,
  TreeSpeciesChoice,
  WorldState,
  ZoneConfig,
  ZoneGridCoord,
  ZoneKey,
} from "../types/world";
import {
  SegmentedSelector,
  ThemeMode,
  useExpressiveTheme,
} from "./ExpressiveTheme";
import { ZoneGridMap } from "./ZoneGridMap";

export type DockTab = DockTabId;

const WATER_COLOR_SWATCHES = [
  { label: "Alpine Teal", hex: "#2e7b8c" },
  { label: "Lagoon", hex: "#22a6b3" },
  { label: "Forest Pond", hex: "#2f5d50" },
  { label: "Murky Bog", hex: "#435c31" },
  { label: "Glacial Blue", hex: "#68b5d8" },
  { label: "Volcanic Ember", hex: "#d94e14" },
];

interface ControlDockProps {
  state: WorldState;
  savedProjects: SavedProject[];
  collapsed: boolean;
  activeTab: DockTab;
  dockPosition: DockPosition;
  iconsOnly: boolean;
  cameraPreset: CameraPresetId;
  terrainScope: "global" | "chunk";
  multiChunkSelect: boolean;
  matTarget: TextureTargetId;
  matStyle: StylePresetId;
  matKeywords: string;
  hasPendingChanges: boolean;
  pendingChangeCount: number;
  onApplyChanges: () => void;
  onDiscardChanges: () => void;
  onToggleKeepElementsInPlace: () => void;
  onTabChange: (tab: DockTab) => void;
  onDockPositionChange: (pos: DockPosition) => void;
  onToggleIconsOnly: () => void;
  onCameraPreset: (preset: CameraPresetId) => void;
  onRegenerate: () => void;
  onTerrainScopeChange: (scope: "global" | "chunk") => void;
  onToggleMultiChunkSelect: () => void;
  onMatTargetChange: (target: TextureTargetId) => void;
  onMatStyleChange: (style: StylePresetId) => void;
  onMatKeywordsChange: (keywords: string) => void;
  onToggleCollapse: () => void;
  onUpdateState: (
    patch: Partial<WorldState>,
    opts?: {
      rebuildWorld?: boolean;
      rebuildTreeGeos?: boolean;
      updateLighting?: boolean;
      updateGraphics?: boolean;
      updateSelectionOutline?: boolean;
      updatePendingBiomePreview?: boolean;
    }
  ) => void;
  onSelectZone: (key: ZoneKey, additive?: boolean) => void;
  onToggleExpandZone: (gx: ZoneGridCoord, gz: ZoneGridCoord) => void;
  onCollapseZone: (key: ZoneKey) => void;
  onAssignBiome: (zoneKey: ZoneKey, biome: BiomeId) => void;
  onUpdateZoneTerrain: (
    zoneKeys: ZoneKey | ZoneKey[],
    patch: Partial<
      Pick<
        ZoneConfig,
        | "terrainRelief"
        | "groundDetail"
        | "pathCount"
        | "mudCoverage"
        | "puddleDepth"
        | "puddleDepthMin"
        | "puddleDepthMax"
        | "puddleWidthScale"
      >
    >
  ) => void;
  onResetZoneTerrain: (zoneKeys: ZoneKey | ZoneKey[]) => void;
  onApplyGridPreset: (preset: GridPresetId) => void;
  onRandomizeBiomes: () => void;
  autoPuddles: AutoPuddleInfo[];
  onHighlightPuddle: (
    target: { x: number; z: number; width: number } | null
  ) => void;
  onFocusPuddle: (x: number, z: number, width: number) => void;
  onFocusZone: (key: ZoneKey) => void;
  onTransformDrawnBiome: () => void;
  onClearPendingBiome: () => void;
  onResetDrawnBiomes: () => void;
  onApplyPendingPaths: () => void;
  onClearPendingPaths: () => void;
  onUndoManualPath: () => void;
  onClearManualPaths: () => void;
  onApplyPendingRivers: () => void;
  onClearPendingRivers: () => void;
  onUndoManualRiver: () => void;
  onClearManualRivers: () => void;
  onApplyPendingWaters: () => void;
  onClearPendingWaters: () => void;
  onUndoDrawnWater: () => void;
  onClearDrawnWaters: () => void;
  onApplyPendingPuddles: () => void;
  onClearPendingPuddles: () => void;
  onApplyPendingRemovals: () => void;
  onUndoPendingRemoval: () => void;
  onClearPendingRemovals: () => void;
  onRestoreRemovedTarget: (target: RemoverTarget) => void;
  onUndoObjectBrush: () => void;
  onResetObjectBrush: () => void;
  onUndoLandform: () => void;
  onClearLandforms: () => void;
  onGenerateMountains: (zoneKeys?: ZoneKey[]) => void;
  onClearMountains: () => void;
  onUndoSculptStroke: () => void;
  onResetSculptStrokes: () => void;
  onSaveProject: (name: string) => void;
  onLoadProject: (project: SavedProject) => void;
  onDeleteProject: (id: string) => void;
  onExportProjectJson: (name: string) => void;
  onImportProjectJson: (file: File) => void;
  onApplyMaterialStyle: (
    target: TextureTargetId,
    presetId: StylePresetId,
    keywords: string
  ) => void;
  onUploadTexture: (target: TextureTargetId, file: File) => void;
  onResetMaterials: () => void;
  onExportGLB: () => void;
  onExportFBX: () => void;
  onExportMat: () => void;
  onExportZip: () => void;
  exportQuality: ExportTextureQualitySettings;
  onExportQualityChange: (next: ExportTextureQualitySettings) => void;
}

interface SliderRowProps {
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (val: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  valueLabel,
  min,
  max,
  step,
  value,
  onChange,
}) => {
  const { colors } = useExpressiveTheme();
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));

  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <div className="flex items-center justify-between gap-2 text-[11px] min-w-0">
        <span style={{ color: colors.textSecondary }} className="font-medium truncate">
          {label}
        </span>
        <span
          style={{ color: colors.textPrimary }}
          className="font-mono-tabular font-semibold shrink-0"
        >
          {valueLabel}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="expressive-slider"
        style={
          {
            "--slider-thumb": colors.buttonPrimary,
            "--slider-thumb-border": colors.appBackground,
            background: `linear-gradient(to right, ${colors.buttonPrimary} 0%, ${colors.buttonPrimary} ${pct}%, ${colors.nestedElementSurface} ${pct}%, ${colors.nestedElementSurface} 100%)`,
          } as React.CSSProperties
        }
      />
    </div>
  );
};

export const ControlDock: React.FC<ControlDockProps> = ({
  state,
  savedProjects,
  collapsed,
  activeTab,
  dockPosition,
  iconsOnly,
  cameraPreset,
  terrainScope,
  multiChunkSelect,
  matTarget,
  matStyle,
  matKeywords,
  hasPendingChanges,
  pendingChangeCount,
  onApplyChanges,
  onDiscardChanges,
  onToggleKeepElementsInPlace,
  onTabChange,
  onDockPositionChange,
  onToggleIconsOnly,
  onCameraPreset,
  onRegenerate,
  onTerrainScopeChange,
  onToggleMultiChunkSelect,
  onMatTargetChange,
  onMatStyleChange,
  onMatKeywordsChange,
  onToggleCollapse,
  onUpdateState,
  onSelectZone,
  onToggleExpandZone,
  onCollapseZone,
  onAssignBiome,
  onUpdateZoneTerrain,
  onResetZoneTerrain,
  onApplyGridPreset,
  onRandomizeBiomes,
  autoPuddles,
  onHighlightPuddle,
  onFocusPuddle,
  onFocusZone,
  onTransformDrawnBiome,
  onClearPendingBiome,
  onResetDrawnBiomes,
  onApplyPendingPaths,
  onClearPendingPaths,
  onUndoManualPath,
  onClearManualPaths,
  onApplyPendingRivers,
  onClearPendingRivers,
  onUndoManualRiver,
  onClearManualRivers,
  onApplyPendingWaters,
  onClearPendingWaters,
  onUndoDrawnWater,
  onClearDrawnWaters,
  onApplyPendingPuddles,
  onClearPendingPuddles,
  onApplyPendingRemovals,
  onUndoPendingRemoval,
  onClearPendingRemovals,
  onRestoreRemovedTarget,
  onUndoObjectBrush,
  onResetObjectBrush,
  onUndoLandform,
  onClearLandforms,
  onGenerateMountains,
  onClearMountains,
  onUndoSculptStroke,
  onResetSculptStrokes,
  onSaveProject,
  onLoadProject,
  onDeleteProject,
  onExportProjectJson,
  onImportProjectJson,
  onApplyMaterialStyle,
  onUploadTexture,
  onResetMaterials,
  onExportGLB,
  onExportFBX,
  onExportMat,
  onExportZip,
  exportQuality,
  onExportQualityChange,
}) => {
  const { mode, colors, toggleMode } = useExpressiveTheme();
  const [projectName, setProjectName] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const mobileTabRefs = useRef<Partial<Record<DockTab, HTMLButtonElement | null>>>({});
  const sheetTouchStartYRef = useRef<number | null>(null);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 767px)").matches
      : false
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const handleChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, []);

  useEffect(() => {
    if (!isMobile) return;
    const btn = mobileTabRefs.current[activeTab];
    if (btn) {
      btn.scrollIntoView({
        behavior: "smooth",
        inline: "center",
        block: "nearest",
      });
    }
  }, [activeTab, isMobile]);

  const selectedZoneCfg = state.zones[state.selectedZone] ?? state.zones["0,0"];
  const selectedCoord =
    ALL_ZONE_COORDS.find((c) => c.key === state.selectedZone) ??
    ALL_ZONE_COORDS.find((c) => c.key === "0,0") ??
    ALL_ZONE_COORDS[0];
  const selectedBiome = BIOME_PRESETS[selectedZoneCfg?.biome ?? "sylvan"];
  const validSelectedKeys = (
    state.selectedZones && state.selectedZones.length > 0
      ? state.selectedZones
      : [state.selectedZone]
  ).filter((k) => Boolean(state.zones[k]));
  const targetChunkKeys =
    validSelectedKeys.length > 0 ? validSelectedKeys : [selectedCoord.key];
  const targetZoneConfigs = targetChunkKeys
    .map((k) => state.zones[k])
    .filter((z): z is ZoneConfig => Boolean(z));
  const primaryChunkCfg =
    targetZoneConfigs[targetZoneConfigs.length - 1] ?? selectedZoneCfg;
  const hasChunkTerrainOverrides = targetZoneConfigs.some(
    (cfg) =>
      cfg.terrainRelief !== undefined ||
      cfg.groundDetail !== undefined ||
      cfg.pathCount !== undefined ||
      cfg.mudCoverage !== undefined ||
      cfg.puddleDepth !== undefined ||
      cfg.puddleDepthMin !== undefined ||
      cfg.puddleDepthMax !== undefined ||
      cfg.puddleWidthScale !== undefined
  );
  const isChunkScope =
    terrainScope === "chunk" && targetZoneConfigs.length > 0;
  const effRelief = isChunkScope
    ? primaryChunkCfg?.terrainRelief ?? state.terrainRelief
    : state.terrainRelief;
  const effDetail = isChunkScope
    ? primaryChunkCfg?.groundDetail ?? state.groundDetail
    : state.groundDetail;
  const effPathCount = isChunkScope
    ? primaryChunkCfg?.pathCount ?? state.pathCount
    : state.pathCount;
  const effMudCoverage = isChunkScope
    ? primaryChunkCfg?.mudCoverage ?? state.mudCoverage
    : state.mudCoverage;
  const effPuddleDepthMin = isChunkScope
    ? primaryChunkCfg?.puddleDepthMin ??
      (primaryChunkCfg?.puddleDepth !== undefined
        ? Number(Math.max(0.05, primaryChunkCfg.puddleDepth * 0.7).toFixed(2))
        : state.puddleDepthMin)
    : state.puddleDepthMin;
  const effPuddleDepthMax = isChunkScope
    ? primaryChunkCfg?.puddleDepthMax ??
      (primaryChunkCfg?.puddleDepth !== undefined
        ? Number(Math.min(12.0, primaryChunkCfg.puddleDepth * 1.3).toFixed(2))
        : state.puddleDepthMax)
    : state.puddleDepthMax;

  const removedAutoPaths = state.removedAutoPaths ?? [];
  const removedAutoRivers = state.removedAutoRivers ?? [];
  const autoPathSlots = Array.from({ length: state.pathCount }, (_, i) => i);
  const autoRiverSlots = Array.from({ length: state.riverCount }, (_, i) => i);
  const activeAutoPathCount = autoPathSlots.filter(
    (i) => !removedAutoPaths.includes(i)
  ).length;
  const activeAutoRiverCount = autoRiverSlots.filter(
    (i) => !removedAutoRivers.includes(i)
  ).length;
  const hasRemovedAutoPathsInRange = activeAutoPathCount < state.pathCount;
  const hasRemovedAutoRiversInRange = activeAutoRiverCount < state.riverCount;

  const toggleAutoPath = (idx: number) => {
    const next = removedAutoPaths.includes(idx)
      ? removedAutoPaths.filter((n) => n !== idx)
      : [...removedAutoPaths, idx].sort((a, b) => a - b);
    onUpdateState({ removedAutoPaths: next }, { rebuildWorld: true });
  };

  const toggleAutoRiver = (idx: number) => {
    const next = removedAutoRivers.includes(idx)
      ? removedAutoRivers.filter((n) => n !== idx)
      : [...removedAutoRivers, idx].sort((a, b) => a - b);
    onUpdateState({ removedAutoRivers: next }, { rebuildWorld: true });
  };

  const isSideRail =
    !isMobile && (dockPosition === "left" || dockPosition === "right");
  const isSideDock = isSideRail || isMobile;

  const twoColGrid = isSideDock
    ? "grid grid-cols-1 gap-[4px]"
    : "grid grid-cols-1 md:grid-cols-12 gap-[4px]";
  const cardLeft = (span: string) =>
    isSideDock
      ? "rounded-t-[16px] rounded-b-[4px]"
      : `${span} rounded-t-[16px] rounded-b-[4px] md:rounded-tl-[16px] md:rounded-bl-[16px] md:rounded-tr-[4px] md:rounded-br-[4px]`;
  const cardRight = (span: string) =>
    isSideDock
      ? "rounded-t-[4px] rounded-b-[16px]"
      : `${span} rounded-t-[4px] rounded-b-[16px] md:rounded-tr-[16px] md:rounded-br-[16px] md:rounded-tl-[4px] md:rounded-bl-[4px]`;
  const cardMiddle = (span: string) =>
    isSideDock ? "rounded-[4px]" : `${span} rounded-[4px]`;
  const cardBottomLeft = (span: string) =>
    isSideDock
      ? "rounded-[4px]"
      : `${span} rounded-[4px] md:rounded-tl-[4px] md:rounded-tr-[4px] md:rounded-bl-[16px] md:rounded-br-[4px]`;
  const cardBottomRight = (span: string) =>
    isSideDock
      ? "rounded-t-[4px] rounded-b-[16px]"
      : `${span} rounded-t-[4px] rounded-b-[16px] md:rounded-tl-[4px] md:rounded-tr-[4px] md:rounded-bl-[4px] md:rounded-br-[16px]`;

  const collapseLabel = collapsed ? "Show Controls" : "Hide Controls";
  const collapseIcon =
    dockPosition === "bottom" ? (
      collapsed ? (
        <ChevronUp className="w-3.5 h-3.5" />
      ) : (
        <ChevronDown className="w-3.5 h-3.5" />
      )
    ) : dockPosition === "left" ? (
      collapsed ? (
        <ChevronRight className="w-3.5 h-3.5" />
      ) : (
        <ChevronLeft className="w-3.5 h-3.5" />
      )
    ) : collapsed ? (
      <ChevronLeft className="w-3.5 h-3.5" />
    ) : (
      <ChevronRight className="w-3.5 h-3.5" />
    );

  const tabOptions: Array<{
    value: DockTab;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      value: "zones",
      label: "Zones",
      icon: <LayoutGrid className="w-3.5 h-3.5" />,
    },
    {
      value: "draw",
      label: "Draw & Sculpt",
      icon: <Brush className="w-3.5 h-3.5" />,
    },
    {
      value: "terrain",
      label: "Terrain & Pools",
      icon: <Mountain className="w-3.5 h-3.5" />,
    },
    {
      value: "trees",
      label: "Trees",
      icon: <Trees className="w-3.5 h-3.5" />,
    },
    {
      value: "atmosphere",
      label: "Atmosphere",
      icon: <Sun className="w-3.5 h-3.5" />,
    },
    {
      value: "materials",
      label: "Save & Export",
      icon: <Save className="w-3.5 h-3.5" />,
    },
    {
      value: "settings",
      label: "Settings",
      icon: <Settings className="w-3.5 h-3.5" />,
    },
  ];

  const sideVerticalDir: "left" | "right" | false =
    isSideRail && !iconsOnly
      ? dockPosition === "right"
        ? "right"
        : "left"
      : false;

  const collapseIconButton = (
    <button
      type="button"
      onClick={onToggleCollapse}
      title={collapseLabel}
      aria-label={collapseLabel}
      style={{
        backgroundColor: collapsed ? colors.appBackground : colors.cardSurface,
        color: colors.textPrimary,
        border: collapsed ? `1px solid ${colors.hairline}` : "none",
      }}
      className={`${
        collapsed ? "w-8 h-8 shadow-lg" : "w-7 h-7"
      } p-0 inline-flex items-center justify-center rounded-full cursor-pointer transition-transform duration-150 hover:scale-105 shrink-0`}
    >
      {collapseIcon}
    </button>
  );

  const optionsContent = (
    <>
        {/* Tab 1: Expandable Zone Grid & Universal Biomes */}
        {activeTab === "zones" && (
          <div className={twoColGrid}>
            {/* Left Grouped Card: 8x8 Interactive Zone Map */}
            <div
              style={{ backgroundColor: colors.cardSurface }}
              className={`${cardLeft("md:col-span-5")} p-3.5`}
            >
              <ZoneGridMap
                zones={state.zones}
                selectedZone={state.selectedZone}
                onSelectZone={onSelectZone}
                onToggleExpandZone={onToggleExpandZone}
                onApplyGridPreset={onApplyGridPreset}
                onRandomizeBiomes={onRandomizeBiomes}
              />
            </div>

            {/* Right Grouped Card: Universal Biome Preset Picker */}
            <div
              style={{ backgroundColor: colors.cardSurface }}
              className={`${cardRight("md:col-span-7")} p-3.5 flex flex-col justify-between gap-2.5`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div
                    className="text-xs font-semibold flex items-center gap-2"
                    style={{ color: colors.textPrimary }}
                  >
                    <span>
                      {selectedCoord.compass} Zone ({selectedCoord.gx}, {selectedCoord.gz})
                    </span>
                  </div>
                  <p
                    className={`text-[11px] mt-0.5 ${isSideDock ? "leading-snug" : "truncate"}`}
                    style={{ color: colors.textSecondary }}
                  >
                    {selectedBiome.description}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {state.selectedZone !== "0,0" && (
                    <button
                      type="button"
                      title="Remove zone"
                      aria-label="Remove zone"
                      onClick={() => onCollapseZone(state.selectedZone)}
                      style={{
                        backgroundColor: colors.nestedElementSurface,
                        color: colors.textSecondary,
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap cursor-pointer hover:opacity-90"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Remove</span>
                    </button>
                  )}
                  <button
                    type="button"
                    title="Chunk Terrain"
                    aria-label="Chunk Terrain"
                    onClick={() => {
                      onTerrainScopeChange("chunk");
                      onTabChange("terrain");
                    }}
                    style={{
                      backgroundColor: hasChunkTerrainOverrides
                        ? colors.buttonPrimary
                        : colors.nestedElementSurface,
                      color: hasChunkTerrainOverrides
                        ? colors.buttonPrimaryText
                        : colors.textPrimary,
                    }}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:opacity-90"
                  >
                    <Mountain className="w-3 h-3" />
                    <span>Chunk Terrain</span>
                  </button>
                  <button
                    type="button"
                    title="Focus Zone"
                    aria-label="Focus Zone"
                    onClick={() => onFocusZone(state.selectedZone)}
                    style={{
                      backgroundColor: colors.buttonTertiarySubtle,
                      color: colors.buttonTertiaryText,
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:opacity-90"
                  >
                    <Crosshair className="w-3 h-3" />
                    <span>Focus Zone</span>
                  </button>
                </div>
              </div>

              {/* Universal Biome Presets (3×3 balanced grid for 9 biomes) */}
              <div className="grid grid-cols-3 gap-[4px]">
                {BIOME_LIST.map((biome, idx) => {
                  const isActive = selectedBiome.id === biome.id;
                  const cornerClass =
                    idx === 0
                      ? "rounded-tl-[14px] rounded-tr-[4px] rounded-bl-[4px] rounded-br-[4px]"
                      : idx === 2
                      ? "rounded-tr-[14px] rounded-tl-[4px] rounded-bl-[4px] rounded-br-[4px]"
                      : idx === 6
                      ? "rounded-bl-[14px] rounded-tl-[4px] rounded-tr-[4px] rounded-br-[4px]"
                      : idx === 8
                      ? "rounded-br-[14px] rounded-tl-[4px] rounded-tr-[4px] rounded-bl-[4px]"
                      : "rounded-[4px]";

                  return (
                      <button
                      key={biome.id}
                      type="button"
                      title={biome.name}
                      aria-label={biome.name}
                      onClick={() => onAssignBiome(state.selectedZone, biome.id)}
                      style={{
                        backgroundColor: isActive
                          ? colors.buttonPrimary
                          : colors.nestedElementSurface,
                        color: isActive
                          ? colors.buttonPrimaryText
                          : colors.textPrimary,
                      }}
                      className={`${cornerClass} ${
                        isSideDock ? "p-2" : "p-2.5"
                      } text-left flex flex-col gap-1.5 cursor-pointer transition-all duration-150 hover:opacity-92 min-w-0`}
                    >
                      <div className="flex items-center gap-1">
                        <span
                          className="h-2 flex-1 rounded-full"
                          style={{ backgroundColor: biome.swatch }}
                        />
                        <span
                          className="h-2 w-4 rounded-full"
                          style={{ backgroundColor: biome.accentSwatch }}
                        />
                      </div>
                      <span className="text-[11px] font-semibold leading-none truncate">
                        {biome.shortName}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div
                className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]"
                style={{ color: colors.textSecondary }}
              >
                <span style={{ color: colors.textPrimary }} className="font-medium">
                  {selectedBiome.assetSummary}
                </span>
                <span aria-hidden="true">·</span>
                <span>Pool: {selectedBiome.puddleLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  Relief {Math.round(selectedBiome.reliefMult * 100)}%
                </span>
                {hasChunkTerrainOverrides && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span style={{ color: colors.textPrimary }} className="font-semibold">
                      Custom chunk overrides active
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Interactive 3D Drawing, Object Brushes & Terrain Sculpting */}
        {activeTab === "draw" && (
          <div className="flex flex-col gap-[4px]">
            {/* Top Grouped Card: Brush Mode Selector */}
            <div
              style={{ backgroundColor: colors.cardSurface }}
              className="rounded-t-[16px] rounded-b-[4px] p-3 flex flex-wrap items-center justify-between gap-2"
            >
              <SegmentedSelector<TerrainBrushMode>
                ariaLabel="Terrain drawing and sculpting tool"
                insideCard
                compact
                scrollable={isMobile}
                value={state.brushMode}
                onChange={(brushMode) => onUpdateState({ brushMode })}
                options={[
                  {
                    value: "orbit",
                    label: "Orbit",
                    icon: <Move className="w-3 h-3" />,
                  },
                  {
                    value: "biome",
                    label: "Biome",
                    icon: <Brush className="w-3 h-3" />,
                  },
                  {
                    value: "path",
                    label: "Path",
                    icon: <Route className="w-3 h-3" />,
                  },
                  {
                    value: "river",
                    label: "River",
                    icon: <Waves className="w-3 h-3" />,
                  },
                  {
                    value: "water",
                    label: "Water/Ice/Mud",
                    icon: <Droplets className="w-3 h-3" />,
                  },
                  {
                    value: "objects",
                    label: "Ponds/Trees/Stones",
                    icon: <Trees className="w-3 h-3" />,
                  },
                  {
                    value: "landform",
                    label: "Landforms",
                    icon: <Mountain className="w-3 h-3" />,
                  },
                  {
                    value: "sculpt",
                    label: "Sculpt",
                    icon: <SlidersHorizontal className="w-3 h-3" />,
                  },
                  {
                    value: "remover",
                    label: "Remover",
                    icon: <Eraser className="w-3 h-3" />,
                  },
                ]}
              />

              <span
                className="text-[11px] hidden xl:inline"
                style={{ color: colors.textSecondary }}
              >
                {state.brushMode === "orbit"
                  ? "Pick a brush to paint, sculpt, or erase on the 3D terrain"
                  : "Left-drag to sketch · Click Apply to commit · Right-drag to orbit"}
              </span>
            </div>

            {/* Bottom Grouped Cards: Tool-Specific Controls */}
            {state.brushMode === "orbit" && (
              <div className={twoColGrid}>
                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomLeft("md:col-span-8")} p-3 grid ${
                    isSideDock ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4"
                  } gap-[4px]`}
                >
                  {(
                    [
                      {
                        mode: "biome" as const,
                        title: "Draw Biome",
                        sub: `${state.drawnBiomeRegions.length} applied`,
                        icon: <Brush className="w-3.5 h-3.5" />,
                      },
                      {
                        mode: "path" as const,
                        title: "Draw Path",
                        sub: `${activeAutoPathCount} auto · ${state.manualPaths.length} drawn${
                          state.pendingManualPaths.length > 0
                            ? ` (+${state.pendingManualPaths.length})`
                            : ""
                        }`,
                        icon: <Route className="w-3.5 h-3.5" />,
                      },
                      {
                        mode: "river" as const,
                        title: "Draw River",
                        sub: `${activeAutoRiverCount} auto · ${state.manualRivers.length} drawn${
                          state.pendingManualRivers.length > 0
                            ? ` (+${state.pendingManualRivers.length})`
                            : ""
                        }`,
                        icon: <Waves className="w-3.5 h-3.5" />,
                      },
                      {
                        mode: "water" as const,
                        title: "Water / Ice / Mud",
                        sub: `${state.drawnWaters.length} painted${
                          state.pendingDrawnWaters.length > 0
                            ? ` (+${state.pendingDrawnWaters.length})`
                            : ""
                        }`,
                        icon: <Droplets className="w-3.5 h-3.5" />,
                      },
                      {
                        mode: "objects" as const,
                        title: "Ponds & Objects",
                        sub: `${state.manualTrees.length + state.manualStones.length} placed`,
                        icon: <Trees className="w-3.5 h-3.5" />,
                      },
                      {
                        mode: "landform" as const,
                        title: "Mountains",
                        sub: `${state.landformFeatures.length} generated`,
                        icon: <Mountain className="w-3.5 h-3.5" />,
                      },
                      {
                        mode: "sculpt" as const,
                        title: "Sculpt Terrain",
                        sub: `${state.sculptStrokes.length} strokes`,
                        icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
                      },
                      {
                        mode: "remover" as const,
                        title: "Element Remover",
                        sub: `${state.removedObjects.length} masks${
                          state.pendingRemoverStrokes.length > 0
                            ? ` (+${state.pendingRemoverStrokes.length})`
                            : ""
                        }`,
                        icon: <Eraser className="w-3.5 h-3.5" />,
                      },
                    ] as const
                  ).map((item, idx) => (
                    <button
                      key={item.mode}
                      type="button"
                      onClick={() => onUpdateState({ brushMode: item.mode })}
                      style={{
                        backgroundColor: colors.nestedElementSurface,
                        color: colors.textPrimary,
                      }}
                      className={`${
                        isSideDock
                          ? idx === 0
                            ? "rounded-tl-[12px] rounded-tr-[4px] rounded-bl-[4px] rounded-br-[4px]"
                            : idx === 1
                            ? "rounded-tr-[12px] rounded-tl-[4px] rounded-bl-[4px] rounded-br-[4px]"
                            : idx === 6
                            ? "rounded-bl-[12px] rounded-tl-[4px] rounded-tr-[4px] rounded-br-[4px]"
                            : idx === 7
                            ? "rounded-br-[12px] rounded-tl-[4px] rounded-tr-[4px] rounded-bl-[4px]"
                            : "rounded-[4px]"
                          : idx === 0
                          ? "rounded-tl-[12px] rounded-tr-[4px] rounded-bl-[4px] rounded-br-[4px]"
                          : idx === 3
                          ? "rounded-tr-[12px] rounded-tl-[4px] rounded-bl-[4px] rounded-br-[4px]"
                          : idx === 4
                          ? "rounded-bl-[12px] rounded-tl-[4px] rounded-tr-[4px] rounded-br-[4px]"
                          : idx === 7
                          ? "rounded-br-[12px] rounded-tl-[4px] rounded-tr-[4px] rounded-bl-[4px]"
                          : "rounded-[4px]"
                      } p-2 text-left flex flex-col gap-0.5 cursor-pointer hover:opacity-90 min-w-0`}
                    >
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold truncate">
                        {item.icon}
                        <span className="truncate">{item.title}</span>
                      </span>
                      <span
                        className="text-[10px] font-mono-tabular truncate"
                        style={{ color: colors.textSecondary }}
                      >
                        {item.sub}
                      </span>
                    </button>
                  ))}
                </div>

                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomRight("md:col-span-4")} p-3.5 grid ${
                    isSideDock
                      ? "grid-cols-1 gap-y-2.5"
                      : "grid-cols-2 gap-x-3 gap-y-2.5"
                  } items-center`}
                >
                  <SliderRow
                    label="Auto Paths"
                    valueLabel={
                      state.pathCount === 0
                        ? "Off"
                        : hasRemovedAutoPathsInRange
                        ? `${activeAutoPathCount}/${state.pathCount}`
                        : `${state.pathCount} ${state.pathCount === 1 ? "Path" : "Paths"}`
                    }
                    min={0}
                    max={5}
                    step={1}
                    value={state.pathCount}
                    onChange={(pathCount) =>
                      onUpdateState({ pathCount }, { rebuildWorld: true })
                    }
                  />
                  <SliderRow
                    label="Path Width"
                    valueLabel={`${state.pathWidth.toFixed(1)}m`}
                    min={1.2}
                    max={6.0}
                    step={0.1}
                    value={state.pathWidth}
                    onChange={(pathWidth) =>
                      onUpdateState({ pathWidth }, { rebuildWorld: true })
                    }
                  />
                  <SliderRow
                    label="Auto Rivers"
                    valueLabel={
                      state.riverCount === 0
                        ? "Off"
                        : hasRemovedAutoRiversInRange
                        ? `${activeAutoRiverCount}/${state.riverCount}`
                        : `${state.riverCount} ${state.riverCount === 1 ? "River" : "Rivers"}`
                    }
                    min={0}
                    max={3}
                    step={1}
                    value={state.riverCount}
                    onChange={(riverCount) =>
                      onUpdateState({ riverCount }, { rebuildWorld: true })
                    }
                  />
                  <SliderRow
                    label="River Width"
                    valueLabel={`${state.riverWidth.toFixed(1)}m`}
                    min={1.6}
                    max={6.5}
                    step={0.1}
                    value={state.riverWidth}
                    onChange={(riverWidth) =>
                      onUpdateState({ riverWidth }, { rebuildWorld: true })
                    }
                  />
                </div>
              </div>
            )}

            {state.brushMode === "biome" && (
              <div className={twoColGrid}>
                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomLeft("md:col-span-7")} p-3.5 flex flex-col gap-2.5`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-xs font-semibold"
                      style={{ color: colors.textPrimary }}
                    >
                      Target Biome for Drawn Region
                    </span>
                    <span
                      className="text-[11px] font-mono-tabular"
                      style={{ color: colors.textSecondary }}
                    >
                      {BIOME_PRESETS[state.drawnBiomeTarget].name}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-[4px]">
                    {BIOME_LIST.map((b, idx) => {
                      const active = state.drawnBiomeTarget === b.id;
                      const rad =
                        idx === 0
                          ? "rounded-tl-[12px] rounded-tr-[4px] rounded-bl-[4px] rounded-br-[4px]"
                          : idx === 2
                          ? "rounded-tr-[12px] rounded-tl-[4px] rounded-bl-[4px] rounded-br-[4px]"
                          : idx === 6
                          ? "rounded-bl-[12px] rounded-tl-[4px] rounded-tr-[4px] rounded-br-[4px]"
                          : idx === 8
                          ? "rounded-br-[12px] rounded-tl-[4px] rounded-tr-[4px] rounded-bl-[4px]"
                          : "rounded-[4px]";
                      return (
                        <button
                          key={b.id}
                          type="button"
                          title={b.name}
                          aria-label={b.name}
                          onClick={() =>
                            onUpdateState(
                              { drawnBiomeTarget: b.id },
                              { updatePendingBiomePreview: true }
                            )
                          }
                          style={{
                            backgroundColor: active
                              ? colors.buttonPrimary
                              : colors.nestedElementSurface,
                            color: active
                              ? colors.buttonPrimaryText
                              : colors.textPrimary,
                          }}
                          className={`${rad} px-1.5 py-2 flex flex-col items-center gap-1 cursor-pointer hover:opacity-90`}
                        >
                          <span
                            className="w-5 h-2 rounded-full"
                            style={{ backgroundColor: b.swatch }}
                          />
                          <span className="text-[10px] font-semibold truncate w-full text-center">
                            {b.shortName}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomRight("md:col-span-5")} p-3.5 flex flex-col justify-between gap-2.5`}
                >
                  <SliderRow
                    label="Biome Brush Size"
                    valueLabel={`${state.biomeBrushRadius.toFixed(1)}m`}
                    min={2.0}
                    max={16.0}
                    step={0.5}
                    value={state.biomeBrushRadius}
                    onChange={(biomeBrushRadius) =>
                      onUpdateState({ biomeBrushRadius })
                    }
                  />

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={state.pendingBiomeStrokes.length === 0}
                      onClick={onTransformDrawnBiome}
                      title="Transform Drawn into Selected Biome"
                      aria-label="Transform Drawn into Selected Biome"
                      style={{
                        backgroundColor: colors.buttonPrimary,
                        color: colors.buttonPrimaryText,
                        opacity:
                          state.pendingBiomeStrokes.length === 0 ? 0.45 : 1,
                      }}
                      className={`${
                        isSideDock ? "w-full" : "flex-1"
                      } px-3 py-1.5 inline-flex items-center justify-center gap-1.5 rounded-full text-[11px] font-semibold whitespace-nowrap cursor-pointer disabled:cursor-not-allowed hover:opacity-92`}
                    >
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {isSideDock
                          ? "Transform Drawn Region"
                          : "Transform Drawn into Selected Biome"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={onClearPendingBiome}
                      disabled={state.pendingBiomeStrokes.length === 0}
                      title="Clear pending strokes"
                      aria-label="Clear pending strokes"
                      style={{
                        backgroundColor: colors.nestedElementSurface,
                        color: colors.textPrimary,
                        opacity:
                          state.pendingBiomeStrokes.length === 0 ? 0.45 : 1,
                      }}
                      className="inline-flex items-center justify-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                    >
                      <X className="w-3 h-3" />
                      <span>Clear</span>
                    </button>

                    <button
                      type="button"
                      onClick={onResetDrawnBiomes}
                      disabled={state.drawnBiomeRegions.length === 0}
                      title={`Reset (${state.drawnBiomeRegions.length})`}
                      aria-label="Reset drawn biomes"
                      style={{
                        backgroundColor: colors.buttonTertiarySubtle,
                        color: colors.buttonTertiaryText,
                        opacity:
                          state.drawnBiomeRegions.length === 0 ? 0.45 : 1,
                      }}
                      className="inline-flex items-center justify-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset ({state.drawnBiomeRegions.length})</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {state.brushMode === "path" && (
              <div className={twoColGrid}>
                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomLeft("md:col-span-6")} p-3.5 grid ${
                    isSideDock
                      ? "grid-cols-1 gap-y-2.5"
                      : "grid-cols-1 sm:grid-cols-3 gap-3.5"
                  } items-center`}
                >
                  <SliderRow
                    label="Auto Paths"
                    valueLabel={
                      state.pathCount === 0
                        ? "Off"
                        : hasRemovedAutoPathsInRange
                        ? `${activeAutoPathCount}/${state.pathCount}`
                        : `${state.pathCount} ${state.pathCount === 1 ? "Path" : "Paths"}`
                    }
                    min={0}
                    max={5}
                    step={1}
                    value={state.pathCount}
                    onChange={(pathCount) =>
                      onUpdateState({ pathCount }, { rebuildWorld: true })
                    }
                  />
                  <SliderRow
                    label="Auto Width"
                    valueLabel={`${state.pathWidth.toFixed(1)}m`}
                    min={1.2}
                    max={6.0}
                    step={0.1}
                    value={state.pathWidth}
                    onChange={(pathWidth) =>
                      onUpdateState({ pathWidth }, { rebuildWorld: true })
                    }
                  />
                  <SliderRow
                    label="Drawn Width"
                    valueLabel={`${state.manualPathWidth.toFixed(1)}m`}
                    min={1.2}
                    max={6.0}
                    step={0.1}
                    value={state.manualPathWidth}
                    onChange={(manualPathWidth) =>
                      onUpdateState({ manualPathWidth })
                    }
                  />
                </div>

                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomRight("md:col-span-6")} p-3.5 flex flex-col justify-between gap-2.5`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div
                        className="text-xs font-semibold flex items-center gap-1.5 flex-wrap"
                        style={{ color: colors.textPrimary }}
                      >
                        <span>Manual Paths ({state.manualPaths.length})</span>
                        {state.pendingManualPaths.length > 0 && (
                          <span
                            className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded-full"
                            style={{
                              backgroundColor: colors.buttonPrimary,
                              color: colors.buttonPrimaryText,
                            }}
                          >
                            +{state.pendingManualPaths.length} staged
                          </span>
                        )}
                      </div>
                      <p
                        className="text-[11px]"
                        style={{ color: colors.textSecondary }}
                      >
                        Drag on terrain to sketch footpaths, then click Apply.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={state.pendingManualPaths.length === 0}
                        onClick={onApplyPendingPaths}
                        title="Apply drawn paths to terrain"
                        aria-label="Apply drawn paths"
                        style={{
                          backgroundColor: colors.buttonPrimary,
                          color: colors.buttonPrimaryText,
                          opacity: state.pendingManualPaths.length === 0 ? 0.45 : 1,
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed hover:opacity-90"
                      >
                        <Check className="w-3 h-3" />
                        <span>
                          Apply
                          {state.pendingManualPaths.length > 0
                            ? ` (${state.pendingManualPaths.length})`
                            : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={
                          state.manualPaths.length === 0 &&
                          state.pendingManualPaths.length === 0
                        }
                        onClick={onUndoManualPath}
                        title="Undo manual path"
                        aria-label="Undo manual path"
                        style={{
                          backgroundColor: colors.nestedElementSurface,
                          color: colors.textPrimary,
                          opacity:
                            state.manualPaths.length === 0 &&
                            state.pendingManualPaths.length === 0
                              ? 0.45
                              : 1,
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                      >
                        <Undo2 className="w-3 h-3" />
                        <span>Undo</span>
                      </button>
                      {state.pendingManualPaths.length > 0 ? (
                        <button
                          type="button"
                          onClick={onClearPendingPaths}
                          title="Discard staged path sketches"
                          aria-label="Discard staged paths"
                          style={{
                            backgroundColor: colors.buttonTertiarySubtle,
                            color: colors.buttonTertiaryText,
                          }}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                          <span>Discard</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={state.manualPaths.length === 0}
                          onClick={onClearManualPaths}
                          title="Clear manual paths"
                          aria-label="Clear manual paths"
                          style={{
                            backgroundColor: colors.buttonTertiarySubtle,
                            color: colors.buttonTertiaryText,
                            opacity: state.manualPaths.length === 0 ? 0.45 : 1,
                          }}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Clear</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {state.pathCount > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="text-[10px] font-semibold uppercase tracking-wide mr-0.5"
                        style={{ color: colors.textSecondary }}
                      >
                        Auto ({activeAutoPathCount}/{state.pathCount}):
                      </span>
                      {autoPathSlots.map((idx) => {
                        const isRemoved = removedAutoPaths.includes(idx);
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => toggleAutoPath(idx)}
                            title={
                              isRemoved
                                ? `Restore auto Path ${idx + 1}`
                                : `Remove auto Path ${idx + 1}`
                            }
                            aria-label={
                              isRemoved
                                ? `Restore auto Path ${idx + 1}`
                                : `Remove auto Path ${idx + 1}`
                            }
                            style={{
                              backgroundColor: colors.nestedElementSurface,
                              color: isRemoved
                                ? colors.textSecondary
                                : colors.textPrimary,
                              border: isRemoved
                                ? `1px dashed ${colors.hairline}`
                                : "1px solid transparent",
                              opacity: isRemoved ? 0.7 : 1,
                            }}
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer transition-all hover:opacity-90 ${
                              isRemoved ? "line-through" : ""
                            }`}
                          >
                            <span>Path {idx + 1}</span>
                            {isRemoved ? (
                              <Plus className="w-3 h-3 shrink-0" />
                            ) : (
                              <X className="w-3 h-3 shrink-0" />
                            )}
                          </button>
                        );
                      })}
                      {hasRemovedAutoPathsInRange && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateState(
                              { removedAutoPaths: [] },
                              { rebuildWorld: true }
                            )
                          }
                          title="Restore all auto paths"
                          aria-label="Restore all auto paths"
                          style={{
                            backgroundColor: colors.buttonTertiarySubtle,
                            color: colors.buttonTertiaryText,
                          }}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer hover:opacity-90"
                        >
                          <RotateCcw className="w-2.5 h-2.5" />
                          <span>Restore All</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {state.brushMode === "river" && (
              <div className={twoColGrid}>
                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomLeft("md:col-span-6")} p-3.5 grid ${
                    isSideDock
                      ? "grid-cols-1 gap-y-2.5"
                      : "grid-cols-1 sm:grid-cols-3 gap-3.5"
                  } items-center`}
                >
                  <SliderRow
                    label="Auto Rivers"
                    valueLabel={
                      state.riverCount === 0
                        ? "Off"
                        : hasRemovedAutoRiversInRange
                        ? `${activeAutoRiverCount}/${state.riverCount}`
                        : `${state.riverCount}`
                    }
                    min={0}
                    max={3}
                    step={1}
                    value={state.riverCount}
                    onChange={(riverCount) =>
                      onUpdateState({ riverCount }, { rebuildWorld: true })
                    }
                  />
                  <SliderRow
                    label="River Width"
                    valueLabel={`${state.riverWidth.toFixed(1)}m`}
                    min={1.6}
                    max={6.5}
                    step={0.1}
                    value={state.riverWidth}
                    onChange={(riverWidth) =>
                      onUpdateState({ riverWidth }, { rebuildWorld: true })
                    }
                  />
                  <SliderRow
                    label="River Depth"
                    valueLabel={`${state.riverDepth.toFixed(2)}m`}
                    min={0.3}
                    max={2.2}
                    step={0.05}
                    value={state.riverDepth}
                    onChange={(riverDepth) =>
                      onUpdateState({ riverDepth }, { rebuildWorld: true })
                    }
                  />
                </div>

                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomRight("md:col-span-6")} p-3.5 flex flex-col justify-between gap-2.5`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div
                        className="text-xs font-semibold flex items-center gap-1.5 flex-wrap"
                        style={{ color: colors.textPrimary }}
                      >
                        <span>Drawn Rivers ({state.manualRivers.length})</span>
                        {state.pendingManualRivers.length > 0 && (
                          <span
                            className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded-full"
                            style={{
                              backgroundColor: colors.buttonPrimary,
                              color: colors.buttonPrimaryText,
                            }}
                          >
                            +{state.pendingManualRivers.length} staged
                          </span>
                        )}
                      </div>
                      <p
                        className="text-[11px]"
                        style={{ color: colors.textSecondary }}
                      >
                        Sketch sloped 3D channels, then click Apply.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={state.pendingManualRivers.length === 0}
                        onClick={onApplyPendingRivers}
                        title="Apply drawn rivers to terrain"
                        aria-label="Apply drawn rivers"
                        style={{
                          backgroundColor: colors.buttonPrimary,
                          color: colors.buttonPrimaryText,
                          opacity:
                            state.pendingManualRivers.length === 0 ? 0.45 : 1,
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed hover:opacity-90"
                      >
                        <Check className="w-3 h-3" />
                        <span>
                          Apply
                          {state.pendingManualRivers.length > 0
                            ? ` (${state.pendingManualRivers.length})`
                            : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={
                          state.manualRivers.length === 0 &&
                          state.pendingManualRivers.length === 0
                        }
                        onClick={onUndoManualRiver}
                        title="Undo manual river"
                        aria-label="Undo manual river"
                        style={{
                          backgroundColor: colors.nestedElementSurface,
                          color: colors.textPrimary,
                          opacity:
                            state.manualRivers.length === 0 &&
                            state.pendingManualRivers.length === 0
                              ? 0.45
                              : 1,
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                      >
                        <Undo2 className="w-3 h-3" />
                        <span>Undo</span>
                      </button>
                      {state.pendingManualRivers.length > 0 ? (
                        <button
                          type="button"
                          onClick={onClearPendingRivers}
                          title="Discard staged river sketches"
                          aria-label="Discard staged rivers"
                          style={{
                            backgroundColor: colors.buttonTertiarySubtle,
                            color: colors.buttonTertiaryText,
                          }}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                          <span>Discard</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={state.manualRivers.length === 0}
                          onClick={onClearManualRivers}
                          title="Clear manual rivers"
                          aria-label="Clear manual rivers"
                          style={{
                            backgroundColor: colors.buttonTertiarySubtle,
                            color: colors.buttonTertiaryText,
                            opacity: state.manualRivers.length === 0 ? 0.45 : 1,
                          }}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Clear</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {state.riverCount > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="text-[10px] font-semibold uppercase tracking-wide mr-0.5"
                        style={{ color: colors.textSecondary }}
                      >
                        Auto ({activeAutoRiverCount}/{state.riverCount}):
                      </span>
                      {autoRiverSlots.map((idx) => {
                        const isRemoved = removedAutoRivers.includes(idx);
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => toggleAutoRiver(idx)}
                            title={
                              isRemoved
                                ? `Restore auto River ${idx + 1}`
                                : `Remove auto River ${idx + 1}`
                            }
                            aria-label={
                              isRemoved
                                ? `Restore auto River ${idx + 1}`
                                : `Remove auto River ${idx + 1}`
                            }
                            style={{
                              backgroundColor: colors.nestedElementSurface,
                              color: isRemoved
                                ? colors.textSecondary
                                : colors.textPrimary,
                              border: isRemoved
                                ? `1px dashed ${colors.hairline}`
                                : "1px solid transparent",
                              opacity: isRemoved ? 0.7 : 1,
                            }}
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer transition-all hover:opacity-90 ${
                              isRemoved ? "line-through" : ""
                            }`}
                          >
                            <span>River {idx + 1}</span>
                            {isRemoved ? (
                              <Plus className="w-3 h-3 shrink-0" />
                            ) : (
                              <X className="w-3 h-3 shrink-0" />
                            )}
                          </button>
                        );
                      })}
                      {hasRemovedAutoRiversInRange && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateState(
                              { removedAutoRivers: [] },
                              { rebuildWorld: true }
                            )
                          }
                          title="Restore all auto rivers"
                          aria-label="Restore all auto rivers"
                          style={{
                            backgroundColor: colors.buttonTertiarySubtle,
                            color: colors.buttonTertiaryText,
                          }}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer hover:opacity-90"
                        >
                          <RotateCcw className="w-2.5 h-2.5" />
                          <span>Restore All</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {state.brushMode === "water" && (
              <div className={twoColGrid}>
                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomLeft("md:col-span-7")} p-3.5 flex flex-col gap-2.5`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SegmentedSelector<SurfacePaintKind>
                      ariaLabel="Surface paint material"
                      insideCard
                      compact
                      value={state.surfaceBrushKind}
                      onChange={(surfaceBrushKind) =>
                        onUpdateState({ surfaceBrushKind })
                      }
                      options={[
                        {
                          value: "water",
                          label: "Water",
                          icon: <Waves className="w-3 h-3" />,
                        },
                        {
                          value: "ice",
                          label: "Cracked Ice",
                          icon: <Snowflake className="w-3 h-3" />,
                        },
                        {
                          value: "mud",
                          label: "Wet Mud",
                          icon: <Droplets className="w-3 h-3" />,
                        },
                      ]}
                    />

                    {state.surfaceBrushKind === "water" ? (
                      <div className="flex items-center gap-2">
                        <label
                          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                          style={{
                            backgroundColor: colors.nestedElementSurface,
                            color: colors.textPrimary,
                          }}
                        >
                          <input
                            type="color"
                            aria-label="Custom water color"
                            value={state.waterBrushColor}
                            onChange={(e) =>
                              onUpdateState({ waterBrushColor: e.target.value })
                            }
                            className="w-3.5 h-3.5 rounded-full border-0 bg-transparent cursor-pointer p-0"
                          />
                          <span className="font-mono-tabular uppercase">
                            {state.waterBrushColor}
                          </span>
                        </label>

                        <div className="flex items-center gap-1">
                          {WATER_COLOR_SWATCHES.map((sw) => (
                            <button
                              key={sw.hex}
                              type="button"
                              title={sw.label}
                              aria-label={sw.label}
                              onClick={() =>
                                onUpdateState({ waterBrushColor: sw.hex })
                              }
                              className="w-4 h-4 rounded-full cursor-pointer transition-transform hover:scale-110"
                              style={{
                                backgroundColor: sw.hex,
                                outline:
                                  state.waterBrushColor.toLowerCase() ===
                                  sw.hex.toLowerCase()
                                    ? `2px solid ${colors.buttonPrimary}`
                                    : "none",
                                outlineOffset: "1px",
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    ) : (
                      <span
                        className="text-[11px]"
                        style={{ color: colors.textSecondary }}
                      >
                        {state.surfaceBrushKind === "ice"
                          ? "Translucent cracked glacial ice sheet"
                          : "Rich wet earth & slick mud basin"}
                      </span>
                    )}
                  </div>

                  <div
                    className={`grid ${
                      isSideDock ? "grid-cols-1 gap-y-2.5" : "grid-cols-3 gap-3.5"
                    }`}
                  >
                    <SliderRow
                      label="Brush Size"
                      valueLabel={`${state.waterBrushRadius.toFixed(1)}m`}
                      min={1.8}
                      max={14.0}
                      step={0.2}
                      value={state.waterBrushRadius}
                      onChange={(waterBrushRadius) =>
                        onUpdateState({ waterBrushRadius })
                      }
                    />
                    <SliderRow
                      label="Min Basin Depth"
                      valueLabel={`${state.waterBrushDepthMin.toFixed(2)}m`}
                      min={0.2}
                      max={4.0}
                      step={0.05}
                      value={state.waterBrushDepthMin}
                      onChange={(val) => {
                        const nextMax = Math.max(val, state.waterBrushDepthMax);
                        onUpdateState({
                          waterBrushDepthMin: val,
                          waterBrushDepthMax: nextMax,
                          waterBrushDepth: Number(((val + nextMax) * 0.5).toFixed(2)),
                        });
                      }}
                    />
                    <SliderRow
                      label="Max Basin Depth"
                      valueLabel={`${state.waterBrushDepthMax.toFixed(2)}m`}
                      min={0.2}
                      max={4.0}
                      step={0.05}
                      value={state.waterBrushDepthMax}
                      onChange={(val) => {
                        const nextMin = Math.min(state.waterBrushDepthMin, val);
                        onUpdateState({
                          waterBrushDepthMin: nextMin,
                          waterBrushDepthMax: val,
                          waterBrushDepth: Number(((nextMin + val) * 0.5).toFixed(2)),
                        });
                      }}
                    />
                  </div>
                </div>

                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomRight("md:col-span-5")} p-3.5 flex flex-col justify-between gap-2.5`}
                >
                  <div className="min-w-0">
                    <div
                      className="text-xs font-semibold flex items-center gap-1.5 flex-wrap"
                      style={{ color: colors.textPrimary }}
                    >
                      <span>Painted Surfaces ({state.drawnWaters.length})</span>
                      {state.pendingDrawnWaters.length > 0 && (
                        <span
                          className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded-full"
                          style={{
                            backgroundColor: colors.buttonPrimary,
                            color: colors.buttonPrimaryText,
                          }}
                        >
                          +{state.pendingDrawnWaters.length} staged
                        </span>
                      )}
                    </div>
                    <p
                      className="text-[11px]"
                      style={{ color: colors.textSecondary }}
                    >
                      Paint lakes, cracked ice, or mud basins, then click Apply.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={state.pendingDrawnWaters.length === 0}
                      onClick={onApplyPendingWaters}
                      title="Apply painted water, ice, or mud pools"
                      aria-label="Apply painted surfaces"
                      style={{
                        backgroundColor: colors.buttonPrimary,
                        color: colors.buttonPrimaryText,
                        opacity: state.pendingDrawnWaters.length === 0 ? 0.45 : 1,
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed hover:opacity-90"
                    >
                      <Check className="w-3 h-3" />
                      <span>
                        Apply
                        {state.pendingDrawnWaters.length > 0
                          ? ` (${state.pendingDrawnWaters.length})`
                          : ""}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={
                        state.drawnWaters.length === 0 &&
                        state.pendingDrawnWaters.length === 0
                      }
                      onClick={onUndoDrawnWater}
                      title="Undo painted surface"
                      aria-label="Undo painted surface"
                      style={{
                        backgroundColor: colors.nestedElementSurface,
                        color: colors.textPrimary,
                        opacity:
                          state.drawnWaters.length === 0 &&
                          state.pendingDrawnWaters.length === 0
                            ? 0.45
                            : 1,
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>Undo</span>
                    </button>
                    {state.pendingDrawnWaters.length > 0 ? (
                      <button
                        type="button"
                        onClick={onClearPendingWaters}
                        title="Discard staged painted surfaces"
                        aria-label="Discard staged surfaces"
                        style={{
                          backgroundColor: colors.buttonTertiarySubtle,
                          color: colors.buttonTertiaryText,
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        <span>Discard</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={state.drawnWaters.length === 0}
                        onClick={onClearDrawnWaters}
                        title="Clear painted surfaces"
                        aria-label="Clear painted surfaces"
                        style={{
                          backgroundColor: colors.buttonTertiarySubtle,
                          color: colors.buttonTertiaryText,
                          opacity: state.drawnWaters.length === 0 ? 0.45 : 1,
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Clear</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {state.brushMode === "objects" && (
              <div className={twoColGrid}>
                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomLeft("md:col-span-8")} p-3.5 flex flex-col gap-2.5`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SegmentedSelector<ObjectBrushAction>
                      ariaLabel="Brush action"
                      insideCard
                      compact
                      value={state.objectBrushAction}
                      onChange={(objectBrushAction) =>
                        onUpdateState({
                          objectBrushAction,
                          objectBrushTarget:
                            objectBrushAction === "add" &&
                            state.objectBrushTarget === "all"
                              ? "tree"
                              : state.objectBrushTarget,
                        })
                      }
                      options={[
                        {
                          value: "add",
                          label: "Draw / Add",
                          icon: <Plus className="w-3 h-3" />,
                        },
                        {
                          value: "remove",
                          label: "Remove",
                          icon: <Eraser className="w-3 h-3" />,
                        },
                      ]}
                    />

                    <SegmentedSelector<ObjectBrushTarget>
                      ariaLabel="Object target"
                      insideCard
                      compact
                      value={state.objectBrushTarget}
                      onChange={(objectBrushTarget) =>
                        onUpdateState({ objectBrushTarget })
                      }
                      options={
                        state.objectBrushAction === "remove"
                          ? [
                              {
                                value: "pond",
                                label: "Ponds",
                                icon: <Droplets className="w-3 h-3" />,
                              },
                              {
                                value: "tree",
                                label: "Trees",
                                icon: <Trees className="w-3 h-3" />,
                              },
                              {
                                value: "stone",
                                label: "Stones",
                                icon: <Hexagon className="w-3 h-3" />,
                              },
                              {
                                value: "all",
                                label: "All",
                                icon: <Layers className="w-3 h-3" />,
                              },
                            ]
                          : [
                              {
                                value: "pond",
                                label: "Ponds",
                                icon: <Droplets className="w-3 h-3" />,
                              },
                              {
                                value: "tree",
                                label: "Trees",
                                icon: <Trees className="w-3 h-3" />,
                              },
                              {
                                value: "stone",
                                label: "Stones",
                                icon: <Hexagon className="w-3 h-3" />,
                              },
                            ]
                      }
                    />
                  </div>

                  <div
                    className={`grid ${
                      isSideDock
                        ? "grid-cols-1 gap-2.5"
                        : "grid-cols-1 sm:grid-cols-12 gap-3"
                    } items-center`}
                  >
                    <div className={isSideDock ? "min-w-0" : "sm:col-span-7 min-w-0"}>
                      {state.objectBrushAction === "add" &&
                      state.objectBrushTarget === "stone" ? (
                        <div
                          className={`grid ${
                            isSideDock
                              ? "grid-cols-4 gap-[4px]"
                              : "grid-cols-4 sm:grid-cols-7 gap-[4px]"
                          }`}
                        >
                          {(
                            [
                              {
                                id: "auto" as StoneBrushChoice,
                                label: "Biome Auto",
                                swatch: selectedBiome.swatch,
                              },
                              ...STONE_TYPE_LIST.map((st) => ({
                                id: st.id as StoneBrushChoice,
                                label: st.label,
                                swatch: st.swatch,
                              })),
                            ] as const
                          ).map((st, idx, arr) => {
                            const active = state.stoneBrushType === st.id;
                            const rad = isSideDock
                              ? "rounded-[8px]"
                              : idx === 0
                              ? "rounded-l-[10px] rounded-r-[4px]"
                              : idx === arr.length - 1
                              ? "rounded-r-[10px] rounded-l-[4px]"
                              : "rounded-[4px]";
                            return (
                              <button
                                key={st.id}
                                type="button"
                                title={st.label}
                                aria-label={st.label}
                                onClick={() =>
                                  onUpdateState({
                                    stoneBrushType: st.id,
                                  })
                                }
                                style={{
                                  backgroundColor: active
                                    ? colors.buttonPrimary
                                    : colors.nestedElementSurface,
                                  color: active
                                    ? colors.buttonPrimaryText
                                    : colors.textPrimary,
                                }}
                                className={`${rad} px-1.5 py-1.5 flex flex-col items-center gap-1 cursor-pointer hover:opacity-90 min-w-0`}
                              >
                                <span
                                  className="w-4 h-1.5 rounded-full"
                                  style={{ backgroundColor: st.swatch }}
                                />
                                <span className="text-[10px] font-semibold truncate w-full text-center">
                                  {st.label}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : state.objectBrushAction === "add" &&
                        state.objectBrushTarget === "tree" ? (
                        <SegmentedSelector<TreeSpeciesChoice>
                          ariaLabel="Tree species"
                          insideCard
                          compact
                          fullWidth
                          value={state.treeBrushSpecies}
                          onChange={(treeBrushSpecies) =>
                            onUpdateState({ treeBrushSpecies })
                          }
                          options={[
                            {
                              value: "auto",
                              label: "Biome Auto",
                              icon: <Sparkles className="w-3 h-3" />,
                            },
                            {
                              value: "pine",
                              label: "Conifer / Pine",
                              icon: <TreePine className="w-3 h-3" />,
                            },
                            {
                              value: "broadleaf",
                              label: "Broadleaf",
                              icon: <Trees className="w-3 h-3" />,
                            },
                          ]}
                        />
                      ) : (
                        <p
                          className="text-[11px]"
                          style={{ color: colors.textSecondary }}
                        >
                          {state.objectBrushAction === "remove"
                            ? "Drag across trees, cacti, stones, or pools to erase them."
                            : "Click or drag to carve biome-matched ponds directly into the ground."}
                        </p>
                      )}
                    </div>

                    <div className={isSideDock ? "min-w-0" : "sm:col-span-5 min-w-0"}>
                      <SliderRow
                        label="Brush Size"
                        valueLabel={`${state.objectBrushRadius.toFixed(1)}m`}
                        min={1.5}
                        max={16.0}
                        step={0.5}
                        value={state.objectBrushRadius}
                        onChange={(objectBrushRadius) =>
                          onUpdateState({ objectBrushRadius })
                        }
                      />
                    </div>
                  </div>
                </div>

                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomRight("md:col-span-4")} p-3.5 flex flex-col justify-between gap-2`}
                >
                  <div>
                    <div
                      className="text-xs font-semibold flex items-center gap-1.5 flex-wrap"
                      style={{ color: colors.textPrimary }}
                    >
                      <span>Placed &amp; Erased Objects</span>
                      {state.pendingCustomPuddles.length > 0 && (
                        <span
                          className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded-full"
                          style={{
                            backgroundColor: colors.buttonPrimary,
                            color: colors.buttonPrimaryText,
                          }}
                        >
                          +{state.pendingCustomPuddles.length} ponds
                        </span>
                      )}
                    </div>
                    <p
                      className="text-[11px] font-mono-tabular mt-0.5"
                      style={{ color: colors.textSecondary }}
                    >
                      {state.manualTrees.length} trees · {state.manualStones.length} stones · {state.customPuddles.length} ponds · {state.removedObjects.length} erased
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {state.pendingCustomPuddles.length > 0 && (
                      <button
                        type="button"
                        onClick={onApplyPendingPuddles}
                        title="Apply staged ponds to terrain"
                        aria-label="Apply staged ponds"
                        style={{
                          backgroundColor: colors.buttonPrimary,
                          color: colors.buttonPrimaryText,
                        }}
                        className="flex-1 py-1.5 px-2.5 inline-flex items-center justify-center gap-1 rounded-full text-[11px] font-semibold cursor-pointer hover:opacity-90"
                      >
                        <Check className="w-3 h-3" />
                        <span>Apply ({state.pendingCustomPuddles.length})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={
                        state.manualTrees.length === 0 &&
                        state.manualStones.length === 0 &&
                        state.customPuddles.length === 0 &&
                        state.pendingCustomPuddles.length === 0 &&
                        state.removedObjects.length === 0
                      }
                      onClick={onUndoObjectBrush}
                      title="Undo object brush"
                      aria-label="Undo object brush"
                      style={{
                        backgroundColor: colors.nestedElementSurface,
                        color: colors.textPrimary,
                        opacity:
                          state.manualTrees.length === 0 &&
                          state.manualStones.length === 0 &&
                          state.customPuddles.length === 0 &&
                          state.pendingCustomPuddles.length === 0 &&
                          state.removedObjects.length === 0
                            ? 0.45
                            : 1,
                      }}
                      className="flex-1 py-1.5 inline-flex items-center justify-center gap-1 rounded-full text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>Undo</span>
                    </button>
                    <button
                      type="button"
                      disabled={
                        state.manualTrees.length === 0 &&
                        state.manualStones.length === 0 &&
                        state.customPuddles.length === 0 &&
                        state.pendingCustomPuddles.length === 0 &&
                        state.removedObjects.length === 0
                      }
                      onClick={onResetObjectBrush}
                      title="Reset placed and erased objects"
                      aria-label="Reset placed and erased objects"
                      style={{
                        backgroundColor: colors.buttonTertiarySubtle,
                        color: colors.buttonTertiaryText,
                        opacity:
                          state.manualTrees.length === 0 &&
                          state.manualStones.length === 0 &&
                          state.customPuddles.length === 0 &&
                          state.pendingCustomPuddles.length === 0 &&
                          state.removedObjects.length === 0
                            ? 0.45
                            : 1,
                      }}
                      className="flex-1 py-1.5 inline-flex items-center justify-center gap-1 rounded-full text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {state.brushMode === "landform" && (
              <div className={twoColGrid}>
                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomLeft("md:col-span-8")} p-3.5 flex flex-col gap-2.5`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SegmentedSelector<LandformKind>
                      ariaLabel="Landform generator type"
                      insideCard
                      compact
                      fullWidth
                      value={state.landformKind}
                      onChange={(landformKind) =>
                        onUpdateState({ landformKind })
                      }
                      options={[
                        {
                          value: "mountain",
                          label: "Mountain",
                          icon: <Mountain className="w-3 h-3" />,
                        },
                        {
                          value: "mud_volcano",
                          label: "Mud Volcano",
                          icon: <Droplets className="w-3 h-3" />,
                        },
                        {
                          value: "volcano",
                          label: "Volcano",
                          icon: <Flame className="w-3 h-3" />,
                        },
                      ]}
                    />
                  </div>

                  <div
                    className={`grid ${
                      isSideDock
                        ? "grid-cols-1 gap-y-2.5"
                        : "grid-cols-2 sm:grid-cols-3 gap-3"
                    }`}
                  >
                    <SliderRow
                      label="Brush Size"
                      valueLabel={`${state.landformBrushRadius.toFixed(1)}m`}
                      min={4.0}
                      max={32.0}
                      step={0.5}
                      value={state.landformBrushRadius}
                      onChange={(landformBrushRadius) =>
                        onUpdateState({ landformBrushRadius })
                      }
                    />
                    <SliderRow
                      label="Height"
                      valueLabel={`${state.landformHeight.toFixed(1)}m`}
                      min={3.0}
                      max={32.0}
                      step={0.5}
                      value={state.landformHeight}
                      onChange={(landformHeight) =>
                        onUpdateState({ landformHeight })
                      }
                    />
                    <SliderRow
                      label="Roughness"
                      valueLabel={`${Math.round(state.landformRoughness * 100)}%`}
                      min={0}
                      max={1}
                      step={0.05}
                      value={state.landformRoughness}
                      onChange={(landformRoughness) =>
                        onUpdateState({ landformRoughness })
                      }
                    />
                  </div>

                  {state.landformKind === "mountain" ? (
                    <div
                      className={`grid ${
                        isSideDock
                          ? "grid-cols-1 gap-y-2.5"
                          : "grid-cols-1 sm:grid-cols-2 gap-3"
                      } items-center`}
                    >
                      <button
                        type="button"
                        aria-pressed={state.mountainPathsEnabled}
                        title="Carve multi-level terraced shelves with connecting mountain trails"
                        aria-label="Toggle multi-level mountain paths"
                        onClick={() =>
                          onUpdateState(
                            {
                              mountainPathsEnabled: !state.mountainPathsEnabled,
                            },
                            { rebuildWorld: true }
                          )
                        }
                        style={{
                          backgroundColor: state.mountainPathsEnabled
                            ? colors.buttonPrimary
                            : colors.nestedElementSurface,
                          color: state.mountainPathsEnabled
                            ? colors.buttonPrimaryText
                            : colors.textPrimary,
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold cursor-pointer transition-colors hover:opacity-90"
                      >
                        <Route className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {state.mountainPathsEnabled
                            ? `Mountain Paths: On (${state.mountainPathLevels} Levels)`
                            : "Add Multi-Level Mountain Paths"}
                        </span>
                      </button>

                      {state.mountainPathsEnabled && (
                        <SliderRow
                          label="Path Levels"
                          valueLabel={`${state.mountainPathLevels} Levels`}
                          min={2}
                          max={5}
                          step={1}
                          value={state.mountainPathLevels}
                          onChange={(mountainPathLevels) =>
                            onUpdateState(
                              { mountainPathLevels },
                              { rebuildWorld: true }
                            )
                          }
                        />
                      )}
                    </div>
                  ) : (
                    <div
                      className={`grid ${
                        isSideDock ? "grid-cols-1 gap-y-2.5" : "grid-cols-2 gap-4"
                      }`}
                    >
                      <SliderRow
                        label="Crater Depth"
                        valueLabel={`${Math.round(state.landformCraterDepth * 100)}%`}
                        min={0.1}
                        max={1.0}
                        step={0.05}
                        value={state.landformCraterDepth}
                        onChange={(landformCraterDepth) =>
                          onUpdateState({ landformCraterDepth })
                        }
                      />
                      <SliderRow
                        label={
                          state.landformKind === "volcano"
                            ? "Lava Fill"
                            : "Mud Fill"
                        }
                        valueLabel={`${Math.round(state.landformFillLevel * 100)}%`}
                        min={0}
                        max={1}
                        step={0.05}
                        value={state.landformFillLevel}
                        onChange={(landformFillLevel) =>
                          onUpdateState({ landformFillLevel })
                        }
                      />
                    </div>
                  )}
                </div>

                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomRight("md:col-span-4")} p-3.5 flex flex-col justify-between gap-2`}
                >
                  <div>
                    <div
                      className="text-xs font-semibold"
                      style={{ color: colors.textPrimary }}
                    >
                      Landforms ({state.landformFeatures.length})
                    </div>
                    <p
                      className="text-[11px] mt-0.5"
                      style={{ color: colors.textSecondary }}
                    >
                      Click to stamp a peak or drag to draw a mountain or volcano range.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={state.landformFeatures.length === 0}
                      onClick={onUndoLandform}
                      title="Undo last landform"
                      aria-label="Undo last landform"
                      style={{
                        backgroundColor: colors.nestedElementSurface,
                        color: colors.textPrimary,
                        opacity: state.landformFeatures.length === 0 ? 0.45 : 1,
                      }}
                      className="flex-1 py-1.5 inline-flex items-center justify-center gap-1 rounded-full text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>Undo</span>
                    </button>
                    <button
                      type="button"
                      disabled={state.landformFeatures.length === 0}
                      onClick={onClearLandforms}
                      title="Clear all landforms"
                      aria-label="Clear all landforms"
                      style={{
                        backgroundColor: colors.nestedElementSurface,
                        color: colors.textPrimary,
                        opacity: state.landformFeatures.length === 0 ? 0.45 : 1,
                      }}
                      className="flex-1 py-1.5 inline-flex items-center justify-center gap-1 rounded-full text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Clear</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {state.brushMode === "sculpt" && (
              <div className={twoColGrid}>
                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomLeft("md:col-span-8")} p-3.5 flex flex-col gap-2.5`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SegmentedSelector<SculptOp>
                      ariaLabel="Terrain sculpt operation"
                      insideCard
                      compact
                      fullWidth
                      value={state.sculptOp}
                      onChange={(sculptOp) => onUpdateState({ sculptOp })}
                      options={[
                        {
                          value: "raise",
                          label: "Raise",
                          icon: <ArrowUp className="w-3 h-3" />,
                        },
                        {
                          value: "lower",
                          label: "Lower",
                          icon: <ArrowDown className="w-3 h-3" />,
                        },
                        {
                          value: "smooth",
                          label: "Smooth",
                          icon: <Activity className="w-3 h-3" />,
                        },
                        {
                          value: "flatten",
                          label: "Flatten",
                          icon: <Minus className="w-3 h-3" />,
                        },
                        {
                          value: "noise",
                          label: "Roughen",
                          icon: <Mountain className="w-3 h-3" />,
                        },
                      ]}
                    />
                  </div>

                  <div
                    className={`grid ${
                      isSideDock ? "grid-cols-1 gap-y-2.5" : "grid-cols-2 gap-4"
                    }`}
                  >
                    <SliderRow
                      label="Sculpt Radius"
                      valueLabel={`${state.sculptRadius.toFixed(1)}m`}
                      min={2.5}
                      max={22.0}
                      step={0.5}
                      value={state.sculptRadius}
                      onChange={(sculptRadius) =>
                        onUpdateState({ sculptRadius })
                      }
                    />
                    <SliderRow
                      label="Sculpt Strength"
                      valueLabel={`${Math.round(state.sculptStrength * 100)}%`}
                      min={0.15}
                      max={2.0}
                      step={0.05}
                      value={state.sculptStrength}
                      onChange={(sculptStrength) =>
                        onUpdateState({ sculptStrength })
                      }
                    />
                  </div>
                </div>

                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomRight("md:col-span-4")} p-3.5 flex flex-col justify-between gap-2`}
                >
                  <div>
                    <div
                      className="text-xs font-semibold"
                      style={{ color: colors.textPrimary }}
                    >
                      Terrain Sculpting ({state.sculptStrokes.length})
                    </div>
                    <p
                      className="text-[11px] mt-0.5"
                      style={{ color: colors.textSecondary }}
                    >
                      Trees, stones &amp; rivers auto-conform to height edits.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={state.sculptStrokes.length === 0}
                      onClick={onUndoSculptStroke}
                      title="Undo sculpt stroke"
                      aria-label="Undo sculpt stroke"
                      style={{
                        backgroundColor: colors.nestedElementSurface,
                        color: colors.textPrimary,
                        opacity: state.sculptStrokes.length === 0 ? 0.45 : 1,
                      }}
                      className="flex-1 py-1.5 inline-flex items-center justify-center gap-1 rounded-full text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>Undo</span>
                    </button>
                    <button
                      type="button"
                      disabled={state.sculptStrokes.length === 0}
                      onClick={onResetSculptStrokes}
                      title="Reset sculpt strokes"
                      aria-label="Reset sculpt strokes"
                      style={{
                        backgroundColor: colors.buttonTertiarySubtle,
                        color: colors.buttonTertiaryText,
                        opacity: state.sculptStrokes.length === 0 ? 0.45 : 1,
                      }}
                      className="flex-1 py-1.5 inline-flex items-center justify-center gap-1 rounded-full text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {state.brushMode === "remover" && (
              <div className={twoColGrid}>
                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomLeft("md:col-span-7")} p-3.5 flex flex-col gap-2.5`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className="text-xs font-semibold"
                      style={{ color: colors.textPrimary }}
                    >
                      Element to Erase (Generated &amp; User-Drawn)
                    </span>
                    <span
                      className="text-[11px] font-mono-tabular"
                      style={{ color: colors.textSecondary }}
                    >
                      Works separately per element
                    </span>
                  </div>

                  <div
                    className={`grid ${
                      isSideDock ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-5"
                    } gap-[4px]`}
                  >
                    {(
                      [
                        {
                          id: "tree" as RemoverTarget,
                          label: "Trees",
                          icon: <Trees className="w-3 h-3 shrink-0" />,
                        },
                        {
                          id: "stone" as RemoverTarget,
                          label: "Stones",
                          icon: <Hexagon className="w-3 h-3 shrink-0" />,
                        },
                        {
                          id: "pond" as RemoverTarget,
                          label: "Pools",
                          icon: <Droplets className="w-3 h-3 shrink-0" />,
                        },
                        {
                          id: "path" as RemoverTarget,
                          label: "Paths",
                          icon: <Route className="w-3 h-3 shrink-0" />,
                        },
                        {
                          id: "river" as RemoverTarget,
                          label: "Rivers",
                          icon: <Waves className="w-3 h-3 shrink-0" />,
                        },
                        {
                          id: "water" as RemoverTarget,
                          label: "Water/Ice/Mud",
                          icon: <Snowflake className="w-3 h-3 shrink-0" />,
                        },
                        {
                          id: "landform" as RemoverTarget,
                          label: "Mountains",
                          icon: <Mountain className="w-3 h-3 shrink-0" />,
                        },
                        {
                          id: "biome" as RemoverTarget,
                          label: "Biomes",
                          icon: <Brush className="w-3 h-3 shrink-0" />,
                        },
                        {
                          id: "sculpt" as RemoverTarget,
                          label: "Sculpts",
                          icon: <SlidersHorizontal className="w-3 h-3 shrink-0" />,
                        },
                        {
                          id: "all" as RemoverTarget,
                          label: "All",
                          icon: <Layers className="w-3 h-3 shrink-0" />,
                        },
                      ] as const
                    ).map((item, idx) => {
                      const active = state.removerTarget === item.id;
                      const rad = isSideDock
                        ? idx === 0
                          ? "rounded-tl-[10px] rounded-[4px]"
                          : idx === 1
                          ? "rounded-tr-[10px] rounded-[4px]"
                          : idx === 8
                          ? "rounded-bl-[10px] rounded-[4px]"
                          : idx === 9
                          ? "rounded-br-[10px] rounded-[4px]"
                          : "rounded-[4px]"
                        : idx === 0
                        ? "rounded-tl-[10px] rounded-tr-[4px] rounded-bl-[4px] rounded-br-[4px]"
                        : idx === 4
                        ? "rounded-tr-[10px] rounded-tl-[4px] rounded-bl-[4px] rounded-br-[4px]"
                        : idx === 5
                        ? "rounded-bl-[10px] rounded-tl-[4px] rounded-tr-[4px] rounded-br-[4px]"
                        : idx === 9
                        ? "rounded-br-[10px] rounded-tl-[4px] rounded-tr-[4px] rounded-bl-[4px]"
                        : "rounded-[4px]";
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() =>
                            onUpdateState({ removerTarget: item.id })
                          }
                          title={`Erase only ${item.label}`}
                          aria-label={`Erase ${item.label}`}
                          style={{
                            backgroundColor: active
                              ? colors.buttonPrimary
                              : colors.nestedElementSurface,
                            color: active
                              ? colors.buttonPrimaryText
                              : colors.textPrimary,
                          }}
                          className={`${rad} px-2 py-1.5 inline-flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer hover:opacity-90 min-w-0`}
                        >
                          {item.icon}
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div
                  style={{ backgroundColor: colors.cardSurface }}
                  className={`${cardBottomRight("md:col-span-5")} p-3.5 flex flex-col justify-between gap-2.5`}
                >
                  <SliderRow
                    label="Remover Brush Size"
                    valueLabel={`${state.removerBrushRadius.toFixed(1)}m`}
                    min={1.0}
                    max={20.0}
                    step={0.5}
                    value={state.removerBrushRadius}
                    onChange={(removerBrushRadius) =>
                      onUpdateState({ removerBrushRadius })
                    }
                  />

                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span style={{ color: colors.textSecondary }}>
                        {state.pendingRemoverStrokes.length > 0
                          ? `${state.pendingRemoverStrokes.length} staged removal ${
                              state.pendingRemoverStrokes.length === 1
                                ? "stroke"
                                : "strokes"
                            }`
                          : "Draw over areas to erase, then Apply"}
                      </span>
                      {(() => {
                        const maskCount =
                          state.removerTarget === "all"
                            ? state.removedObjects.length
                            : state.removedObjects.filter(
                                (m) => m.target === state.removerTarget
                              ).length;
                        if (maskCount === 0) return null;
                        return (
                          <button
                            type="button"
                            onClick={() =>
                              onRestoreRemovedTarget(state.removerTarget)
                            }
                            title="Restore erased generated items for this element"
                            aria-label="Restore erased element"
                            style={{ color: colors.textPrimary }}
                            className="inline-flex items-center gap-1 font-semibold hover:opacity-80 cursor-pointer shrink-0"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore ({maskCount})</span>
                          </button>
                        );
                      })()}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={state.pendingRemoverStrokes.length === 0}
                        onClick={onApplyPendingRemovals}
                        title="Apply staged removals"
                        aria-label="Apply staged removals"
                        style={{
                          backgroundColor: colors.buttonPrimary,
                          color: colors.buttonPrimaryText,
                          opacity:
                            state.pendingRemoverStrokes.length === 0 ? 0.45 : 1,
                        }}
                        className="flex-1 py-1.5 px-3 inline-flex items-center justify-center gap-1 rounded-full text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed hover:opacity-90"
                      >
                        <Check className="w-3 h-3" />
                        <span>
                          Apply Removal
                          {state.pendingRemoverStrokes.length > 0
                            ? ` (${state.pendingRemoverStrokes.length})`
                            : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={state.pendingRemoverStrokes.length === 0}
                        onClick={onUndoPendingRemoval}
                        title="Undo last removal stroke"
                        aria-label="Undo removal stroke"
                        style={{
                          backgroundColor: colors.nestedElementSurface,
                          color: colors.textPrimary,
                          opacity:
                            state.pendingRemoverStrokes.length === 0 ? 0.45 : 1,
                        }}
                        className="py-1.5 px-2.5 inline-flex items-center justify-center gap-1 rounded-full text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                      >
                        <Undo2 className="w-3 h-3" />
                        <span>Undo</span>
                      </button>
                      <button
                        type="button"
                        disabled={state.pendingRemoverStrokes.length === 0}
                        onClick={onClearPendingRemovals}
                        title="Discard staged removal strokes"
                        aria-label="Discard staged removals"
                        style={{
                          backgroundColor: colors.buttonTertiarySubtle,
                          color: colors.buttonTertiaryText,
                          opacity:
                            state.pendingRemoverStrokes.length === 0 ? 0.45 : 1,
                        }}
                        className="py-1.5 px-2.5 inline-flex items-center justify-center gap-1 rounded-full text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                      >
                        <X className="w-3 h-3" />
                        <span>Clear</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Atmosphere, Fog & Preview Graphics Preset */}
        {activeTab === "atmosphere" && (
          <div className={twoColGrid}>
            <div
              style={{ backgroundColor: colors.cardSurface }}
              className={`${cardLeft("md:col-span-6")} p-3.5 flex flex-col justify-between gap-2.5`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className="text-xs font-semibold"
                  style={{ color: colors.textPrimary }}
                >
                  Lighting &amp; Atmosphere
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    title={state.fogEnabled ? "Fog On" : "Fog Off"}
                    aria-label="Toggle fog"
                    onClick={() =>
                      onUpdateState(
                        { fogEnabled: !state.fogEnabled },
                        { updateLighting: true }
                      )
                    }
                    style={{
                      backgroundColor: state.fogEnabled
                        ? colors.buttonPrimary
                        : colors.nestedElementSurface,
                      color: state.fogEnabled
                        ? colors.buttonPrimaryText
                        : colors.textPrimary,
                    }}
                    className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    <CloudFog className="w-3 h-3" />
                    <span>{state.fogEnabled ? "Fog On" : "Fog Off"}</span>
                  </button>
                  <button
                    type="button"
                    title={state.pollenEnabled ? "Pollen On" : "Pollen Off"}
                    aria-label="Toggle pollen"
                    onClick={() =>
                      onUpdateState({ pollenEnabled: !state.pollenEnabled })
                    }
                    style={{
                      backgroundColor: state.pollenEnabled
                        ? colors.buttonPrimary
                        : colors.nestedElementSurface,
                      color: state.pollenEnabled
                        ? colors.buttonPrimaryText
                        : colors.textPrimary,
                    }}
                    className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>{state.pollenEnabled ? "Pollen On" : "Pollen Off"}</span>
                  </button>
                </div>
              </div>

              <SegmentedSelector<LightingPresetId>
                ariaLabel="Lighting atmosphere"
                insideCard
                fullWidth
                value={state.lighting}
                options={[
                  {
                    value: "golden",
                    label: LIGHTING_CONFIGS.golden.label,
                    icon: <Sun className="w-3.5 h-3.5" />,
                  },
                  {
                    value: "misty",
                    label: LIGHTING_CONFIGS.misty.label,
                    icon: <CloudFog className="w-3.5 h-3.5" />,
                  },
                  {
                    value: "dusk",
                    label: LIGHTING_CONFIGS.dusk.label,
                    icon: <Moon className="w-3.5 h-3.5" />,
                  },
                ]}
                onChange={(lighting) =>
                  onUpdateState({ lighting }, { updateLighting: true })
                }
              />
            </div>

            <div
              style={{ backgroundColor: colors.cardSurface }}
              className={`${cardRight("md:col-span-6")} p-3.5 flex flex-col justify-between gap-2.5`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className="text-xs font-semibold"
                  style={{ color: colors.textPrimary }}
                >
                  Preview Graphics
                </span>
                <SegmentedSelector<GraphicsQuality>
                  ariaLabel="Preview graphics quality"
                  insideCard
                  compact
                  value={state.graphicsQuality}
                  options={[
                    {
                      value: "low",
                      label: "Low",
                      icon: <ArrowDown className="w-3 h-3" />,
                    },
                    {
                      value: "medium",
                      label: "Medium",
                      icon: <SlidersHorizontal className="w-3 h-3" />,
                    },
                    {
                      value: "high",
                      label: "High",
                      icon: <Sparkles className="w-3 h-3" />,
                    },
                  ]}
                  onChange={(graphicsQuality) =>
                    onUpdateState(
                      { graphicsQuality },
                      { rebuildWorld: true, updateGraphics: true }
                    )
                  }
                />
              </div>

              <div
                className={`grid ${
                  isSideDock ? "grid-cols-1 gap-y-2.5" : "grid-cols-2 gap-4"
                } items-center`}
              >
                <SliderRow
                  label="Global Tree Density"
                  valueLabel={`${state.density}%`}
                  min={10}
                  max={100}
                  step={1}
                  value={state.density}
                  onChange={(density) =>
                    onUpdateState({ density }, { rebuildWorld: true })
                  }
                />
                <SliderRow
                  label="Wind Strength"
                  valueLabel={`${state.wind}%`}
                  min={0}
                  max={100}
                  step={1}
                  value={state.wind}
                  onChange={(wind) => onUpdateState({ wind })}
                />
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: Tree Parameters */}
        {activeTab === "trees" && (
          <div
            style={{ backgroundColor: colors.cardSurface }}
            className={`rounded-[16px] p-3.5 grid ${
              isSideDock
                ? "grid-cols-1 gap-y-3"
                : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-5 gap-y-3"
            }`}
          >
            <SliderRow
              label="Pine / Broadleaf Mix"
              valueLabel={`${Math.round(state.pineRatio * 100)}% Pine`}
              min={0}
              max={100}
              step={1}
              value={Math.round(state.pineRatio * 100)}
              onChange={(pct) =>
                onUpdateState({ pineRatio: pct / 100 }, { rebuildWorld: true })
              }
            />
            <SliderRow
              label="Tree Height"
              valueLabel={`${state.treeHeightScale.toFixed(2)}×`}
              min={0.5}
              max={1.8}
              step={0.05}
              value={state.treeHeightScale}
              onChange={(treeHeightScale) =>
                onUpdateState(
                  { treeHeightScale },
                  { rebuildTreeGeos: true, rebuildWorld: true }
                )
              }
            />
            <SliderRow
              label="Canopy Spread"
              valueLabel={`${state.canopySpread.toFixed(2)}×`}
              min={0.5}
              max={1.75}
              step={0.05}
              value={state.canopySpread}
              onChange={(canopySpread) =>
                onUpdateState({ canopySpread }, { rebuildWorld: true })
              }
            />
            <SliderRow
              label="Trunk Thickness"
              valueLabel={`${state.trunkThickness.toFixed(2)}×`}
              min={0.5}
              max={1.8}
              step={0.05}
              value={state.trunkThickness}
              onChange={(trunkThickness) =>
                onUpdateState(
                  { trunkThickness },
                  { rebuildTreeGeos: true, rebuildWorld: true }
                )
              }
            />
            <SliderRow
              label="Foliage Fullness"
              valueLabel={`${Math.round(state.foliageDensity * 100)}%`}
              min={40}
              max={150}
              step={5}
              value={Math.round(state.foliageDensity * 100)}
              onChange={(pct) =>
                onUpdateState(
                  { foliageDensity: pct / 100 },
                  { rebuildTreeGeos: true, rebuildWorld: true }
                )
              }
            />
            <SliderRow
              label="Tree Spacing"
              valueLabel={`${state.treeSpacing.toFixed(2)}×`}
              min={0.6}
              max={1.8}
              step={0.05}
              value={state.treeSpacing}
              onChange={(treeSpacing) =>
                onUpdateState({ treeSpacing }, { rebuildWorld: true })
              }
            />
            <SliderRow
              label="Lilypad Quantity"
              valueLabel={`${Math.round(state.lilypadDensity * 100)}%`}
              min={0}
              max={200}
              step={5}
              value={Math.round(state.lilypadDensity * 100)}
              onChange={(pct) =>
                onUpdateState(
                  { lilypadDensity: pct / 100 },
                  { rebuildWorld: true }
                )
              }
            />
          </div>
        )}

        {/* Tab 4: Terrain, Paths & Mud/Biome Pools */}
        {activeTab === "terrain" && (
          <div className={twoColGrid}>
            <div
              style={{ backgroundColor: colors.cardSurface }}
              className={`${cardLeft("md:col-span-8")} p-3.5 flex flex-col ${
                isSideDock ? "" : "sm:flex-row"
              } gap-3.5`}
            >
              {/* Inline Clickable 8x8 Chunk Picker */}
              <div
                className={`w-full ${
                  isSideDock ? "" : "sm:w-[138px]"
                } shrink-0 flex flex-col justify-between gap-1.5`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="text-[11px] font-semibold"
                    style={{ color: colors.textPrimary }}
                  >
                    Chunks ({targetChunkKeys.length})
                  </span>
                  <button
                    type="button"
                    onClick={onToggleMultiChunkSelect}
                    title="Toggle multi-chunk selection (or hold Shift while clicking)"
                    aria-label="Toggle multi-chunk selection"
                    style={{
                      backgroundColor: multiChunkSelect
                        ? colors.buttonPrimary
                        : colors.nestedElementSurface,
                      color: multiChunkSelect
                        ? colors.buttonPrimaryText
                        : colors.textSecondary,
                    }}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold cursor-pointer transition-colors hover:opacity-90"
                  >
                    <Layers className="w-2.5 h-2.5" />
                    <span>Multi</span>
                  </button>
                </div>

                <div
                  style={{ backgroundColor: colors.nestedElementSurface }}
                  className={`grid grid-cols-8 gap-[3px] p-1.5 rounded-[12px] ${
                    isSideDock ? "max-w-[208px] w-full mx-auto" : ""
                  }`}
                  role="grid"
                  aria-label="Clickable chunk selector grid"
                >
                  {ALL_ZONE_COORDS.map((coord) => {
                    const z = state.zones[coord.key];
                    const isActive = Boolean(z);
                    const isSelected = targetChunkKeys.includes(coord.key);
                    const isCustom = Boolean(
                      z &&
                        (z.terrainRelief !== undefined ||
                          z.groundDetail !== undefined ||
                          z.pathCount !== undefined ||
                          z.mudCoverage !== undefined ||
                          z.puddleDepth !== undefined ||
                          z.puddleDepthMin !== undefined ||
                          z.puddleDepthMax !== undefined ||
                          z.puddleWidthScale !== undefined)
                    );
                    const biome = z ? BIOME_PRESETS[z.biome] : null;
                    return (
                      <button
                        key={coord.key}
                        type="button"
                        onClick={(e) => {
                          if (isActive) {
                            onSelectZone(
                              coord.key,
                              multiChunkSelect ||
                                e.shiftKey ||
                                e.ctrlKey ||
                                e.metaKey
                            );
                            onTerrainScopeChange("chunk");
                          } else {
                            onToggleExpandZone(coord.gx, coord.gz);
                            onTerrainScopeChange("chunk");
                          }
                        }}
                        title={
                          isActive && biome
                            ? `Chunk (${coord.gx}, ${coord.gz}) · ${biome.name}${
                                isCustom ? " (Customized)" : ""
                              } — Click to select for sliders`
                            : `Expand Chunk (${coord.gx}, ${coord.gz})`
                        }
                        style={{
                          backgroundColor: biome
                            ? biome.swatch
                            : colors.cardSurface,
                          opacity: isActive ? 1 : 0.25,
                          boxShadow: isSelected
                            ? `0 0 0 2px ${colors.buttonPrimary}, inset 0 0 0 1px #ffffff`
                            : undefined,
                        }}
                        className={`relative w-full aspect-square rounded-[3px] cursor-pointer transition-transform flex items-center justify-center ${
                          isSelected ? "z-10 scale-110" : "hover:opacity-85"
                        }`}
                      >
                        {isCustom && (
                          <span className="w-1 h-1 rounded-full bg-white shadow-sm" />
                        )}
                      </button>
                    );
                  })}
                </div>

                <span
                  className="text-[10px] leading-tight"
                  style={{ color: colors.textSecondary }}
                >
                  Click chunks here or in 3D
                </span>
              </div>

              {/* Per-Chunk / Global Terrain & Pool Sliders */}
              <div className="flex-1 min-w-0 flex flex-col justify-between gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <SegmentedSelector<"global" | "chunk">
                    ariaLabel="Terrain edit scope"
                    insideCard
                    compact
                    value={terrainScope}
                    onChange={onTerrainScopeChange}
                    options={[
                      {
                        value: "global",
                        label: "Global",
                        icon: <Globe className="w-3 h-3" />,
                      },
                      {
                        value: "chunk",
                        label:
                          targetChunkKeys.length > 1
                            ? `${targetChunkKeys.length} Chunks`
                            : `Chunk (${selectedCoord.gx},${selectedCoord.gz})`,
                        icon: <Grid2x2 className="w-3 h-3" />,
                      },
                    ]}
                  />

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const nextPick = !state.chunkPickActive;
                        onUpdateState(
                          { chunkPickActive: nextPick },
                          { updateSelectionOutline: true }
                        );
                        if (nextPick) onTerrainScopeChange("chunk");
                      }}
                      title="Click chunks directly in the 3D scene to select them"
                      aria-label="Pick 3D chunks"
                      style={{
                        backgroundColor: state.chunkPickActive
                          ? colors.buttonPrimary
                          : colors.nestedElementSurface,
                        color: state.chunkPickActive
                          ? colors.buttonPrimaryText
                          : colors.textPrimary,
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors hover:opacity-90"
                    >
                      <Crosshair className="w-3 h-3" />
                      <span>Pick 3D</span>
                    </button>

                    {isChunkScope && (
                      <button
                        type="button"
                        disabled={!hasChunkTerrainOverrides}
                        onClick={() => onResetZoneTerrain(targetChunkKeys)}
                        title="Reset chunk overrides"
                        aria-label="Reset chunk overrides"
                        style={{
                          backgroundColor: colors.buttonTertiarySubtle,
                          color: colors.buttonTertiaryText,
                          opacity: hasChunkTerrainOverrides ? 1 : 0.45,
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed hover:opacity-90"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset</span>
                      </button>
                    )}
                  </div>
                </div>

                <div
                  className={`grid ${
                    isSideDock
                      ? "grid-cols-1 gap-y-2.5"
                      : "grid-cols-2 sm:grid-cols-3 gap-x-3.5 gap-y-2.5"
                  }`}
                >
                  <SliderRow
                    label={
                      isChunkScope && primaryChunkCfg?.terrainRelief !== undefined
                        ? "Chunk Relief *"
                        : "Terrain Relief"
                    }
                    valueLabel={`${Math.round(effRelief * 100)}%`}
                    min={0}
                    max={200}
                    step={5}
                    value={Math.round(effRelief * 100)}
                    onChange={(pct) =>
                      isChunkScope
                        ? onUpdateZoneTerrain(targetChunkKeys, {
                            terrainRelief: pct / 100,
                          })
                        : onUpdateState(
                            { terrainRelief: pct / 100 },
                            { rebuildWorld: true }
                          )
                    }
                  />
                  <SliderRow
                    label={
                      isChunkScope && primaryChunkCfg?.groundDetail !== undefined
                        ? "Chunk Detail *"
                        : "Ground Detail"
                    }
                    valueLabel={`${Math.round(effDetail * 100)}%`}
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(effDetail * 100)}
                    onChange={(pct) =>
                      isChunkScope
                        ? onUpdateZoneTerrain(targetChunkKeys, {
                            groundDetail: pct / 100,
                          })
                        : onUpdateState(
                            { groundDetail: pct / 100 },
                            { rebuildWorld: true }
                          )
                    }
                  />
                  <SliderRow
                    label={
                      isChunkScope && primaryChunkCfg?.pathCount !== undefined
                        ? "Chunk Paths *"
                        : "Path Count"
                    }
                    valueLabel={
                      !isChunkScope && hasRemovedAutoPathsInRange
                        ? `${activeAutoPathCount}/${effPathCount} Paths`
                        : effPathCount === 1
                        ? "1 Path"
                        : `${effPathCount} Paths`
                    }
                    min={0}
                    max={5}
                    step={1}
                    value={effPathCount}
                    onChange={(pathCount) =>
                      isChunkScope
                        ? onUpdateZoneTerrain(targetChunkKeys, { pathCount })
                        : onUpdateState({ pathCount }, { rebuildWorld: true })
                    }
                  />
                  <SliderRow
                    label="Path Width"
                    valueLabel={`${state.pathWidth.toFixed(1)}m`}
                    min={1.2}
                    max={6.0}
                    step={0.1}
                    value={state.pathWidth}
                    onChange={(pathWidth) =>
                      onUpdateState({ pathWidth }, { rebuildWorld: true })
                    }
                  />
                  <SliderRow
                    label={
                      isChunkScope && primaryChunkCfg?.mudCoverage !== undefined
                        ? "Chunk Pools *"
                        : "Pool Coverage"
                    }
                    valueLabel={`${Math.round(effMudCoverage * 100)}%`}
                    min={0}
                    max={100}
                    step={1}
                    value={Math.round(effMudCoverage * 100)}
                    onChange={(pct) =>
                      isChunkScope
                        ? onUpdateZoneTerrain(targetChunkKeys, {
                            mudCoverage: pct / 100,
                          })
                        : onUpdateState(
                            { mudCoverage: pct / 100 },
                            { rebuildWorld: true }
                          )
                    }
                  />
                  <SliderRow
                    label={
                      isChunkScope &&
                      (primaryChunkCfg?.puddleDepthMin !== undefined ||
                        primaryChunkCfg?.puddleDepth !== undefined)
                        ? "Chunk Min Depth *"
                        : "Min Basin Depth"
                    }
                    valueLabel={`${effPuddleDepthMin.toFixed(2)}m`}
                    min={0.05}
                    max={12.0}
                    step={0.05}
                    value={effPuddleDepthMin}
                    onChange={(val) => {
                      const nextMax = Math.max(val, effPuddleDepthMax);
                      const nextMid = Number(((val + nextMax) * 0.5).toFixed(2));
                      if (isChunkScope) {
                        onUpdateZoneTerrain(targetChunkKeys, {
                          puddleDepthMin: val,
                          puddleDepthMax: nextMax,
                          puddleDepth: nextMid,
                        });
                      } else {
                        onUpdateState(
                          {
                            puddleDepthMin: val,
                            puddleDepthMax: nextMax,
                            puddleDepth: nextMid,
                          },
                          { rebuildWorld: true }
                        );
                      }
                    }}
                  />
                  <SliderRow
                    label={
                      isChunkScope &&
                      (primaryChunkCfg?.puddleDepthMax !== undefined ||
                        primaryChunkCfg?.puddleDepth !== undefined)
                        ? "Chunk Max Depth *"
                        : "Max Basin Depth"
                    }
                    valueLabel={`${effPuddleDepthMax.toFixed(2)}m`}
                    min={0.05}
                    max={12.0}
                    step={0.05}
                    value={effPuddleDepthMax}
                    onChange={(val) => {
                      const nextMin = Math.min(effPuddleDepthMin, val);
                      const nextMid = Number(((nextMin + val) * 0.5).toFixed(2));
                      if (isChunkScope) {
                        onUpdateZoneTerrain(targetChunkKeys, {
                          puddleDepthMin: nextMin,
                          puddleDepthMax: val,
                          puddleDepth: nextMid,
                        });
                      } else {
                        onUpdateState(
                          {
                            puddleDepthMin: nextMin,
                            puddleDepthMax: val,
                            puddleDepth: nextMid,
                          },
                          { rebuildWorld: true }
                        );
                      }
                    }}
                  />
                </div>

                {/* Procedural Mountain Range Generator (works for Global, 1 Chunk, or Multi-Selected Chunks) */}
                {(() => {
                  const mountainCount = state.landformFeatures.filter(
                    (f) => f.kind === "mountain"
                  ).length;
                  const targetLabel = isChunkScope
                    ? targetChunkKeys.length > 1
                      ? `${targetChunkKeys.length} Chunks`
                      : `Chunk (${selectedCoord.gx},${selectedCoord.gz})`
                    : "All Zones";
                  return (
                    <div
                      style={{ backgroundColor: colors.nestedElementSurface }}
                      className="rounded-[12px] p-2.5 flex flex-col gap-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="inline-flex items-center gap-1.5 min-w-0">
                          <Mountain
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: colors.textPrimary }}
                          />
                          <span
                            className="text-[11px] font-semibold truncate"
                            style={{ color: colors.textPrimary }}
                          >
                            Mountains · {targetLabel}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              onGenerateMountains(
                                isChunkScope ? targetChunkKeys : undefined
                              )
                            }
                            title={`Generate mountain range on ${targetLabel}`}
                            aria-label={`Generate mountains on ${targetLabel}`}
                            style={{
                              backgroundColor: colors.buttonPrimary,
                              color: colors.buttonPrimaryText,
                            }}
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-opacity hover:opacity-90"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>Generate</span>
                          </button>
                          {mountainCount > 0 && (
                            <button
                              type="button"
                              onClick={onClearMountains}
                              title="Clear generated mountains"
                              aria-label="Clear generated mountains"
                              style={{
                                backgroundColor: colors.cardSurface,
                                color: colors.textSecondary,
                              }}
                              className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold cursor-pointer transition-opacity hover:opacity-85"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Clear</span>
                            </button>
                          )}
                        </div>
                      </div>
                      <div
                        className={`grid ${
                          isSideDock
                            ? "grid-cols-1 gap-y-2"
                            : "grid-cols-2 gap-x-3.5 gap-y-2"
                        }`}
                      >
                        <SliderRow
                          label="Peak Height"
                          valueLabel={`${state.landformHeight.toFixed(0)}m`}
                          min={6}
                          max={34}
                          step={1}
                          value={state.landformHeight}
                          onChange={(landformHeight) =>
                            onUpdateState({ landformHeight })
                          }
                        />
                        <SliderRow
                          label="Ridge Crags"
                          valueLabel={`${Math.round(
                            state.landformRoughness * 100
                          )}%`}
                          min={10}
                          max={100}
                          step={5}
                          value={Math.round(state.landformRoughness * 100)}
                          onChange={(pct) =>
                            onUpdateState({ landformRoughness: pct / 100 })
                          }
                        />
                      </div>
                      <div
                        className={`grid ${
                          isSideDock
                            ? "grid-cols-1 gap-y-2"
                            : state.mountainPathsEnabled
                            ? "grid-cols-2 gap-x-3.5 gap-y-2"
                            : "grid-cols-1"
                        } items-center`}
                      >
                        <button
                          type="button"
                          aria-pressed={state.mountainPathsEnabled}
                          title="Carve multi-level terraced shelves with connecting mountain paths"
                          aria-label="Toggle terraced mountain paths"
                          onClick={() =>
                            onUpdateState(
                              {
                                mountainPathsEnabled: !state.mountainPathsEnabled,
                              },
                              { rebuildWorld: true }
                            )
                          }
                          style={{
                            backgroundColor: state.mountainPathsEnabled
                              ? colors.buttonPrimary
                              : colors.cardSurface,
                            color: state.mountainPathsEnabled
                              ? colors.buttonPrimaryText
                              : colors.textPrimary,
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer transition-colors hover:opacity-90"
                        >
                          <Route className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            {state.mountainPathsEnabled
                              ? `Mountain Paths: On (${state.mountainPathLevels} Levels)`
                              : "Mountain Level Paths: Off"}
                          </span>
                        </button>
                        {state.mountainPathsEnabled && (
                          <SliderRow
                            label="Path Levels"
                            valueLabel={`${state.mountainPathLevels} Levels`}
                            min={2}
                            max={5}
                            step={1}
                            value={state.mountainPathLevels}
                            onChange={(mountainPathLevels) =>
                              onUpdateState(
                                { mountainPathLevels },
                                { rebuildWorld: true }
                              )
                            }
                          />
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Per-Selected-Chunk Basin / Puddle Width Sliders */}
                {targetZoneConfigs.length > 0 && (() => {
                  const customizedChunks = targetZoneConfigs.filter(
                    (z) => z.puddleWidthScale !== undefined
                  );
                  return (
                    <div
                      style={{ backgroundColor: colors.nestedElementSurface }}
                      className="rounded-[12px] p-2.5 flex flex-col gap-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="inline-flex items-center gap-1.5 min-w-0">
                          <Waves
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: colors.textPrimary }}
                          />
                          <span
                            className="text-[11px] font-semibold truncate"
                            style={{ color: colors.textPrimary }}
                          >
                            Chunk Basin / Puddle Width ·{" "}
                            {targetZoneConfigs.length === 1
                              ? `Chunk (${targetZoneConfigs[0].gx},${targetZoneConfigs[0].gz})`
                              : `${targetZoneConfigs.length} Selected Chunks`}
                          </span>
                        </div>
                        {customizedChunks.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateZoneTerrain(targetChunkKeys, {
                                puddleWidthScale: undefined,
                              })
                            }
                            title="Reset selected chunks to global basin/puddle width"
                            aria-label="Reset selected chunk basin widths"
                            style={{
                              backgroundColor: colors.buttonTertiarySubtle,
                              color: colors.buttonTertiaryText,
                            }}
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold cursor-pointer transition-opacity hover:opacity-90 shrink-0"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            <span>Reset ({customizedChunks.length})</span>
                          </button>
                        )}
                      </div>

                      <div
                        className={`grid ${
                          isSideDock || targetZoneConfigs.length === 1
                            ? "grid-cols-1 gap-2"
                            : "grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-2"
                        } max-h-40 overflow-y-auto pr-0.5`}
                      >
                        {targetZoneConfigs.map((z) => {
                          const zKey = `${z.gx},${z.gz}` as ZoneKey;
                          const biome =
                            BIOME_PRESETS[z.biome] ?? BIOME_PRESETS.sylvan;
                          const hasCustomWidth =
                            z.puddleWidthScale !== undefined;
                          const effScale =
                            z.puddleWidthScale ?? state.craterRadiusScale;
                          const approxMeters = effScale * 5.4;

                          return (
                            <div
                              key={zKey}
                              className="flex flex-col gap-1 min-w-0"
                            >
                              <div className="flex items-center justify-between gap-1.5 text-[11px] min-w-0">
                                <div className="inline-flex items-center gap-1.5 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => onFocusZone(zKey)}
                                    title={`Focus camera on Chunk (${z.gx},${z.gz})`}
                                    aria-label={`Focus Chunk (${z.gx},${z.gz})`}
                                    className="w-2.5 h-2.5 rounded-full shrink-0 cursor-pointer ring-1 ring-white/30"
                                    style={{ backgroundColor: biome.swatch }}
                                  />
                                  <span
                                    className="truncate font-medium"
                                    style={{ color: colors.textSecondary }}
                                    title={`Chunk (${z.gx},${z.gz}) · ${biome.name}`}
                                  >
                                    Chunk ({z.gx},{z.gz}) · {biome.shortName}
                                    {hasCustomWidth ? " *" : ""}
                                  </span>
                                </div>
                                <div className="inline-flex items-center gap-1 shrink-0">
                                  {hasCustomWidth && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateZoneTerrain(zKey, {
                                          puddleWidthScale: undefined,
                                        })
                                      }
                                      title={`Reset Chunk (${z.gx},${z.gz}) width to global (${state.craterRadiusScale.toFixed(2)}×)`}
                                      aria-label={`Reset Chunk (${z.gx},${z.gz}) basin width`}
                                      style={{ color: colors.textSecondary }}
                                      className="p-0.5 rounded hover:opacity-100 opacity-75 cursor-pointer"
                                    >
                                      <RotateCcw className="w-2.5 h-2.5" />
                                    </button>
                                  )}
                                  <span
                                    className="font-mono font-semibold tabular-nums whitespace-nowrap"
                                    style={{ color: colors.textPrimary }}
                                  >
                                    {effScale.toFixed(2)}× (~
                                    {approxMeters.toFixed(1)}m)
                                  </span>
                                </div>
                              </div>
                              <input
                                type="range"
                                className="sylvan-slider w-full"
                                aria-label={`Chunk (${z.gx},${z.gz}) basin and puddle width`}
                                min={0.45}
                                max={6.0}
                                step={0.05}
                                value={effScale}
                                onChange={(e) =>
                                  onUpdateZoneTerrain(zKey, {
                                    puddleWidthScale: Number(e.target.value),
                                  })
                                }
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {/* Per-Auto-Puddle / Basin Width Sliders */}
                {state.puddleMode !== "custom" && (() => {
                  const visiblePuddles = isChunkScope
                    ? autoPuddles.filter((p) =>
                        targetChunkKeys.includes(p.zoneKey)
                      )
                    : autoPuddles;
                  const multiZoneWorld = Object.keys(state.zones).length > 1;
                  const widthOverrides = state.autoPuddleWidths ?? {};
                  const customizedVisible = visiblePuddles.filter(
                    (p) => widthOverrides[p.id] !== undefined
                  );
                  const targetLabel = isChunkScope
                    ? targetChunkKeys.length > 1
                      ? `${targetChunkKeys.length} Chunks`
                      : `Chunk (${selectedCoord.gx},${selectedCoord.gz})`
                    : "All Zones";

                  return (
                    <div
                      style={{ backgroundColor: colors.nestedElementSurface }}
                      className="rounded-[12px] p-2.5 flex flex-col gap-2"
                      onMouseLeave={() => onHighlightPuddle(null)}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="inline-flex items-center gap-1.5 min-w-0">
                          <Droplets
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: colors.textPrimary }}
                          />
                          <span
                            className="text-[11px] font-semibold truncate"
                            style={{ color: colors.textPrimary }}
                          >
                            Auto Basins / Puddles Width · {targetLabel} (
                            {visiblePuddles.length})
                          </span>
                        </div>
                        {customizedVisible.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const next = { ...widthOverrides };
                              for (const p of visiblePuddles) {
                                delete next[p.id];
                              }
                              onHighlightPuddle(null);
                              onUpdateState(
                                { autoPuddleWidths: next },
                                { rebuildWorld: true }
                              );
                            }}
                            title="Reset visible auto basin/puddle widths to defaults"
                            aria-label="Reset auto basin and puddle widths"
                            style={{
                              backgroundColor: colors.buttonTertiarySubtle,
                              color: colors.buttonTertiaryText,
                            }}
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold cursor-pointer transition-opacity hover:opacity-90 shrink-0"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            <span>Reset ({customizedVisible.length})</span>
                          </button>
                        )}
                      </div>

                      {visiblePuddles.length === 0 ? (
                        <p
                          className="text-[10.5px] leading-snug"
                          style={{ color: colors.textSecondary }}
                        >
                          No auto basins/puddles in {targetLabel.toLowerCase()}.
                          Increase Pool Coverage and click Apply to generate them.
                        </p>
                      ) : (
                        <div
                          className={`grid ${
                            isSideDock
                              ? "grid-cols-1 gap-2"
                              : "grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-2"
                          } max-h-44 overflow-y-auto pr-0.5`}
                        >
                          {visiblePuddles.map((p) => {
                            const hasOverride =
                              typeof widthOverrides[p.id] === "number" &&
                              Number.isFinite(widthOverrides[p.id]);
                            const effWidth = hasOverride
                              ? widthOverrides[p.id]
                              : p.width;
                            const biomePreset =
                              BIOME_PRESETS[p.biome] ?? BIOME_PRESETS.sylvan;
                            const puddleLabel = `${biomePreset.puddleLabel} #${
                              p.indexInZone + 1
                            }`;
                            const zoneTag =
                              !isChunkScope && multiZoneWorld
                                ? ` (${p.zoneKey})`
                                : isChunkScope && targetChunkKeys.length > 1
                                ? ` (${p.zoneKey})`
                                : "";

                            return (
                              <div
                                key={p.id}
                                className="flex flex-col gap-1 min-w-0"
                                onMouseEnter={() =>
                                  onHighlightPuddle({
                                    x: p.x,
                                    z: p.z,
                                    width: effWidth,
                                  })
                                }
                              >
                                <div className="flex items-center justify-between gap-1.5 text-[11px] min-w-0">
                                  <div className="inline-flex items-center gap-1 min-w-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onFocusPuddle(p.x, p.z, effWidth)
                                      }
                                      title={`Focus camera on ${puddleLabel}${zoneTag}`}
                                      aria-label={`Focus ${puddleLabel}${zoneTag}`}
                                      style={{ color: colors.textSecondary }}
                                      className="p-0.5 rounded hover:opacity-100 opacity-75 cursor-pointer shrink-0"
                                    >
                                      <Crosshair className="w-3 h-3" />
                                    </button>
                                    <span
                                      className="truncate font-medium"
                                      style={{ color: colors.textSecondary }}
                                      title={`${puddleLabel}${zoneTag}`}
                                    >
                                      {puddleLabel}
                                      {zoneTag}
                                      {hasOverride ? " *" : ""}
                                    </span>
                                  </div>
                                  <div className="inline-flex items-center gap-1 shrink-0">
                                    {hasOverride && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const next = { ...widthOverrides };
                                          delete next[p.id];
                                          onHighlightPuddle({
                                            x: p.x,
                                            z: p.z,
                                            width: p.defaultWidth,
                                          });
                                          onUpdateState(
                                            { autoPuddleWidths: next },
                                            { rebuildWorld: true }
                                          );
                                        }}
                                        title={`Reset ${puddleLabel} width to ${p.defaultWidth.toFixed(1)}m`}
                                        aria-label={`Reset ${puddleLabel} width`}
                                        style={{ color: colors.textSecondary }}
                                        className="p-0.5 rounded hover:opacity-100 opacity-75 cursor-pointer"
                                      >
                                        <RotateCcw className="w-2.5 h-2.5" />
                                      </button>
                                    )}
                                    <span
                                      className="font-mono font-semibold tabular-nums whitespace-nowrap"
                                      style={{ color: colors.textPrimary }}
                                    >
                                      {effWidth.toFixed(1)}m
                                    </span>
                                  </div>
                                </div>
                                <input
                                  type="range"
                                  className="sylvan-slider w-full"
                                  aria-label={`${puddleLabel}${zoneTag} basin and puddle width`}
                                  min={2.2}
                                  max={32.0}
                                  step={0.2}
                                  value={effWidth}
                                  onChange={(e) => {
                                    const nextW = Number(e.target.value);
                                    onHighlightPuddle({
                                      x: p.x,
                                      z: p.z,
                                      width: nextW,
                                    });
                                    onUpdateState(
                                      {
                                        autoPuddleWidths: {
                                          ...widthOverrides,
                                          [p.id]: nextW,
                                        },
                                      },
                                      { rebuildWorld: true }
                                    );
                                  }}
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>

            <div
              style={{ backgroundColor: colors.cardSurface }}
              className={`${cardRight("md:col-span-4")} p-3.5 flex flex-col justify-between gap-2.5`}
            >
              <div className="flex flex-col gap-2.5">
                {(() => {
                  const zoneCount = Math.max(1, Object.keys(state.zones).length);
                  const segs = getZoneTerrainSegments(
                    zoneCount,
                    state.graphicsQuality,
                    state.terrainSubdiv
                  );
                  const trisK = Math.round((segs * segs * 2) / 1000);
                  return (
                    <SliderRow
                      label="Terrain Polygons"
                      valueLabel={`${segs}² (${trisK}k tris)`}
                      min={0.5}
                      max={2.0}
                      step={0.25}
                      value={state.terrainSubdiv ?? 1.0}
                      onChange={(terrainSubdiv) =>
                        onUpdateState({ terrainSubdiv }, { rebuildWorld: true })
                      }
                    />
                  );
                })()}
                <div
                  className={`grid ${
                    isSideDock ? "grid-cols-1 gap-y-2.5" : "grid-cols-2 gap-3"
                  }`}
                >
                  <SliderRow
                    label="Crater Radius"
                    valueLabel={`${state.craterRadiusScale.toFixed(2)}×`}
                    min={0.45}
                    max={6.0}
                    step={0.05}
                    value={state.craterRadiusScale}
                    onChange={(craterRadiusScale) =>
                      onUpdateState({ craterRadiusScale }, { rebuildWorld: true })
                    }
                  />
                  <SliderRow
                    label="Subdivide Pools"
                    valueLabel={`${state.mudSubdiv}× (${state.mudSubdiv * 4}²)`}
                    min={1}
                    max={24}
                    step={1}
                    value={state.mudSubdiv}
                    onChange={(mudSubdiv) =>
                      onUpdateState({ mudSubdiv }, { rebuildWorld: true })
                    }
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span style={{ color: colors.textSecondary }}>
                    Pool Placement
                  </span>
                  {state.puddleMode === "custom" &&
                    (state.customPuddles.length > 0 ||
                      state.pendingCustomPuddles.length > 0) && (
                      <button
                        type="button"
                        title={`Clear (${state.customPuddles.length})`}
                        aria-label="Clear custom pools"
                        onClick={() => {
                          onClearPendingPuddles();
                          if (state.customPuddles.length > 0) {
                            onUpdateState(
                              { customPuddles: [] },
                              { rebuildWorld: true }
                            );
                          }
                        }}
                        style={{ color: colors.textPrimary }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold hover:opacity-80 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>
                          Clear ({state.customPuddles.length}
                          {state.pendingCustomPuddles.length > 0
                            ? `+${state.pendingCustomPuddles.length}`
                            : ""}
                          )
                        </span>
                      </button>
                    )}
                </div>

                <SegmentedSelector<PuddleMode>
                  ariaLabel="Pool placement mode"
                  insideCard
                  compact
                  fullWidth
                  value={state.puddleMode}
                  options={[
                    {
                      value: "auto",
                      label: "Auto",
                      icon: <Sparkles className="w-3 h-3" />,
                    },
                    {
                      value: "meadow",
                      label: "Meadow",
                      icon: <Sprout className="w-3 h-3" />,
                    },
                    {
                      value: "custom",
                      label: "Click Map",
                      icon: <MapPin className="w-3 h-3" />,
                    },
                  ]}
                  onChange={(puddleMode) =>
                    onUpdateState({ puddleMode }, { rebuildWorld: true })
                  }
                />

                {state.pendingCustomPuddles.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={onApplyPendingPuddles}
                      title="Apply staged custom pools to terrain"
                      aria-label="Apply staged custom pools"
                      style={{
                        backgroundColor: colors.buttonPrimary,
                        color: colors.buttonPrimaryText,
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold cursor-pointer hover:opacity-90"
                    >
                      <Check className="w-3 h-3 shrink-0" />
                      <span>
                        Apply Pools ({state.pendingCustomPuddles.length})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={onClearPendingPuddles}
                      title="Discard staged pools"
                      aria-label="Discard staged pools"
                      style={{
                        backgroundColor: colors.buttonTertiarySubtle,
                        color: colors.buttonTertiaryText,
                      }}
                      className="inline-flex items-center justify-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer hover:opacity-90"
                    >
                      <X className="w-3 h-3 shrink-0" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  title="Separate Mud, Water & Ice into Mud1/Water1/Ice1 groups"
                  aria-label="Toggle separate Mud, Water, and Ice zones"
                  aria-pressed={state.separateSurfaceZones}
                  onClick={() =>
                    onUpdateState(
                      { separateSurfaceZones: !state.separateSurfaceZones },
                      { rebuildWorld: true }
                    )
                  }
                  style={{
                    backgroundColor: state.separateSurfaceZones
                      ? colors.buttonPrimary
                      : colors.nestedElementSurface,
                    color: state.separateSurfaceZones
                      ? colors.buttonPrimaryText
                      : colors.textPrimary,
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold cursor-pointer transition-colors hover:opacity-90"
                >
                  <Layers className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {state.separateSurfaceZones
                      ? "Separate Zones: On"
                      : "Separate Mud / Water / Ice"}
                  </span>
                </button>

                <button
                  type="button"
                  title="Keep paths, rivers, and pools fixed in place when regenerating the world"
                  aria-label="Keep elements in place when regenerating"
                  aria-pressed={state.keepElementsInPlace}
                  onClick={onToggleKeepElementsInPlace}
                  style={{
                    backgroundColor: state.keepElementsInPlace
                      ? colors.buttonPrimary
                      : colors.nestedElementSurface,
                    color: state.keepElementsInPlace
                      ? colors.buttonPrimaryText
                      : colors.textPrimary,
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold cursor-pointer transition-colors hover:opacity-90"
                >
                  {state.keepElementsInPlace ? (
                    <Lock className="w-3 h-3 shrink-0" />
                  ) : (
                    <Unlock className="w-3 h-3 shrink-0" />
                  )}
                  <span className="truncate">
                    {state.keepElementsInPlace
                      ? "Keep Elements in Place: On"
                      : "Keep Elements in Place: Off"}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tab 5: Save & Load Projects, Material Studio & 3D Asset Exports */}
        {activeTab === "materials" && (
          <div className={twoColGrid}>
            {/* Card 1: Save & Load Projects + JSON Backup */}
            <div
              style={{ backgroundColor: colors.cardSurface }}
              className={`${cardLeft("md:col-span-5")} p-3 flex flex-col justify-between gap-2`}
            >
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder={`TerraGen Seed #${state.seed}...`}
                  style={{
                    backgroundColor: colors.nestedElementSurface,
                    color: colors.textPrimary,
                  }}
                  className="flex-1 min-w-0 rounded-full px-3 py-1 text-[11px] outline-none placeholder:opacity-60"
                />
                <button
                  type="button"
                  title="Save project"
                  aria-label="Save project"
                  onClick={() => {
                    onSaveProject(projectName);
                    setProjectName("");
                  }}
                  style={{
                    backgroundColor: colors.buttonPrimary,
                    color: colors.buttonPrimaryText,
                  }}
                  className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold cursor-pointer hover:opacity-90 shrink-0"
                >
                  <Save className="w-3 h-3" />
                  <span>Save</span>
                </button>
              </div>

              <div className="max-h-[96px] overflow-y-auto flex flex-col gap-[3px] pr-0.5">
                {savedProjects.length === 0 ? (
                  <p
                    className="text-[11px] py-3 text-center"
                    style={{ color: colors.textSecondary }}
                  >
                    No saved worlds yet. Save a snapshot or export .JSON.
                  </p>
                ) : (
                  savedProjects.map((proj) => (
                    <div
                      key={proj.id}
                      style={{ backgroundColor: colors.nestedElementSurface }}
                      className="rounded-[8px] px-2.5 py-1 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div
                          className="text-[11px] font-semibold truncate"
                          style={{ color: colors.textPrimary }}
                        >
                          {proj.name}
                        </div>
                        <div
                          className="text-[10px] font-mono-tabular truncate"
                          style={{ color: colors.textSecondary }}
                        >
                          #{proj.state.seed} · {Object.keys(proj.state.zones).length}z ·{" "}
                          {new Date(proj.savedAt).toLocaleDateString()}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          title={`Load ${proj.name}`}
                          aria-label={`Load ${proj.name}`}
                          onClick={() => onLoadProject(proj)}
                          style={{
                            backgroundColor: colors.buttonPrimary,
                            color: colors.buttonPrimaryText,
                          }}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold cursor-pointer hover:opacity-90"
                        >
                          <FolderOpen className="w-2.5 h-2.5" />
                          <span>Load</span>
                        </button>
                        <button
                          type="button"
                          title={`Delete ${proj.name}`}
                          aria-label={`Delete ${proj.name}`}
                          onClick={() => onDeleteProject(proj.id)}
                          style={{ color: colors.textSecondary }}
                          className="p-1 rounded-full cursor-pointer hover:opacity-80"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  title="Backup .JSON"
                  aria-label="Backup .JSON"
                  onClick={() => onExportProjectJson(projectName)}
                  style={{
                    backgroundColor: colors.nestedElementSurface,
                    color: colors.textPrimary,
                  }}
                  className="inline-flex items-center justify-center gap-1 rounded-full py-1 text-[11px] font-semibold cursor-pointer hover:opacity-85"
                >
                  <Download className="w-3 h-3" />
                  <span>Backup .JSON</span>
                </button>
                <button
                  type="button"
                  title="Import .JSON"
                  aria-label="Import .JSON"
                  onClick={() => {
                    if (isTauriRuntime()) {
                      void pickJsonProjectFile()
                        .then((file) => {
                          if (file) onImportProjectJson(file);
                        })
                        .catch((err) => {
                          console.error("JSON import failed:", err);
                        });
                    } else {
                      jsonInputRef.current?.click();
                    }
                  }}
                  style={{
                    backgroundColor: colors.buttonTertiarySubtle,
                    color: colors.buttonTertiaryText,
                  }}
                  className="inline-flex items-center justify-center gap-1 rounded-full py-1 text-[11px] font-semibold cursor-pointer hover:opacity-90"
                >
                  <Upload className="w-3 h-3" />
                  <span>Import .JSON</span>
                </button>
              </div>
            </div>

            {/* Card 2: Material Studio */}
            <div
              style={{ backgroundColor: colors.cardSurface }}
              className={`${cardMiddle("md:col-span-4")} p-3 flex flex-col justify-between gap-2`}
            >
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Material surface target"
                  value={matTarget}
                  onChange={(e) =>
                    onMatTargetChange(e.target.value as TextureTargetId)
                  }
                  style={{
                    backgroundColor: colors.nestedElementSurface,
                    color: colors.textPrimary,
                  }}
                  className="rounded-full px-2.5 py-1 text-[11px] font-semibold outline-none cursor-pointer max-w-[140px]"
                >
                  <option value="terrain">Terrain Ground</option>
                  <option value="path">Footpath</option>
                  <option value="mud">Pool Surface</option>
                  <option value="bark">Tree Bark</option>
                  <option value="pine">Pine Needles</option>
                  <option value="broadleaf">Broadleaf</option>
                  <option value="rock">Granite Rocks</option>
                </select>

                <input
                  type="text"
                  value={matKeywords}
                  onChange={(e) => onMatKeywordsChange(e.target.value)}
                  placeholder="Tint keywords..."
                  style={{
                    backgroundColor: colors.nestedElementSurface,
                    color: colors.textPrimary,
                  }}
                  className="flex-1 min-w-0 rounded-full px-2.5 py-1 text-[11px] outline-none placeholder:opacity-60"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {MATERIAL_STYLE_PRESETS.map((preset) => {
                  const active = matStyle === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.label}
                      aria-label={preset.label}
                      onClick={() => onMatStyleChange(preset.id)}
                      style={{
                        backgroundColor: active
                          ? colors.buttonPrimary
                          : colors.nestedElementSurface,
                        color: active
                          ? colors.buttonPrimaryText
                          : colors.textPrimary,
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold cursor-pointer transition-colors"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: preset.swatch }}
                      />
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className={isSideDock ? "flex-1 min-w-[110px]" : "w-28"}>
                  <SliderRow
                    label="Tile"
                    valueLabel={`${state.groundTiling}×`}
                    min={2}
                    max={32}
                    step={1}
                    value={state.groundTiling}
                    onChange={(groundTiling) =>
                      onUpdateState({ groundTiling }, { rebuildWorld: true })
                    }
                  />
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="Synthesize seamless material"
                    aria-label="Synthesize seamless material"
                    onClick={() =>
                      onApplyMaterialStyle(matTarget, matStyle, matKeywords)
                    }
                    style={{
                      backgroundColor: colors.buttonPrimary,
                      color: colors.buttonPrimaryText,
                    }}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold cursor-pointer hover:opacity-90"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Synth</span>
                  </button>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onUploadTexture(matTarget, f);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    title="Upload custom tile"
                    aria-label="Upload custom tile"
                    onClick={() => fileInputRef.current?.click()}
                    style={{
                      backgroundColor: colors.buttonTertiarySubtle,
                      color: colors.buttonTertiaryText,
                    }}
                    className="rounded-full w-7 h-7 p-0 inline-flex items-center justify-center cursor-pointer hover:opacity-90"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    title="Reset materials"
                    aria-label="Reset materials"
                    onClick={onResetMaterials}
                    style={{
                      backgroundColor: colors.nestedElementSurface,
                      color: colors.textPrimary,
                    }}
                    className="rounded-full w-7 h-7 p-0 inline-flex items-center justify-center cursor-pointer hover:opacity-85"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Card 3: 3D Asset Exports */}
            <div
              style={{ backgroundColor: colors.cardSurface }}
              className={`${cardRight("md:col-span-3")} p-3 flex flex-col justify-between gap-2`}
            >
              <div>
                <div
                  className="text-xs font-semibold"
                  style={{ color: colors.textPrimary }}
                >
                  Export 3D Assets
                </div>
                <p
                  className="text-[10px] mt-0.5 leading-snug"
                  style={{ color: colors.textSecondary }}
                >
                  Unity .MAT includes only assigned textures at the chosen
                  resolution.
                </p>
              </div>

              <div className="flex flex-col gap-1">
                {(
                  [
                    { key: "terrain", label: "Terrain" },
                    { key: "water", label: "Water" },
                    { key: "foliage", label: "Foliage" },
                    { key: "rocks", label: "Rocks" },
                  ] as const
                ).map((row) => (
                  <div
                    key={row.key}
                    className="flex items-center justify-between gap-1.5"
                  >
                    <span
                      className="text-[10px] font-medium shrink-0"
                      style={{ color: colors.textSecondary }}
                    >
                      {row.label}
                    </span>
                    <SegmentedSelector<string>
                      compact
                      insideCard
                      value={String(exportQuality[row.key])}
                      onChange={(val) =>
                        onExportQualityChange({
                          ...exportQuality,
                          [row.key]: Number(val) as ExportTextureResolution,
                        })
                      }
                      options={[
                        { value: "512", label: "512" },
                        { value: "1024", label: "1K" },
                        { value: "2048", label: "2K" },
                        { value: "4096", label: "4K" },
                      ]}
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  title="Export separate Mud, Water & Ice groups (Mud1, Water1, Ice1...)"
                  aria-label="Toggle separate Mud, Water, and Ice export groups"
                  aria-pressed={state.separateSurfaceZones}
                  onClick={() =>
                    onUpdateState(
                      { separateSurfaceZones: !state.separateSurfaceZones },
                      { rebuildWorld: true }
                    )
                  }
                  style={{
                    backgroundColor: state.separateSurfaceZones
                      ? colors.buttonPrimary
                      : colors.nestedElementSurface,
                    color: state.separateSurfaceZones
                      ? colors.buttonPrimaryText
                      : colors.textPrimary,
                  }}
                  className="w-full py-1 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-full text-[10px] font-semibold cursor-pointer transition-colors hover:opacity-90"
                >
                  <Layers className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {state.separateSurfaceZones
                      ? "Mud / Water / Ice Split: On"
                      : "Split Mud / Water / Ice"}
                  </span>
                </button>
                <button
                  type="button"
                  title="Export .GLB"
                  aria-label="Export .GLB"
                  onClick={onExportGLB}
                  style={{
                    backgroundColor: colors.buttonPrimary,
                    color: colors.buttonPrimaryText,
                  }}
                  className="w-full py-1.5 inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-semibold cursor-pointer hover:opacity-90"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export .GLB</span>
                </button>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    title="Export .FBX"
                    aria-label="Export .FBX"
                    onClick={onExportFBX}
                    style={{
                      backgroundColor: colors.nestedElementSurface,
                      color: colors.textPrimary,
                    }}
                    className="inline-flex items-center justify-center gap-1 rounded-full py-1 text-[10px] font-semibold cursor-pointer hover:opacity-85"
                  >
                    <Box className="w-3 h-3" />
                    <span>.FBX</span>
                  </button>
                  <button
                    type="button"
                    title="Export Unity .MAT with assigned textures"
                    aria-label="Export .MAT"
                    onClick={onExportMat}
                    style={{
                      backgroundColor: colors.nestedElementSurface,
                      color: colors.textPrimary,
                    }}
                    className="inline-flex items-center justify-center gap-1 rounded-full py-1 text-[10px] font-semibold cursor-pointer hover:opacity-85"
                  >
                    <Layers className="w-3 h-3" />
                    <span>.MAT</span>
                  </button>
                  <button
                    type="button"
                    title="Export Textures .ZIP"
                    aria-label="Export Textures .ZIP"
                    onClick={onExportZip}
                    style={{
                      backgroundColor: colors.nestedElementSurface,
                      color: colors.textPrimary,
                    }}
                    className="inline-flex items-center justify-center gap-1 rounded-full py-1 text-[10px] font-semibold cursor-pointer hover:opacity-85"
                  >
                    <Package className="w-3 h-3" />
                    <span>.ZIP</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 7: Settings */}
        {activeTab === "settings" && (
          <div className={twoColGrid}>
            {/* Left Card: Interface & Dock Layout */}
            <div
              style={{ backgroundColor: colors.cardSurface }}
              className={`${cardLeft("md:col-span-6")} p-3.5 flex flex-col justify-between gap-3`}
            >
              <div>
                <div
                  className="text-xs font-semibold"
                  style={{ color: colors.textPrimary }}
                >
                  Interface &amp; Dock Layout
                </div>
                <p
                  className="text-[11px] mt-0.5"
                  style={{ color: colors.textSecondary }}
                >
                  Move controls, toggle minimal rail modes, and customize icon display.
                </p>
              </div>

              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="text-[11px] font-medium"
                    style={{ color: colors.textSecondary }}
                  >
                    Dock Position
                  </span>
                  <SegmentedSelector<DockPosition>
                    ariaLabel="Dock position setting"
                    insideCard
                    compact
                    value={dockPosition}
                    onChange={onDockPositionChange}
                    options={[
                      {
                        value: "left",
                        label: "Left",
                        icon: <PanelLeft className="w-3 h-3" />,
                      },
                      {
                        value: "bottom",
                        label: "Bottom",
                        icon: <PanelBottom className="w-3 h-3" />,
                      },
                      {
                        value: "right",
                        label: "Right",
                        icon: <PanelRight className="w-3 h-3" />,
                      },
                    ]}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="text-[11px] font-medium"
                    style={{ color: colors.textSecondary }}
                  >
                    Theme Mode
                  </span>
                  <SegmentedSelector<ThemeMode>
                    ariaLabel="Theme mode setting"
                    insideCard
                    compact
                    value={mode}
                    onChange={(nextMode) => {
                      if (nextMode !== mode) toggleMode();
                    }}
                    options={[
                      {
                        value: "dark",
                        label: "Dark",
                        icon: <Moon className="w-3 h-3" />,
                      },
                      {
                        value: "light",
                        label: "Light",
                        icon: <Sun className="w-3 h-3" />,
                      },
                    ]}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="text-[11px] font-medium"
                    style={{ color: colors.textSecondary }}
                  >
                    Tab Display
                  </span>
                  <button
                    type="button"
                    title="Show round icon-only tabs"
                    aria-label="Icons Only tabs"
                    aria-pressed={iconsOnly}
                    onClick={onToggleIconsOnly}
                    style={{
                      backgroundColor: iconsOnly
                        ? colors.buttonPrimary
                        : colors.nestedElementSurface,
                      color: iconsOnly
                        ? colors.buttonPrimaryText
                        : colors.textPrimary,
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold cursor-pointer hover:opacity-90"
                  >
                    <Shapes className="w-3.5 h-3.5" />
                    <span>Icons Only</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Right Card: Viewport, Graphics & World */}
            <div
              style={{ backgroundColor: colors.cardSurface }}
              className={`${cardRight("md:col-span-6")} p-3.5 flex flex-col justify-between gap-3`}
            >
              <div>
                <div
                  className="text-xs font-semibold"
                  style={{ color: colors.textPrimary }}
                >
                  Viewport &amp; World Preferences
                </div>
                <p
                  className="text-[11px] mt-0.5"
                  style={{ color: colors.textSecondary }}
                >
                  Tune preview quality, camera presets, atmospheric toggles, and seed.
                </p>
              </div>

              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="text-[11px] font-medium"
                    style={{ color: colors.textSecondary }}
                  >
                    Preview Graphics
                  </span>
                  <SegmentedSelector<GraphicsQuality>
                    ariaLabel="Preview graphics quality setting"
                    insideCard
                    compact
                    value={state.graphicsQuality}
                    options={[
                      {
                        value: "low",
                        label: "Low",
                        icon: <ArrowDown className="w-3 h-3" />,
                      },
                      {
                        value: "medium",
                        label: "Medium",
                        icon: <SlidersHorizontal className="w-3 h-3" />,
                      },
                      {
                        value: "high",
                        label: "High",
                        icon: <Sparkles className="w-3 h-3" />,
                      },
                    ]}
                    onChange={(graphicsQuality) =>
                      onUpdateState(
                        { graphicsQuality },
                        { rebuildWorld: true, updateGraphics: true }
                      )
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="text-[11px] font-medium"
                    style={{ color: colors.textSecondary }}
                  >
                    Camera Preset
                  </span>
                  <SegmentedSelector<CameraPresetId>
                    ariaLabel="Camera view presets setting"
                    insideCard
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
                    onChange={onCameraPreset}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      title={state.fogEnabled ? "Fog On" : "Fog Off"}
                      aria-label="Toggle atmospheric fog"
                      onClick={() =>
                        onUpdateState(
                          { fogEnabled: !state.fogEnabled },
                          { updateLighting: true }
                        )
                      }
                      style={{
                        backgroundColor: state.fogEnabled
                          ? colors.buttonPrimary
                          : colors.nestedElementSurface,
                        color: state.fogEnabled
                          ? colors.buttonPrimaryText
                          : colors.textPrimary,
                      }}
                      className="inline-flex items-center justify-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold cursor-pointer hover:opacity-90"
                    >
                      <CloudFog className="w-3 h-3" />
                      <span>{state.fogEnabled ? "Fog On" : "Fog Off"}</span>
                    </button>
                    <button
                      type="button"
                      title={state.pollenEnabled ? "Pollen On" : "Pollen Off"}
                      aria-label="Toggle fireflies and pollen"
                      onClick={() =>
                        onUpdateState({ pollenEnabled: !state.pollenEnabled })
                      }
                      style={{
                        backgroundColor: state.pollenEnabled
                          ? colors.buttonPrimary
                          : colors.nestedElementSurface,
                        color: state.pollenEnabled
                          ? colors.buttonPrimaryText
                          : colors.textPrimary,
                      }}
                      className="inline-flex items-center justify-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold cursor-pointer hover:opacity-90"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>
                        {state.pollenEnabled ? "Pollen On" : "Pollen Off"}
                      </span>
                    </button>
                  </div>

                  <button
                    type="button"
                    title={`Regenerate world (Seed #${state.seed})`}
                    aria-label="Regenerate world seed"
                    onClick={onRegenerate}
                    style={{
                      backgroundColor: colors.buttonTertiarySubtle,
                      color: colors.buttonTertiaryText,
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold cursor-pointer hover:opacity-90"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>New Seed #{state.seed}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
    </>
  );

  const applyActionBar = (compact: boolean) => (
    <div className="flex items-center gap-1.5 shrink-0">
      {hasPendingChanges && (
        <button
          type="button"
          onClick={onDiscardChanges}
          title="Discard unapplied changes"
          aria-label="Discard unapplied changes"
          style={{
            backgroundColor: colors.nestedElementSurface,
            color: colors.textPrimary,
          }}
          className={`inline-flex items-center justify-center gap-1 rounded-full ${
            compact ? "px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-[11px]"
          } font-semibold whitespace-nowrap cursor-pointer transition-opacity hover:opacity-85`}
        >
          <RotateCcw className="w-3 h-3 shrink-0" />
          <span>Discard</span>
        </button>
      )}
      <button
        type="button"
        disabled={!hasPendingChanges}
        onClick={onApplyChanges}
        title={
          hasPendingChanges
            ? `Apply ${pendingChangeCount} pending ${
                pendingChangeCount === 1 ? "change" : "changes"
              } (Enter)`
            : "All changes applied"
        }
        aria-label="Apply changes"
        style={{
          backgroundColor: hasPendingChanges
            ? colors.buttonPrimary
            : colors.nestedElementSurface,
          color: hasPendingChanges
            ? colors.buttonPrimaryText
            : colors.textSecondary,
          opacity: hasPendingChanges ? 1 : 0.65,
        }}
        className={`inline-flex items-center justify-center gap-1.5 rounded-full ${
          compact ? "px-3 py-1 text-[11px]" : "px-3.5 py-1.5 text-xs"
        } font-semibold whitespace-nowrap cursor-pointer disabled:cursor-default transition-all duration-150 active:scale-[0.98] hover:opacity-92`}
      >
        <Check className="w-3.5 h-3.5 shrink-0" />
        <span className="tabular-nums">
          {hasPendingChanges ? `Apply (${pendingChangeCount})` : "Apply"}
        </span>
      </button>
    </div>
  );

  const activeTabMeta =
    tabOptions.find((t) => t.value === activeTab) ?? tabOptions[0];

  const handleMobileTabPress = (tab: DockTab) => {
    if (tab === activeTab) {
      onToggleCollapse();
    } else {
      onTabChange(tab);
      if (collapsed) {
        onToggleCollapse();
      }
    }
  };

  if (isMobile) {
    return (
      <div className="fixed bottom-0 left-0 right-0 z-20 flex flex-col pointer-events-none">
        {/* Floating Apply / Discard Pill when sheet is collapsed and edits are pending */}
        {collapsed && hasPendingChanges && (
          <div className="px-3 pb-2 flex justify-center pointer-events-none">
            <div
              style={{
                backgroundColor: colors.appBackground,
                border: `1px solid ${colors.hairline}`,
              }}
              className="pointer-events-auto rounded-full px-3 py-1.5 shadow-xl flex items-center gap-2.5"
            >
              <span
                className="text-[11px] font-medium tabular-nums whitespace-nowrap"
                style={{ color: colors.textPrimary }}
              >
                {pendingChangeCount} pending
              </span>
              {applyActionBar(true)}
            </div>
          </div>
        )}

        {/* Main Mobile Bottom Surface: Expandable Sheet + Scrollable Tab Bar */}
        <div
          style={{
            backgroundColor: colors.appBackground,
            borderTop: `1px solid ${colors.hairline}`,
          }}
          className={`pointer-events-auto w-full pb-safe shadow-2xl flex flex-col overflow-hidden transition-transform duration-200 ${
            collapsed
              ? "rounded-t-[20px]"
              : "rounded-t-[24px] max-h-[64dvh]"
          }`}
        >
          {!collapsed && (
            <>
              {/* Touch Drag Handle & Sheet Header */}
              <div
                onTouchStart={(e) => {
                  sheetTouchStartYRef.current = e.touches[0]?.clientY ?? null;
                }}
                onTouchEnd={(e) => {
                  const startY = sheetTouchStartYRef.current;
                  sheetTouchStartYRef.current = null;
                  const endY = e.changedTouches[0]?.clientY ?? null;
                  if (startY !== null && endY !== null && endY - startY > 42) {
                    onToggleCollapse();
                  }
                }}
                style={{ borderBottom: `1px solid ${colors.hairline}` }}
                className="shrink-0 px-3 pt-1.5 pb-2 flex flex-col gap-1.5"
              >
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  aria-label="Collapse controls sheet"
                  className="w-full py-1 flex items-center justify-center cursor-pointer"
                >
                  <span
                    className="w-10 h-1 rounded-full"
                    style={{ backgroundColor: colors.textSecondary, opacity: 0.45 }}
                  />
                </button>

                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="shrink-0"
                      style={{ color: colors.buttonPrimary }}
                    >
                      {activeTabMeta.icon}
                    </span>
                    <span
                      className="text-xs font-semibold truncate"
                      style={{ color: colors.textPrimary }}
                    >
                      {activeTabMeta.label}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {applyActionBar(true)}
                    <button
                      type="button"
                      onClick={onToggleCollapse}
                      title="Collapse panel"
                      aria-label="Collapse panel"
                      style={{
                        backgroundColor: colors.cardSurface,
                        color: colors.textPrimary,
                      }}
                      className="w-8 h-8 rounded-full inline-flex items-center justify-center cursor-pointer shrink-0 active:scale-95 transition-transform"
                    >
                      <ChevronDown className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Scrollable Tab Body */}
              <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain dock-scroll p-3">
                {optionsContent}
              </div>
            </>
          )}

          {/* Pinned Bottom Horizontally Scrollable Tab Bar */}
          <div
            onTouchStart={(e) => {
              if (!collapsed) return;
              sheetTouchStartYRef.current = e.touches[0]?.clientY ?? null;
            }}
            onTouchEnd={(e) => {
              if (!collapsed) return;
              const startY = sheetTouchStartYRef.current;
              sheetTouchStartYRef.current = null;
              const endY = e.changedTouches[0]?.clientY ?? null;
              if (startY !== null && endY !== null && startY - endY > 36) {
                onToggleCollapse();
              }
            }}
            style={{
              borderTop: collapsed ? "none" : `1px solid ${colors.hairline}`,
              backgroundColor: colors.appBackground,
            }}
            className="relative shrink-0"
          >
            {/* Left/Right Scroll Fade Cues */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-4 z-10"
              style={{
                background: `linear-gradient(to right, ${colors.appBackground}, transparent)`,
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-4 z-10"
              style={{
                background: `linear-gradient(to left, ${colors.appBackground}, transparent)`,
              }}
            />

            <div
              role="tablist"
              aria-label="Mobile control sections"
              className="flex flex-nowrap items-center gap-1.5 overflow-x-auto overflow-y-hidden dock-scroll snap-x snap-proximity px-3 py-2"
            >
              {tabOptions.map((tab) => {
                const isSelected = !collapsed && tab.value === activeTab;
                const isLastActive = collapsed && tab.value === activeTab;
                return (
                  <button
                    key={tab.value}
                    ref={(el) => {
                      mobileTabRefs.current[tab.value] = el;
                    }}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-label={tab.label}
                    onClick={() => handleMobileTabPress(tab.value)}
                    style={{
                      backgroundColor: isSelected
                        ? colors.selectorSelected
                        : colors.cardSurface,
                      color: isSelected
                        ? colors.selectorSelectedText
                        : colors.textPrimary,
                      border: isLastActive
                        ? `1px solid ${colors.selectorSelected}`
                        : "1px solid transparent",
                    }}
                    className="min-h-[44px] px-3.5 rounded-full inline-flex items-center justify-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 snap-start cursor-pointer transition-transform duration-150 active:scale-[0.97]"
                  >
                    <span className="shrink-0">{tab.icon}</span>
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Hidden JSON import input kept mounted across layouts */}
        <input
          ref={jsonInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportProjectJson(f);
            e.target.value = "";
          }}
        />
      </div>
    );
  }

  if (isSideRail) {
    return (
      <div
        className={`fixed top-[calc(50%+20px)] -translate-y-1/2 ${
          dockPosition === "left"
            ? "left-3 flex-row"
            : "right-3 flex-row-reverse"
        } z-20 flex items-center gap-2 pointer-events-none max-w-[calc(100vw-24px)]`}
      >
        {collapsed ? (
          <div className="pointer-events-auto">{collapseIconButton}</div>
        ) : (
          <>
            {/* Floating Side Button Rail */}
            <div
              style={{
                backgroundColor: colors.appBackground,
                border: `1px solid ${colors.hairline}`,
              }}
              className="pointer-events-auto rounded-[20px] p-1.5 shadow-2xl flex flex-col items-center gap-1.5 max-h-[calc(100vh-88px)] overflow-y-auto dock-scroll shrink-0"
            >
              <SegmentedSelector<DockTab>
                ariaLabel="Control dock sections"
                vertical
                verticalText={sideVerticalDir}
                compact={iconsOnly}
                iconsOnly={iconsOnly}
                value={activeTab}
                onChange={onTabChange}
                options={tabOptions}
              />

              {collapseIconButton}
            </div>

            {/* Floating Options Panel next to the rail */}
            <div
              style={{
                backgroundColor: colors.appBackground,
                border: `1px solid ${colors.hairline}`,
              }}
              className="pointer-events-auto rounded-[20px] shadow-2xl w-[min(392px,calc(100vw-88px))] max-h-[calc(100vh-88px)] flex flex-col overflow-hidden"
            >
              <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden dock-scroll p-3">
                {optionsContent}
              </div>

              {/* Sticky Apply / Discard Footer Bar */}
              <div
                style={{
                  borderTop: `1px solid ${colors.hairline}`,
                  backgroundColor: colors.appBackground,
                }}
                className="shrink-0 px-3 py-2 flex items-center justify-between gap-2"
              >
                <span
                  className="text-[11px] font-medium truncate tabular-nums"
                  style={{
                    color: hasPendingChanges
                      ? colors.textPrimary
                      : colors.textSecondary,
                  }}
                >
                  {hasPendingChanges
                    ? `${pendingChangeCount} pending ${
                        pendingChangeCount === 1 ? "change" : "changes"
                      }`
                    : "Scene up to date"}
                </span>
                {applyActionBar(true)}
              </div>
            </div>
          </>
        )}

        <input
          ref={jsonInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportProjectJson(f);
            e.target.value = "";
          }}
        />
      </div>
    );
  }

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 max-w-[95vw] flex flex-col items-center pointer-events-none">
      {collapsed ? (
        <div className="pointer-events-auto">{collapseIconButton}</div>
      ) : (
        <div
          style={{
            backgroundColor: colors.appBackground,
            border: `1px solid ${colors.hairline}`,
          }}
          className="pointer-events-auto w-[min(940px,95vw)] p-3 rounded-[20px] shadow-2xl transition-all duration-200"
        >
          <div className="flex flex-wrap items-center justify-between mb-2.5 gap-2">
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <SegmentedSelector<DockTab>
                ariaLabel="Control dock sections"
                compact={iconsOnly}
                iconsOnly={iconsOnly}
                value={activeTab}
                onChange={onTabChange}
                options={tabOptions}
              />
              {collapseIconButton}
            </div>

            <div className="flex items-center gap-2.5 ml-auto">
              <div
                className="hidden xl:flex items-center gap-2 text-[11px]"
                style={{ color: colors.textSecondary }}
              >
                <span>
                  {targetChunkKeys.length > 1
                    ? `${targetChunkKeys.length} Chunks`
                    : selectedCoord.compass}
                </span>
                <span aria-hidden="true">·</span>
                <span
                  style={{ color: colors.textPrimary }}
                  className="font-semibold"
                >
                  {selectedBiome.shortName}
                </span>
              </div>
              {applyActionBar(true)}
            </div>
          </div>

          {optionsContent}
        </div>
      )}

      {/* Hidden JSON import input kept mounted across layouts */}
      <input
        ref={jsonInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportProjectJson(f);
          e.target.value = "";
        }}
      />
    </div>
  );
};
