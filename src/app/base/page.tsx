import type { Metadata } from "next";
import { ToolShell } from "@/features/tools/tool-shell";
import { BaseTool } from "@/features/tools/base-tool";

export const metadata: Metadata = {
  alternates: { canonical: "/base" },
  title: "Number Base Converter",
  description: "Binary, octal, decimal, hex and base 36 — exact BigInt conversion, no rounding.",
};

export default function BaseToolPage() {
  return (
    <ToolShell
      eyebrow="Toolbox — Number Base Converter"
      title="Count in any base."
      description="Binary, octal, decimal, hex and base 36 — exact BigInt conversion, no rounding, no digit loss."
    >
      <BaseTool />
    </ToolShell>
  );
}
