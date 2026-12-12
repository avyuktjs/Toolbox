import type { Metadata } from "next";
import { ToolShell } from "@/features/tools/tool-shell";
import { ColorTool } from "@/features/tools/color-tool";

export const metadata: Metadata = {
  alternates: { canonical: "/color" },
  title: "Color Converter",
  description: "HEX, RGB, HSL and OKLCH from any CSS color — copy the notation you need.",
};

export default function ColorToolPage() {
  return (
    <ToolShell
      eyebrow="Toolbox — Color Converter"
      title="Every notation, one color."
      description="Paste a hex, rgb() or hsl() value and get HEX, RGB, HSL and OKLCH back. Alpha included, all local."
    >
      <ColorTool />
    </ToolShell>
  );
}
