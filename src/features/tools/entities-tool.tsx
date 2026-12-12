"use client";

import { useMemo, useState } from "react";
import { ArrowDownUp, CodeXml, Trash2 } from "lucide-react";
import { AiCopyButton } from "@/components/ai-copy-button";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import {
  countHtmlEntities,
  decodeHtmlEntities,
  encodeHtmlEntities,
  type EntityMode,
} from "@/lib/html-entities";

type Direction = "encode" | "decode";

export function EntitiesTool() {
  const [direction, setDirection] = useState<Direction>("encode");
  const [mode, setMode] = useState<EntityMode>("named");
  const [input, setInput] = useState("");

  const output = useMemo(
    () =>
      direction === "encode" ? encodeHtmlEntities(input, mode) : decodeHtmlEntities(input),
    [direction, input, mode],
  );

  const entityCount = countHtmlEntities(direction === "encode" ? output : input);
  const status = !input.trim()
    ? "Waiting for input"
    : direction === "encode"
      ? `${entityCount} ${entityCount === 1 ? "entity" : "entities"}`
      : `${input.length.toLocaleString()} characters in · ${output.length.toLocaleString()} out`;

  return (
    <div className="soft-shadow overflow-hidden rounded-[18px] border border-line bg-panel">
      {/* direction + mode */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sunken/40 px-4 py-2">
        <div className="flex items-center gap-2 font-mono text-[9px] font-semibold uppercase tracking-[0.2em] text-ink3">
          <span>{direction === "encode" ? "Text" : "Entities"}</span>
          <button
            type="button"
            aria-label="Swap direction"
            onClick={() => setDirection((current) => (current === "encode" ? "decode" : "encode"))}
            className="grid size-8 place-items-center rounded-full text-ink2 transition-colors hover:bg-line hover:text-ink"
          >
            <ArrowDownUp className="size-4" />
          </button>
          <span>{direction === "encode" ? "Entities" : "Text"}</span>
        </div>

        <div className="flex items-center gap-2">
          {direction === "encode" ? (
            <Segmented
              ariaLabel="Entity style"
              size="sm"
              value={mode}
              onChange={setMode}
              options={[
                { value: "minimal", label: "Minimal" },
                { value: "named", label: "Named" },
                { value: "numeric", label: "Numeric" },
              ]}
            />
          ) : null}
          <button
            type="button"
            onClick={() => setInput("")}
            aria-label="Clear"
            className="grid size-8 place-items-center rounded-full text-ink3 transition-colors hover:bg-sunken hover:text-ink"
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      </div>

      <div className="grid sm:grid-cols-2">
        <textarea
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={
            direction === "encode"
              ? "Paste text with <tags>, & ampersands or © symbols…"
              : "Paste HTML with &amp;, &lt; or &#169; references…"
          }
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-label={direction === "encode" ? "Text to encode" : "Entities to decode"}
          className="h-64 resize-y bg-panel p-4 font-mono text-[12.5px] leading-relaxed text-ink outline-none placeholder:text-ink3 max-sm:border-b max-sm:border-line sm:border-r"
        />
        <div className="flex flex-col">
          <textarea
            readOnly
            value={output}
            placeholder={direction === "encode" ? "&lt;p&gt;…" : "Decoded text appears here"}
            aria-label="Output"
            spellCheck={false}
            className="h-56 resize-y bg-sunken/30 p-4 font-mono text-[12.5px] leading-relaxed text-ink outline-none placeholder:text-ink3 sm:h-64"
          />
          <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2.5">
            <span className={cn("text-[12px]", input.trim() ? "text-ink3" : "text-ink3")}>{status}</span>
            <AiCopyButton variant="secondary" size="sm" label="Copy" value={output} />
          </div>
        </div>
      </div>

      <p className="flex items-center gap-2 border-t border-line bg-sunken/40 px-4 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-ink3">
        <CodeXml className="size-3" aria-hidden />
        {direction === "encode" ? "Escapes & < > quotes and non-ASCII" : "Named + numeric entities, decoded locally"}
      </p>
    </div>
  );
}
