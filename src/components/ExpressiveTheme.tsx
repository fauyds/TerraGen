import React, {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

export type ThemeMode = "dark" | "light";

export interface ExpressiveColors {
  appBackground: string;
  cardSurface: string;
  nestedElementSurface: string;
  buttonPrimary: string;
  buttonPrimaryText: string;
  buttonTertiarySubtle: string;
  buttonTertiaryText: string;
  selectorSelected: string;
  selectorSelectedText: string;
  selectorUnselected: string;
  textPrimary: string;
  textSecondary: string;
  hairline: string;
}

export const DARK_EXPRESSIVE_COLORS: ExpressiveColors = {
  appBackground: "#262626",
  cardSurface: "#404040",
  nestedElementSurface: "#262626",
  buttonPrimary: "#9cd67e",
  buttonPrimaryText: "#10210a",
  buttonTertiarySubtle: "rgba(155, 198, 198, 0.85)",
  buttonTertiaryText: "#112122",
  selectorSelected: "#9cd67e",
  selectorSelectedText: "#10210a",
  selectorUnselected: "#404040",
  textPrimary: "#f2f4f0",
  textSecondary: "#b8bdb6",
  hairline: "rgba(255, 255, 255, 0.1)",
};

export const LIGHT_EXPRESSIVE_COLORS: ExpressiveColors = {
  appBackground: "#E6E6E6",
  cardSurface: "#FFFFFF",
  nestedElementSurface: "#CCCCCC",
  buttonPrimary: "#356833",
  buttonPrimaryText: "#FFFFFF",
  buttonTertiarySubtle: "rgba(182, 214, 214, 0.85)",
  buttonTertiaryText: "#162a2b",
  selectorSelected: "#356833",
  selectorSelectedText: "#FFFFFF",
  selectorUnselected: "#FFFFFF",
  textPrimary: "#1a1d1a",
  textSecondary: "#525752",
  hairline: "rgba(0, 0, 0, 0.09)",
};

interface ThemeContextValue {
  mode: ThemeMode;
  colors: ExpressiveColors;
  toggleMode: () => void;
}

const ExpressiveThemeContext = createContext<ThemeContextValue>({
  mode: "dark",
  colors: DARK_EXPRESSIVE_COLORS,
  toggleMode: () => {},
});

export const ExpressiveThemeProvider: React.FC<{
  mode: ThemeMode;
  toggleMode: () => void;
  children: React.ReactNode;
}> = ({ mode, toggleMode, children }) => {
  const colors =
    mode === "dark" ? DARK_EXPRESSIVE_COLORS : LIGHT_EXPRESSIVE_COLORS;
  return (
    <ExpressiveThemeContext.Provider value={{ mode, colors, toggleMode }}>
      {children}
    </ExpressiveThemeContext.Provider>
  );
};

export function useExpressiveTheme(): ThemeContextValue {
  return useContext(ExpressiveThemeContext);
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
}

interface SegmentedSelectorProps<T extends string> {
  options: Array<SegmentedOption<T>>;
  value: T | null;
  onChange: (value: T) => void;
  insideCard?: boolean;
  compact?: boolean;
  fullWidth?: boolean;
  vertical?: boolean;
  verticalText?: "left" | "right" | false;
  iconsOnly?: boolean;
  scrollable?: boolean;
  ariaLabel?: string;
}

interface RowEdge {
  isRowFirst: boolean;
  isRowLast: boolean;
}

/**
 * Material 3 Expressive Segmented Selector:
 * - 4px spacing between segments
 * - Selected segment: fully rounded pill (50% / 9999px)
 * - Unselected segments: inner adjacent corners 4px, outer exposed corners fully rounded
 *   (row-aware so wrapped segments on small/narrow screens keep clean outer pills)
 */
export function SegmentedSelector<T extends string>({
  options,
  value,
  onChange,
  insideCard = false,
  compact = false,
  fullWidth = false,
  vertical = false,
  verticalText = false,
  iconsOnly = false,
  scrollable = false,
  ariaLabel,
}: SegmentedSelectorProps<T>) {
  const { colors } = useExpressiveTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rowEdges, setRowEdges] = useState<RowEdge[]>([]);

  const unselectedBg = insideCard
    ? colors.nestedElementSurface
    : colors.selectorUnselected;

  const measureRowEdges = useCallback(() => {
    const el = containerRef.current;
    if (!el || vertical || scrollable) {
      setRowEdges((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const buttons = Array.from(el.children) as HTMLElement[];
    if (buttons.length === 0) return;

    const next: RowEdge[] = buttons.map(() => ({
      isRowFirst: false,
      isRowLast: false,
    }));

    let rowStart = 0;
    let rowTop = buttons[0].offsetTop;

    for (let i = 1; i <= buttons.length; i++) {
      const top = i < buttons.length ? buttons[i].offsetTop : Infinity;
      if (i === buttons.length || Math.abs(top - rowTop) > 6) {
        next[rowStart].isRowFirst = true;
        next[i - 1].isRowLast = true;
        if (i < buttons.length) {
          rowStart = i;
          rowTop = top;
        }
      }
    }

    setRowEdges((prev) => {
      if (
        prev.length === next.length &&
        prev.every(
          (p, i) =>
            p.isRowFirst === next[i].isRowFirst &&
            p.isRowLast === next[i].isRowLast
        )
      ) {
        return prev;
      }
      return next;
    });
  }, [vertical]);

  const optionSignature = options
    .map((o) => `${o.value}:${o.label}`)
    .join("|");

  useLayoutEffect(() => {
    measureRowEdges();
    const el = containerRef.current;
    if (!el || vertical || scrollable) return;

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => measureRowEdges());
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", measureRowEdges);
    return () => window.removeEventListener("resize", measureRowEdges);
  }, [
    measureRowEdges,
    vertical,
    scrollable,
    optionSignature,
    compact,
    fullWidth,
    iconsOnly,
    verticalText,
  ]);

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`${
        vertical
          ? "inline-flex flex-col items-stretch"
          : scrollable
          ? "flex flex-nowrap items-center overflow-x-auto dock-scroll w-full"
          : "inline-flex flex-wrap items-center"
      } gap-[4px] ${fullWidth && !scrollable ? "w-full" : ""}`}
    >
      {options.map((opt, idx) => {
        const isSelected = opt.value === value;
        const isFirst = idx === 0;
        const isLast = idx === options.length - 1;
        const hideLabel = iconsOnly && Boolean(opt.icon);
        const useVerticalText = Boolean(verticalText) && !hideLabel;

        let radiusClass = "rounded-[4px]";
        if (hideLabel || isSelected || (isFirst && isLast)) {
          radiusClass = "rounded-full";
        } else if (vertical) {
          if (isFirst) {
            radiusClass = "rounded-t-full rounded-b-[4px]";
          } else if (isLast) {
            radiusClass = "rounded-b-full rounded-t-[4px]";
          }
        } else {
          const edge = rowEdges[idx] ?? {
            isRowFirst: isFirst,
            isRowLast: isLast,
          };
          if (edge.isRowFirst && edge.isRowLast) {
            radiusClass = "rounded-full";
          } else if (edge.isRowFirst) {
            radiusClass = "rounded-l-full rounded-r-[4px]";
          } else if (edge.isRowLast) {
            radiusClass = "rounded-r-full rounded-l-[4px]";
          }
        }

        const paddingClass = hideLabel
          ? compact
            ? "w-7 h-7 p-0 text-[11px]"
            : "w-8 h-8 p-0 text-xs"
          : useVerticalText
          ? compact
            ? "px-1.5 py-2 text-[10px]"
            : "px-1.5 py-2.5 text-[11px]"
          : compact
          ? "px-2.5 py-1 text-[11px]"
          : "px-3.5 py-1.5 text-xs";

        const alignClass = useVerticalText
          ? "flex-col justify-center gap-1"
          : vertical && !hideLabel
          ? "justify-start gap-1.5"
          : "justify-center gap-1.5";

        const textClass = useVerticalText
          ? verticalText === "left"
            ? "[writing-mode:vertical-rl] rotate-180 leading-none"
            : "[writing-mode:vertical-rl] leading-none"
          : "";

        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            title={opt.label}
            aria-label={opt.label}
            aria-selected={isSelected}
            onClick={() => onChange(opt.value)}
            style={{
              backgroundColor: isSelected
                ? colors.selectorSelected
                : unselectedBg,
              color: isSelected
                ? colors.selectorSelectedText
                : colors.textPrimary,
            }}
            className={`${radiusClass} ${
              fullWidth ? "flex-1" : ""
            } ${paddingClass} inline-flex items-center ${alignClass} font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-all duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2`}
          >
            {opt.icon}
            {!hideLabel && <span className={textClass}>{opt.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
