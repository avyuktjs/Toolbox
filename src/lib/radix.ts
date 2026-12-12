/**
 * BigInt radix helpers for the Number Base Converter.
 *
 * JavaScript's Number tops out around 2^53; pasting a 64-bit ID into a base
 * tool should not silently lose digits, so every conversion uses BigInt.
 */

export const BASES = [2, 8, 10, 16, 36] as const;
export type Base = (typeof BASES)[number];

const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";

/**
 * Parse an unsigned (or leading `-`) integer in any base from 2 to 36.
 * Spaces and underscores are ignored so grouped binary/hex pastes work.
 * Returns null for an empty string or any digit outside the base.
 */
export function parseBigInt(input: string, base: number): bigint | null {
  if (!Number.isInteger(base) || base < 2 || base > 36) return null;

  let text = input.trim().replace(/[\s_]/g, "");
  if (!text) return null;

  let sign = 1n;
  if (text.startsWith("-")) {
    sign = -1n;
    text = text.slice(1);
  } else if (text.startsWith("+")) {
    text = text.slice(1);
  }

  const prefix = text.slice(0, 2).toLowerCase();
  if (
    (prefix === "0x" && base === 16) ||
    (prefix === "0b" && base === 2) ||
    (prefix === "0o" && base === 8)
  ) {
    text = text.slice(2);
  }
  if (!text) return null;

  let value = 0n;
  const radix = BigInt(base);
  for (const char of text.toLowerCase()) {
    const digit = DIGITS.indexOf(char);
    if (digit < 0 || digit >= base) return null;
    value = value * radix + BigInt(digit);
  }
  return sign * value;
}

function groupRight(text: string, size: number): string {
  const negative = text.startsWith("-");
  const digits = negative ? text.slice(1) : text;
  const grouped = digits.replace(new RegExp(`(.{${size}})(?=.)`, "g"), "$1 ");
  return negative ? `-${grouped}` : grouped;
}

/** Render a BigInt in the requested base, optionally grouping binary nibbles. */
export function formatBigInt(value: bigint, base: number, grouped = false): string {
  if (!Number.isInteger(base) || base < 2 || base > 36) return "";
  const text = value.toString(base);
  return grouped && base === 2 ? groupRight(text, 4) : text;
}

/** Number of significant bits in the absolute value. Zero has zero bits. */
export function bitLength(value: bigint): number {
  const abs = value < 0n ? -value : value;
  return abs === 0n ? 0 : abs.toString(2).length;
}

/** Bytes needed to hold the value, rounded up to a whole byte. */
export function byteLength(value: bigint): number {
  return Math.ceil(bitLength(value) / 8);
}

/** Digits in the absolute value when rendered in the requested base. */
export function digitCount(value: bigint, base: number): number {
  const abs = value < 0n ? -value : value;
  return abs.toString(base).length;
}
