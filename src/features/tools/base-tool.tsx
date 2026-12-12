"use client";

import { useMemo, useState } from "react";
import { Binary, Trash2 } from "lucide-react";
import { AiCopyButton } from "@/components/ai-copy-button";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import {
  BASES,
  bitLength,
  byteLength,
  digitCount,
  formatBigInt,
  parseBigInt,
  type Base,
} from "@/lib/radix";

type BaseLabel = `${Base}`;

const BASE_OPTIONS: { value: BaseLabel; label: string }[] = [
  { value: "2", label: "2" },
  { value: "8", label: "8" },
  { value: "10", label: "10" },
  { value: "16", label: "16" },
  { value: "36", label: "36" },
];

const LABELS: Record<Base, string> = {
  2: "Binary",
  8: "Octal",
  10: "Decimal",
  16: "Hex",
  36: "Base 36",
};

export function BaseTool() {
  const [baseLabel, setBaseLabel] = useState<BaseLabel>("10");
  const [input, setInput] = useState("255");
  const base = Number(baseLabel) as Base;

  const value = useMemo(() => parseBigInt(input, base), [input, base]);
  const empty = input.trim() === "";

  const rows = useMemo(() => {
    if (value === null) return [];
    return BASES.map((rowBase) => ({
      base: rowBase,
      label: LABELS[rowBase],
      display: formatBigInt(value, rowBase, rowBase === 2),
      copy: formatBigInt(value, rowBase),
      current: rowBase === base,
    }));
  }, [value, base]);

  return (
    <div className="soft-shadow overflow-hidden rounded-[18px] border border-line bg-panel">
      {/* input bar */}
      <div className="flex flex-col gap-3 border-b border-line bg-sunken/40 px-4 py-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="shrink-0 font-mono text-[9px] font-semibold uppercase tracking-[0.18em] text-ink3">
            From
          </span>
          <Segmented
            ariaLabel="Input base"
            size="sm"
            value={baseLabel}
            onChange={setBaseLabel}
            options={BASE_OPTIONS.map((option) => ({
              ...option,
              title: `Base ${option.value}`,
            }))}
          />
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            inputMode={base === 10 ? "numeric" : "text"}
            aria-label={`Number in base ${base}`}
            placeholder={base === 2 ? "11111111" : base === 16 ? "ff or 0xff" : "255"}
            className={cn(
              "h-9 min-w-0 flex-1 rounded-[8px] border bg-panel px-3 font-mono text-[13px] text-ink outline-none placeholder:text-ink3 focus:border-brand",
              value !== null || empty ? "border-line2" : "border-danger",
            )}
          />
          <button
            type="button"
            onClick={() => setInput("")}
            aria-label="Clear"
            className="grid size-8 shrink-0 place-items-center rounded-full text-ink3 transition-colors hover:bg-sunken hover:text-ink"
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      </div>

      {value !== null ? (
        <ul className="divide-y divide-line">
          {rows.map((row) => (
            <li
              key={row.base}
              className={cn("flex items-center gap-3 px-4 py-3", row.current && "bg-accent-soft/40")}
            >
              <span className="w-16 shrink-0 font-mono text-[9px] font-semibold uppercase tracking-[0.16em] text-ink3">
                {row.label}
              </span>
              <code
                className={cn(
                  "min-w-0 flex-1 break-all font-mono text-[13px] leading-relaxed",
                  row.current ? "text-ink" : "text-ink2",
                )}
              >
                {row.display}
              </code>
              <span className="shrink-0 font-mono text-[9px] text-ink3">base {row.base}</span>
              <AiCopyButton
                variant="ghost"
                size="sm"
                iconOnly
                label={`Copy ${row.label}`}
                value={row.copy}
                className="size-7 shrink-0"
              />
            </li>
          ))}
        </ul>
      ) : (
        <div className="grid min-h-44 place-items-center px-4 text-center">
          <p className={cn("text-[13px]", empty ? "text-ink3" : "text-danger")}>
            {empty
              ? `Type a number in base ${base}.`
              : `“${input.trim()}” isn't a valid base-${base} number.`}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-sunken/40 px-4 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-ink3">
        <span className="flex items-center gap-2">
          <Binary className="size-3" aria-hidden /> {LABELS[base]} in, every base out
        </span>
        {value !== null ? (
          <span>
            {bitLength(value)} bits · {byteLength(value)} bytes · {digitCount(value, base)} digits
          </span>
        ) : (
          <span>BigInt · no rounding</span>
        )}
      </div>
    </div>
  );
}
