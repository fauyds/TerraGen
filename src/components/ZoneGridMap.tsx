import React from "react";
import { Plus, Shuffle } from "lucide-react";
import { ALL_ZONE_COORDS, BIOME_PRESETS } from "../data/biomes";
import {
  GridPresetId,
  ZoneConfig,
  ZoneGridCoord,
  ZoneKey,
} from "../types/world";
import { SegmentedSelector, useExpressiveTheme } from "./ExpressiveTheme";

interface ZoneGridMapProps {
  zones: Record<string, ZoneConfig>;
  selectedZone: ZoneKey;
  onSelectZone: (key: ZoneKey) => void;
  onToggleExpandZone: (gx: ZoneGridCoord, gz: ZoneGridCoord) => void;
  onApplyGridPreset: (preset: GridPresetId) => void;
  onRandomizeBiomes: () => void;
}

function detectGridPreset(
  zones: Record<string, ZoneConfig>
): GridPresetId | "custom" {
  const keys = Object.keys(zones);
  const count = keys.length;
  const hasSquare = (min: number, max: number) => {
    const side = max - min + 1;
    if (count !== side * side) return false;
    for (let gz = min; gz <= max; gz++) {
      for (let gx = min; gx <= max; gx++) {
        if (!zones[`${gx},${gz}`]) return false;
      }
    }
    return true;
  };
  if (count === 1 && zones["0,0"]) return "1x1";
  if (hasSquare(0, 1)) return "2x2";
  if (hasSquare(-1, 1)) return "3x3";
  if (hasSquare(-1, 2)) return "4x4";
  if (hasSquare(-2, 3)) return "6x6";
  if (count === 64) return "8x8";
  return "custom";
}

export const ZoneGridMap: React.FC<ZoneGridMapProps> = ({
  zones,
  selectedZone,
  onSelectZone,
  onToggleExpandZone,
  onApplyGridPreset,
  onRandomizeBiomes,
}) => {
  const { colors } = useExpressiveTheme();
  const activeCount = Object.keys(zones).length;
  const currentGridPreset = detectGridPreset(zones);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div
            className="text-xs font-semibold leading-tight"
            style={{ color: colors.textPrimary }}
          >
            Expandable Zone Map (8×8)
          </div>
          <div
            className="text-[11px] tabular-nums"
            style={{ color: colors.textSecondary }}
          >
            {activeCount} / 64 active zones · {activeCount * 4096 >= 10000 ? `${Math.round((activeCount * 64 * 64) / 1000)}k` : `${activeCount * 64 * 64}`} m²
          </div>
        </div>

        <button
          type="button"
          onClick={onRandomizeBiomes}
          style={{
            backgroundColor: colors.buttonTertiarySubtle,
            color: colors.buttonTertiaryText,
          }}
          className="inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-opacity hover:opacity-90"
          title="Mix Biomes across active zones"
          aria-label="Mix Biomes across active zones"
        >
          <Shuffle className="w-3 h-3" />
          <span>Mix Biomes</span>
        </button>
      </div>

      {/* 8x8 Interactive Zone Grid */}
      <div className="grid grid-cols-8 gap-[4px]">
        {ALL_ZONE_COORDS.map((coord, idx) => {
          const active = zones[coord.key];
          const isSelected = selectedZone === coord.key;
          const isCenter = coord.key === "0,0";
          const biome = active ? BIOME_PRESETS[active.biome] : null;

          // Grouped 8x8 outer corner rounding (14px on 4 outer corners, 4px inner)
          const cornerClass =
            idx === 0
              ? "rounded-tl-[14px] rounded-tr-[4px] rounded-bl-[4px] rounded-br-[4px]"
              : idx === 7
              ? "rounded-tr-[14px] rounded-tl-[4px] rounded-bl-[4px] rounded-br-[4px]"
              : idx === 56
              ? "rounded-bl-[14px] rounded-tl-[4px] rounded-tr-[4px] rounded-br-[4px]"
              : idx === 63
              ? "rounded-br-[14px] rounded-tl-[4px] rounded-tr-[4px] rounded-bl-[4px]"
              : "rounded-[4px]";

          if (!active || !biome) {
            return (
              <button
                key={coord.key}
                type="button"
                onClick={() => onToggleExpandZone(coord.gx, coord.gz)}
                style={{
                  backgroundColor: colors.nestedElementSurface,
                  color: colors.textSecondary,
                  border: `1px dashed ${colors.hairline}`,
                }}
                className={`${cornerClass} h-[22px] flex items-center justify-center cursor-pointer transition-all duration-150 hover:opacity-100 opacity-65`}
                title={`Expand ${coord.compass} (${coord.gx},${coord.gz})`}
                aria-label={`Expand zone ${coord.gx},${coord.gz}`}
              >
                <Plus className="w-2.5 h-2.5" />
              </button>
            );
          }

          const hasCustomTerrain =
            active.terrainRelief !== undefined ||
            active.groundDetail !== undefined ||
            active.pathCount !== undefined ||
            active.mudCoverage !== undefined ||
            active.puddleDepth !== undefined ||
            active.puddleDepthMin !== undefined ||
            active.puddleDepthMax !== undefined ||
            active.puddleWidthScale !== undefined;

          return (
            <button
              key={coord.key}
              type="button"
              onClick={() => onSelectZone(coord.key)}
              title={`${coord.compass} (${coord.gx},${coord.gz}) · ${biome.name}${
                hasCustomTerrain ? " · Custom terrain" : ""
              }`}
              aria-label={`Select ${coord.compass} (${biome.name})`}
              style={{
                backgroundColor: biome.swatch,
                outline: isSelected
                  ? `2px solid ${colors.buttonPrimary}`
                  : isCenter
                  ? `1px solid rgba(255,255,255,0.55)`
                  : `1px solid rgba(0,0,0,0.18)`,
                outlineOffset: isSelected ? "-2px" : "-1px",
              }}
              className={`${cornerClass} relative h-[22px] flex items-center justify-center cursor-pointer transition-all duration-150 overflow-hidden hover:brightness-110`}
            >
              <span
                className="text-[9px] font-bold tracking-tight leading-none drop-shadow-sm select-none"
                style={{ color: "#ffffff", textShadow: "0 1px 2px rgba(0,0,0,0.65)" }}
              >
                {isCenter ? "0,0" : biome.shortName.slice(0, 2).toUpperCase()}
              </span>
              {hasCustomTerrain && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-[2px] left-1/2 -translate-x-1/2 w-3 h-[2px] rounded-full bg-white/95"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Quick Grid Size Presets (1x1 to 8x8) */}
      <SegmentedSelector<GridPresetId>
        ariaLabel="Quick grid size"
        insideCard
        compact
        fullWidth
        value={currentGridPreset === "custom" ? null : currentGridPreset}
        options={[
          { value: "1x1", label: "1×1" },
          { value: "2x2", label: "2×2" },
          { value: "3x3", label: "3×3" },
          { value: "4x4", label: "4×4" },
          { value: "6x6", label: "6×6" },
          { value: "8x8", label: "8×8" },
        ]}
        onChange={(v) => onApplyGridPreset(v)}
      />
    </div>
  );
};
