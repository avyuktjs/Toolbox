import type { Metadata } from "next";
import { ToolShell } from "@/features/tools/tool-shell";
import { JsonToTsTool } from "@/features/tools/json-to-ts-tool";

export const metadata: Metadata = {
  alternates: { canonical: "/json-to-ts" },
  title: "JSON to TypeScript",
  description: "Paste JSON, get TypeScript interfaces — nested objects, arrays and optional keys.",
};

export default function JsonToTsToolPage() {
  return (
    <ToolShell
      eyebrow="Toolbox — JSON to TypeScript"
      title="JSON, typed."
      description="Paste JSON and get interfaces or type aliases — nested objects, arrays and optional keys inferred locally."
    >
      <JsonToTsTool />
    </ToolShell>
  );
}
