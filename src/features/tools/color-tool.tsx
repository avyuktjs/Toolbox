"use client";

import { useMemo, useState } from "react";
import { Pipette, Trash2 } from "lucide-react";
import { AiCopyButton } from "@/components/ai-copy-button";
import { ColorWell } from "@/components/ui/color-picker";
import { cn } from "@/lib/utils";
import {
  colorLuminance,
  formatHsl,
  formatOklch,
  formatRgb,
  parseColor,
  rgbToHex,
  rgbToHsl,
  rgbToOklch,
} from "@/lib/color";

const FALLBACK = "#3b82f6";

export function ColorTool() {
  const [input, setInput] = useState(FALLBACK);
  const color = useMemo(() => parseColor(input), [input]);

  const rows = useMemo(() => {
    if (!color) return [];
    return [
      { label: "HEX", value: rgbToHex(color) },
      { label: "RGB", value: formatRgb(color) },
      { label: "HSL", value: formatHsl(rgbToHsl(color)) },
      { label: "OKLCH", value: formatOklch(rgbToOklch(color)) },
      { label: "ALPHA", value: `${Math.round(color.a * 100)}%` },
    ];
  }, [color]);

  const textColor =
    color && color.a >= 0.55 && colorLuminance(color) <= 0.45 ? "#ffffff" : "#111827";
  const hex = color ? rgbToHex(color) : FALLBACK;

  return (
    <div className="soft-shadow overflow-hidden rounded-[18px] border border-line bg-panel">
      {/* input bar */}
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-sunken/40 px-4 py-3">
        <ColorWell
          aria-label="Pick a color"
          value={hex}
          onChange={(next) => setInput(next.toString("hex"))}
          wellClassName="size-11"
          showAlpha
          swatches={["#3b82f6", "#ef4444", "#10b981", "#f59e0b", "#8b5cf6", "#111827", "#ffffff"]}
        />
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          aria-label="Color value"
          placeholder="#3b82f6, rgb(59 130 246) or hsl(217 91% 60%)"
          className={cn(
            "h-11 min-w-0 flex-1 rounded-[8px] border bg-panel px-3 font-mono text-[13px] text-ink outline-none placeholder:text-ink3 focus:border-brand sm:min-w-56",
            color ? "border-line2" : "border-danger",
          )}
        />
        <button
          type="button"
          onClick={() => setInput(FALLBACK)}
          aria-label="Reset to the default blue"
          className="grid size-8 shrink-0 place-items-center rounded-full text-ink3 transition-colors hover:bg-sunken hover:text-ink"
        >
          <Trash2 className="size-4" />
        </button>
      </div>

      {color ? (
        <div className="grid md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          {/* live swatch */}
          <div className="relative grid min-h-64 place-items-center overflow-hidden border-b border-line p-6 md:border-b-0 md:border-r">
            <div
              aria-hidden
              className="absolute inset-0 bg-[repeating-conic-gradient(#e6e6e6_0%_25%,#ffffff_0%_50%)] bg-[length:14px_14px] dark:bg-[repeating-conic-gradient(#3a3a3a_0%_25%,#262626_0%_50%)]"
            />
            <div aria-hidden className="absolute inset-0" style={{ backgroundColor: formatRgb(color) }} />
            <div className="relative text-center">
              <p
                className="font-display text-[clamp(1.7rem,6vw,2.6rem)] font-semibold leading-none tracking-[-0.03em]"
                style={{ color: textColor }}
              >
                {rows[0].value}
              </p>
              <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.18em]" style={{ color: textColor }}>
                {rows[1].value}
              </p>
            </div>
          </div>

          {/* notations */}
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={row.label} className="flex items-center gap-3 px-4 py-3">
                <span className="w-12 shrink-0 font-mono text-[9px] font-semibold uppercase tracking-[0.18em] text-ink3">
                  {row.label}
                </span>
                <code className="min-w-0 flex-1 break-all font-mono text-[12.5px] leading-relaxed text-ink">
                  {row.value}
                </code>
                <AiCopyButton
                  variant="ghost"
                  size="sm"
                  iconOnly
                  label={`Copy ${row.label}`}
                  value={row.value}
                  className="size-7 shrink-0"
                />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="grid min-h-52 place-items-center px-4 text-center">
          <p className="text-[13px] text-ink3">
            That doesn&apos;t parse. Try a hex value, <code className="font-mono">rgb(…)</code> or{" "}
            <code className="font-mono">hsl(…)</code>.
          </p>
        </div>
      )}

      <p className="flex items-center gap-2 border-t border-line bg-sunken/40 px-4 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-ink3">
        <Pipette className="size-3" aria-hidden /> sRGB · OKLCH conversion · alpha supported
      </p>
    </div>
  );
}
