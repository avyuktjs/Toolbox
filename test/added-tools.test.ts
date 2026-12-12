import { describe, expect, it } from "vitest";
import {
  colorLuminance,
  formatOklch,
  parseColor,
  rgbToHex,
  rgbToHsl,
  rgbToOklch,
  hslToRgb,
} from "../src/lib/color";
import {
  bitLength,
  byteLength,
  digitCount,
  formatBigInt,
  parseBigInt,
} from "../src/lib/radix";
import {
  countHtmlEntities,
  decodeHtmlEntitiesFallback,
  encodeHtmlEntities,
} from "../src/lib/html-entities";
import { jsonToTypeScript } from "../src/lib/json-to-ts";
import { TOOLS } from "../src/features/tools/registry";
import { BUNDLES } from "../src/features/tools/bundles";

describe("color conversion", () => {
  it("parses hex, rgb() and hsl() notations", () => {
    expect(parseColor("#3b82f6")).toEqual({ r: 59, g: 130, b: 246, a: 1 });
    expect(parseColor("rgb(59, 130, 246)")).toEqual({ r: 59, g: 130, b: 246, a: 1 });
    const hsl = parseColor("hsl(217 91% 60%)");
    expect(hsl).not.toBeNull();
    expect(hsl!.r).toBeCloseTo(59, -1);
    expect(hsl!.g).toBeCloseTo(130, -1);
    expect(hsl!.b).toBeCloseTo(246, -1);
  });

  it("round-trips hex through HSL", () => {
    const rgb = parseColor("#3b82f6")!;
    expect(rgbToHex(hslToRgb(rgbToHsl(rgb)))).toBe("#3b82f6");
  });

  it("keeps alpha as an 8-digit hex", () => {
    const color = parseColor("#3b82f680")!;
    expect(color.a).toBeCloseTo(128 / 255, 2);
    expect(rgbToHex(color)).toBe("#3b82f680");
  });

  it("converts white to OKLCH lightness 1 and no chroma", () => {
    const white = rgbToOklch({ r: 255, g: 255, b: 255, a: 1 });
    expect(white.l).toBeCloseTo(1, 5);
    expect(white.c).toBeCloseTo(0, 5);
    expect(colorLuminance({ r: 255, g: 255, b: 255, a: 1 })).toBeCloseTo(1, 5);
    expect(formatOklch(white)).toMatch(/^oklch\(100\.0% 0\.000 /);
  });

  it("rejects nonsense", () => {
    expect(parseColor("rgb(1, 2)")).toBeNull();
    expect(parseColor("#12")).toBeNull();
    expect(parseColor("hsl(nope)")).toBeNull();
  });
});

describe("radix conversion", () => {
  it("parses every base and prefixes", () => {
    expect(parseBigInt("255", 10)).toBe(255n);
    expect(parseBigInt("ff", 16)).toBe(255n);
    expect(parseBigInt("0xff", 16)).toBe(255n);
    expect(parseBigInt("0b1010", 2)).toBe(10n);
    expect(parseBigInt("0o17", 8)).toBe(15n);
    expect(parseBigInt("1 0110", 2)).toBe(22n);
    expect(parseBigInt("-101", 2)).toBe(-5n);
  });

  it("rejects digits outside the base and empty input", () => {
    expect(parseBigInt("2", 2)).toBeNull();
    expect(parseBigInt("g", 16)).toBeNull();
    expect(parseBigInt("", 10)).toBeNull();
    expect(parseBigInt("0x", 16)).toBeNull();
  });

  it("formats and measures huge integers without losing digits", () => {
    const value = 123456789012345678901234567890n;
    expect(parseBigInt(value.toString(36), 36)).toBe(value);
    expect(formatBigInt(255n, 16)).toBe("ff");
    expect(formatBigInt(255n, 2, true)).toBe("1111 1111");
    expect(bitLength(255n)).toBe(8);
    expect(byteLength(255n)).toBe(1);
    expect(bitLength(256n)).toBe(9);
    expect(byteLength(256n)).toBe(2);
    expect(bitLength(0n)).toBe(0);
    expect(digitCount(255n, 16)).toBe(2);
  });
});

describe("html entities", () => {
  it("escapes the five basics in minimal mode", () => {
    expect(encodeHtmlEntities('<a href="x">&</a>', "minimal")).toBe(
      "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;",
    );
  });

  it("uses names for common punctuation", () => {
    expect(encodeHtmlEntities("© — →", "named")).toBe("&copy; &mdash; &rarr;");
  });

  it("falls back to numeric references", () => {
    expect(encodeHtmlEntities("©", "numeric")).toBe("&#169;");
    expect(encodeHtmlEntities("→", "numeric")).toBe("&#8594;");
  });

  it("decodes named, decimal and hex references", () => {
    expect(decodeHtmlEntitiesFallback("&lt;p&gt; &amp; &copy; &#169; &#x1F600;")).toBe(
      "<p> & © © 😀",
    );
  });

  it("leaves unknown references alone and counts the ones it knows", () => {
    expect(decodeHtmlEntitiesFallback("&bogus; &amp;")).toBe("&bogus; &");
    expect(countHtmlEntities("&amp; text &copy; &#169;")).toBe(3);
  });
});

describe("json to TypeScript", () => {
  it("emits interfaces for nested objects", () => {
    const code = jsonToTypeScript(
      { id: 1, name: "Ada", address: { city: "London", zip: "N1" } },
      { rootName: "User" },
    );
    expect(code).toContain("export interface User {");
    expect(code).toContain("address: Address;");
    expect(code).toContain("interface Address {");
    expect(code).toContain("city: string;");
  });

  it("merges array objects and marks missing keys optional", () => {
    const code = jsonToTypeScript(
      [{ id: 1 }, { id: 2, name: "Ada" }],
      { rootName: "Users" },
    );
    expect(code).toContain("export type Users = User[];");
    expect(code).toContain("interface User {");
    expect(code).toContain("name?: string;");
  });

  it("quotes keys that are not identifiers and supports type aliases", () => {
    const code = jsonToTypeScript(
      { "first-name": "Ada", nested: { "0": true } },
      { rootName: "person", style: "type", exported: false },
    );
    expect(code).toContain("type Person = {");
    expect(code).toContain('"first-name": string;');
    expect(code).toContain('"0": boolean;');
    expect(code).not.toContain("export");
  });

  it("handles primitive roots", () => {
    expect(jsonToTypeScript("hello", { rootName: "Greeting" })).toContain(
      "export type Greeting = string;",
    );
  });
});

describe("shelves", () => {
  it("puts every tool on exactly one shelf", () => {
    const counts = new Map<string, number>();
    for (const bundle of BUNDLES) {
      for (const slug of bundle.toolSlugs) counts.set(slug, (counts.get(slug) ?? 0) + 1);
    }
    expect([...counts.entries()].filter(([, count]) => count !== 1)).toEqual([]);
    expect(new Set(TOOLS.map((tool) => tool.slug))).toEqual(new Set(counts.keys()));
  });
});
