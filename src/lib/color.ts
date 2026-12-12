/**
 * Color parsing and conversion for the Color Converter.
 *
 * Everything here is pure so the maths can be tested without a browser.
 * Alpha is carried through every format; channels are rounded only when a
 * human-readable string is produced.
 */

export interface ColorValue {
  r: number;
  g: number;
  b: number;
  /** 0–1 */
  a: number;
}

export interface HslValue {
  /** 0–360 */
  h: number;
  /** 0–100 */
  s: number;
  /** 0–100 */
  l: number;
  /** 0–1 */
  a: number;
}

export interface OklchValue {
  /** 0–1 */
  l: number;
  /** 0–0.4-ish for sRGB */
  c: number;
  /** 0–360 */
  h: number;
  /** 0–1 */
  a: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function parseAlpha(raw: string | undefined): number {
  if (!raw) return 1;
  const text = raw.trim();
  const value = text.endsWith("%") ? Number.parseFloat(text) / 100 : Number.parseFloat(text);
  return Number.isFinite(value) ? clamp(value, 0, 1) : 1;
}

function parseChannel(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  // CSS allows percentages in rgb() as well as 0–255 numbers.
  const value = text.endsWith("%") ? Number.parseFloat(text) * 2.55 : Number.parseFloat(text);
  return Number.isFinite(value) ? clamp(value, 0, 255) : null;
}

function splitColorBody(body: string): { parts: string[]; alpha?: string } {
  const [main, alpha] = body.split("/");
  const parts = (main.includes(",") ? main.split(",") : main.trim().split(/\s+/))
    .map((part) => part.trim())
    .filter(Boolean);
  return { parts, alpha: alpha?.trim() };
}

function parseHex(input: string): ColorValue | null {
  let hex = input.replace(/^#/, "").trim();
  if (!/^[0-9a-f]+$/i.test(hex)) return null;
  if (hex.length === 3 || hex.length === 4) {
    hex = hex
      .split("")
      .map((char) => char + char)
      .join("");
  }
  if (hex.length !== 6 && hex.length !== 8) return null;
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return { r, g, b, a };
}

function parseRgb(input: string): ColorValue | null {
  const match = /^rgba?\((.*)\)$/i.exec(input);
  if (!match) return null;
  const { parts, alpha } = splitColorBody(match[1]);
  if (parts.length !== 3 && parts.length !== 4) return null;
  const [r, g, b] = parts.slice(0, 3).map(parseChannel);
  if (r == null || g == null || b == null) return null;
  return { r, g, b, a: parseAlpha(alpha ?? parts[3]) };
}

function parseHsl(input: string): ColorValue | null {
  const match = /^hsla?\((.*)\)$/i.exec(input);
  if (!match) return null;
  const { parts, alpha } = splitColorBody(match[1]);
  if (parts.length !== 3 && parts.length !== 4) return null;
  const h = Number.parseFloat(parts[0].replace(/deg$/i, ""));
  const s = Number.parseFloat(parts[1]);
  const l = Number.parseFloat(parts[2]);
  if (!Number.isFinite(h) || !Number.isFinite(s) || !Number.isFinite(l)) return null;
  return hslToRgb({ h: ((h % 360) + 360) % 360, s: clamp(s, 0, 100), l: clamp(l, 0, 100), a: parseAlpha(alpha ?? parts[3]) });
}

/** Accepts #rgb/#rgba/#rrggbb/#rrggbbaa, rgb()/rgba() and hsl()/hsla(). */
export function parseColor(input: string): ColorValue | null {
  const text = input.trim().toLowerCase();
  if (!text) return null;
  if (text.startsWith("#")) return parseHex(text);
  if (text.startsWith("rgb")) return parseRgb(text);
  if (text.startsWith("hsl")) return parseHsl(text);
  return parseHex(text);
}

const toHexByte = (value: number) => Math.round(clamp(value, 0, 255)).toString(16).padStart(2, "0");

export function rgbToHex({ r, g, b, a }: ColorValue): string {
  const alpha = a < 1 ? toHexByte(a * 255) : "";
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}${alpha}`;
}

export function rgbToHsl({ r, g, b, a }: ColorValue): HslValue {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const delta = max - min;
    s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    if (max === rn) h = (gn - bn) / delta + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;
    h /= 6;
  }

  return { h: h * 360, s: s * 100, l: l * 100, a };
}

function hueToRgb(p: number, q: number, t: number): number {
  let channel = t;
  if (channel < 0) channel += 1;
  if (channel > 1) channel -= 1;
  if (channel < 1 / 6) return p + (q - p) * 6 * channel;
  if (channel < 1 / 2) return q;
  if (channel < 2 / 3) return p + (q - p) * (2 / 3 - channel) * 6;
  return p;
}

export function hslToRgb({ h, s, l, a }: HslValue): ColorValue {
  const hue = (((h % 360) + 360) % 360) / 360;
  const sat = clamp(s, 0, 100) / 100;
  const light = clamp(l, 0, 100) / 100;

  if (sat === 0) {
    const gray = Math.round(light * 255);
    return { r: gray, g: gray, b: gray, a };
  }

  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
  const p = 2 * light - q;
  return {
    r: Math.round(hueToRgb(p, q, hue + 1 / 3) * 255),
    g: Math.round(hueToRgb(p, q, hue) * 255),
    b: Math.round(hueToRgb(p, q, hue - 1 / 3) * 255),
    a,
  };
}

const srgbToLinear = (value: number) => {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/** sRGB → OKLab → OKLCH (D65 white point). */
export function rgbToOklch({ r, g, b, a }: ColorValue): OklchValue {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const lCube = Math.cbrt(l);
  const mCube = Math.cbrt(m);
  const sCube = Math.cbrt(s);

  const lightness = 0.2104542553 * lCube + 0.793617785 * mCube - 0.0040720468 * sCube;
  const aAxis = 1.9779984951 * lCube - 2.428592205 * mCube + 0.4505937099 * sCube;
  const bAxis = 0.0259040371 * lCube + 0.7827717662 * mCube - 0.808675766 * sCube;

  const chroma = Math.hypot(aAxis, bAxis);
  const hue = ((Math.atan2(bAxis, aAxis) * 180) / Math.PI + 360) % 360;
  return { l: lightness, c: chroma, h: hue, a };
}

export function formatRgb({ r, g, b, a }: ColorValue): string {
  const channels = `${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}`;
  return a < 1 ? `rgba(${channels}, ${Number(a.toFixed(3))})` : `rgb(${channels})`;
}

export function formatHsl({ h, s, l, a }: HslValue): string {
  const values = `${Math.round(h)}, ${Math.round(s)}%, ${Math.round(l)}%`;
  return a < 1 ? `hsla(${values}, ${Number(a.toFixed(3))})` : `hsl(${values})`;
}

export function formatOklch({ l, c, h, a }: OklchValue): string {
  const alpha = a < 1 ? ` / ${Number((a * 100).toFixed(1))}%` : "";
  return `oklch(${(l * 100).toFixed(1)}% ${c.toFixed(3)} ${h.toFixed(1)}${alpha})`;
}

/** WCAG relative luminance, handy for picking readable text on a swatch. */
export function colorLuminance({ r, g, b }: ColorValue): number {
  const [lr, lg, lb] = [r, g, b].map(srgbToLinear);
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}
