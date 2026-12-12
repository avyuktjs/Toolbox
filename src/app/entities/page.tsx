import type { Metadata } from "next";
import { ToolShell } from "@/features/tools/tool-shell";
import { EntitiesTool } from "@/features/tools/entities-tool";

export const metadata: Metadata = {
  alternates: { canonical: "/entities" },
  title: "HTML Entities",
  description: "Encode or decode HTML entities — named, numeric or minimal, all local.",
};

export default function EntitiesToolPage() {
  return (
    <ToolShell
      eyebrow="Toolbox — HTML Entities"
      title="Entities, escaped."
      description="Encode text as named or numeric HTML entities, or paste entities and read the text back. Nothing leaves the tab."
    >
      <EntitiesTool />
    </ToolShell>
  );
}
