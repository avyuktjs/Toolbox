/**
 * HTML entity encoding and decoding for the Entities tool.
 *
 * Decoding uses the browser's own parser when one exists, because the full
 * named-entity list is large and versioned by the HTML spec. The fallback
 * covers numeric entities and the names this tool emits, which is also what
 * the unit tests run against.
 */

export type EntityMode = "minimal" | "named" | "numeric";

const BASIC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Common typographic and symbol entities worth naming instead of numbering. */
const NAMED: Record<string, string> = {
  "©": "&copy;",
  "®": "&reg;",
  "™": "&trade;",
  "—": "&mdash;",
  "–": "&ndash;",
  "…": "&hellip;",
  "“": "&ldquo;",
  "”": "&rdquo;",
  "‘": "&lsquo;",
  "’": "&rsquo;",
  "•": "&bull;",
  "€": "&euro;",
  "£": "&pound;",
  "¥": "&yen;",
  "¢": "&cent;",
  "°": "&deg;",
  "±": "&plusmn;",
  "×": "&times;",
  "÷": "&divide;",
  "←": "&larr;",
  "→": "&rarr;",
  "↑": "&uarr;",
  "↓": "&darr;",
  "↔": "&harr;",
  "∞": "&infin;",
  "≠": "&ne;",
  "≤": "&le;",
  "≥": "&ge;",
  "µ": "&micro;",
  "§": "&sect;",
  "¶": "&para;",
  "†": "&dagger;",
  "‡": "&Dagger;",
  "‰": "&permil;",
  "′": "&prime;",
  "″": "&Prime;",
};

const NAMED_LOOKUP: Record<string, string> = Object.fromEntries(
  Object.entries(NAMED).map(([char, entity]) => [entity.slice(1, -1), char]),
);
NAMED_LOOKUP.nbsp = "\u00a0";
NAMED_LOOKUP.apos = "'";
NAMED_LOOKUP.amp = "&";
NAMED_LOOKUP.lt = "<";
NAMED_LOOKUP.gt = ">";
NAMED_LOOKUP.quot = '"';

/**
 * Encode text as HTML entities.
 *
 * - `minimal` escapes only `& < > " '`.
 * - `named` also uses readable names for common punctuation and symbols,
 *   then falls back to decimal references for every other non-ASCII codepoint.
 * - `numeric` keeps the five basics named and turns the rest into decimals.
 */
export function encodeHtmlEntities(input: string, mode: EntityMode = "named"): string {
  let output = "";
  for (const char of input) {
    const basic = BASIC[char];
    if (basic) {
      output += basic;
      continue;
    }
    if (char.codePointAt(0)! < 128 || mode === "minimal") {
      output += char;
      continue;
    }
    if (mode === "named" && NAMED[char]) {
      output += NAMED[char];
      continue;
    }
    output += `&#${char.codePointAt(0)};`;
  }
  return output;
}

function parseReference(body: string): string | null {
  if (body.startsWith("#")) {
    const hex = body[1]?.toLowerCase() === "x";
    const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return null;
    if (code >= 0xd800 && code <= 0xdfff) return null;
    return String.fromCodePoint(code);
  }
  return NAMED_LOOKUP[body] ?? null;
}

/** Decode named and numeric entities without a DOM. Used on the server and in tests. */
export function decodeHtmlEntitiesFallback(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, body: string) => {
    return parseReference(body) ?? match;
  });
}

/**
 * Decode entities with the browser's parser when available. A detached
 * `<textarea>` is a raw-text element, so entity references are decoded while
 * any markup in the input stays text instead of becoming live DOM.
 */
export function decodeHtmlEntities(input: string): string {
  if (typeof document === "undefined") return decodeHtmlEntitiesFallback(input);
  const area = document.createElement("textarea");
  // Escape literal angle brackets before the parser sees them. The result is
  // still RCDATA, so entity references decode and no markup becomes live.
  area.innerHTML = input.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return area.value;
}

/** How many entity references appear in a string. */
export function countHtmlEntities(input: string): number {
  return input.match(/&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]+);/gi)?.length ?? 0;
}
