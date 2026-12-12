"use client";

import { useMemo, useState } from "react";
import { Braces, Trash2 } from "lucide-react";
import { AiCopyButton } from "@/components/ai-copy-button";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import { jsonToTypeScript, type TypeStyle } from "@/lib/json-to-ts";

const SAMPLE = `{
  "id": 42,
  "name": "Ada Lovelace",
  "email": "ada@example.com",
  "active": true,
  "roles": ["admin", "editor"],
  "profile": {
    "joined": "1843-01-01",
    "score": 98.5
  },
  "projects": [
    { "name": "Analytical Engine", "stars": 1200 },
    { "name": "Notes", "stars": 340, "archived": true }
  ]
}`;

export function JsonToTsTool() {
  const [input, setInput] = useState("");
  const [rootName, setRootName] = useState("Root");
  const [style, setStyle] = useState<TypeStyle>("interface");
  const [exported, setExported] = useState(true);

  const result = useMemo(() => {
    if (!input.trim()) return { ok: true as const, code: "" };
    try {
      return {
        ok: true as const,
        code: jsonToTypeScript(JSON.parse(input), { rootName, style, exported }),
      };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : "That isn't valid JSON.",
      };
    }
  }, [input, rootName, style, exported]);

  const lines = result.ok && result.code ? result.code.split("\n").length : 0;

  return (
    <div className="soft-shadow overflow-hidden rounded-[18px] border border-line bg-panel">
      {/* options */}
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-sunken/40 px-4 py-3">
        <label className="flex h-9 items-center gap-2 rounded-[8px] border border-line2 bg-panel px-3">
          <span className="font-mono text-[9px] font-semibold uppercase tracking-[0.16em] text-ink3">
            Root
          </span>
          <input
            value={rootName}
            onChange={(event) => setRootName(event.target.value)}
            spellCheck={false}
            autoCapitalize="off"
            aria-label="Root type name"
            className="h-7 w-28 bg-transparent font-mono text-[12px] text-ink outline-none"
          />
        </label>

        <Segmented
          ariaLabel="Declaration style"
          size="sm"
          value={style}
          onChange={setStyle}
          options={[
            { value: "interface", label: "interface" },
            { value: "type", label: "type" },
          ]}
        />

        <button
          type="button"
          aria-pressed={exported}
          onClick={() => setExported((value) => !value)}
          className={cn(
            "h-9 rounded-[8px] border px-3 font-mono text-[11px] transition-colors",
            exported
              ? "border-brand/40 bg-accent-soft text-ink"
              : "border-line2 bg-panel text-ink3 hover:text-ink",
          )}
        >
          export
        </button>

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setInput(SAMPLE)}
            className="h-8 rounded-full px-3 text-[12px] font-medium text-accent-ink transition-colors hover:bg-accent-soft"
          >
            Load sample
          </button>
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

      <div className="grid lg:grid-cols-2">
        <textarea
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={'Paste JSON here, e.g. {"id": 1, "name": "Ada"}'}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-label="JSON input"
          className="h-72 resize-y bg-panel p-4 font-mono text-[12.5px] leading-relaxed text-ink outline-none placeholder:text-ink3 max-lg:border-b max-lg:border-line lg:h-[30rem] lg:border-r"
        />

        <div className="flex flex-col">
          {result.ok ? (
            <pre className="h-72 flex-1 overflow-auto whitespace-pre bg-sunken/30 p-4 font-mono text-[12.5px] leading-relaxed text-ink lg:h-[30rem]">
              {result.code || "TypeScript declarations appear here…"}
            </pre>
          ) : (
            <div className="flex h-72 flex-1 items-start gap-2 overflow-auto bg-danger-soft/40 p-4 lg:h-[30rem]">
              <Braces className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
              <p className="font-mono text-[12px] leading-relaxed text-danger">{result.error}</p>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2.5">
            <span className={cn("text-[12px]", result.ok ? "text-ink3" : "text-danger")}>
              {!result.ok
                ? "Invalid JSON"
                : result.code
                  ? `${lines} lines · ${result.code.length.toLocaleString()} characters`
                  : "Paste JSON to start"}
            </span>
            <AiCopyButton
              variant="secondary"
              size="sm"
              label="Copy"
              value={() => (result.ok ? result.code : "")}
            />
          </div>
        </div>
      </div>

      <p className="flex items-center gap-2 border-t border-line bg-sunken/40 px-4 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-ink3">
        <Braces className="size-3" aria-hidden /> Nested objects, arrays and optional keys · 100% local
      </p>
    </div>
  );
}
