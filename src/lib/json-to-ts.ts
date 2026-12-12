/**
 * Infer TypeScript declarations from a parsed JSON value.
 *
 * The output is intentionally conservative: JSON has no date or tuple types,
 * so strings stay `string`, numbers stay `number`, and arrays get the union
 * of their element types. Array-of-object shapes are merged, with keys that
 * are missing from some items marked optional.
 */

export type TypeStyle = "interface" | "type";

export interface JsonToTsOptions {
  rootName?: string;
  style?: TypeStyle;
  exported?: boolean;
}

interface Emitter {
  declarations: string[];
  used: Set<string>;
  style: TypeStyle;
  exported: boolean;
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** "user-profile" → "UserProfile"; a leading digit gets a Type prefix. */
export function sanitizeTypeName(input: string): string {
  const words = input
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const name = words.map((word) => word[0].toUpperCase() + word.slice(1)).join("");
  if (!name) return "Root";
  return /^[A-Za-z_$]/.test(name) ? name : `Type${name}`;
}

function reserveName(emitter: Emitter, preferred: string): string {
  const base = sanitizeTypeName(preferred);
  let name = base;
  let suffix = 2;
  while (emitter.used.has(name)) {
    name = `${base}${suffix}`;
    suffix += 1;
  }
  emitter.used.add(name);
  return name;
}

/** A readable element name for an array property: `users` → `User`. */
function singular(name: string): string {
  if (/ies$/i.test(name)) return name.slice(0, -3) + "y";
  if (/(ses|xes|zes|ches|shes)$/i.test(name)) return name.slice(0, -2);
  if (/s$/i.test(name) && !/ss$/i.test(name)) return name.slice(0, -1);
  return `${name}Item`;
}

function propertyKey(key: string): string {
  return IDENTIFIER.test(key) ? key : JSON.stringify(key);
}

function arrayType(elementType: string): string {
  return elementType.includes(" | ") ? `(${elementType})[]` : `${elementType}[]`;
}

function declarationFor(
  emitter: Emitter,
  name: string,
  lines: string[],
  exported: boolean,
): string {
  const body = lines.length > 0 ? `{\n${lines.join("\n")}\n}` : "{}";
  const prefix = exported ? "export " : "";
  return emitter.style === "interface"
    ? `${prefix}interface ${name} ${body}`
    : `${prefix}type ${name} = ${body};`;
}

/**
 * Emit one interface/type for a set of object shapes. Multiple objects are
 * merged so `[{ id: 1 }, { id: 2, name: "Ada" }]` produces one interface
 * with an optional `name`.
 */
function objectType(
  objects: Record<string, unknown>[],
  preferredName: string,
  emitter: Emitter,
  isRoot: boolean,
): { name: string; declaration: string } {
  const name = reserveName(emitter, preferredName);
  const keys: string[] = [];
  const valuesByKey = new Map<string, unknown[]>();

  for (const object of objects) {
    for (const [key, value] of Object.entries(object)) {
      if (!valuesByKey.has(key)) {
        keys.push(key);
        valuesByKey.set(key, []);
      }
      valuesByKey.get(key)!.push(value);
    }
  }

  const lines = keys.map((key) => {
    const values = valuesByKey.get(key)!;
    const optional = values.length < objects.length;
    const type = typeForValues(values, sanitizeTypeName(key), emitter);
    return `  ${propertyKey(key)}${optional ? "?" : ""}: ${type};`;
  });

  return {
    name,
    declaration: declarationFor(emitter, name, lines, isRoot && emitter.exported),
  };
}

/** Infer a type expression from one or more values of the same property. */
function typeForValues(values: unknown[], preferredName: string, emitter: Emitter): string {
  const present = values.filter((value) => value !== undefined);
  if (present.length === 0) return "undefined";

  const hasNull = present.some((value) => value === null);
  const nonNull = present.filter((value) => value !== null);

  const objects = nonNull.filter(isPlainObject);
  const arrays = nonNull.filter(Array.isArray) as unknown[][];
  const primitives = nonNull.filter((value) => !isPlainObject(value) && !Array.isArray(value));

  const parts: string[] = [];

  if (objects.length > 0) {
    const { name, declaration } = objectType(objects, preferredName, emitter, false);
    emitter.declarations.push(declaration);
    parts.push(name);
  }

  if (arrays.length > 0) {
    const elements = arrays.flat();
    const elementType =
      elements.length > 0 ? typeForValues(elements, singular(preferredName), emitter) : "unknown";
    parts.push(arrayType(elementType));
  }

  for (const type of new Set(primitives.map((value) => typeof value))) parts.push(type);
  if (hasNull) parts.push("null");

  return parts.join(" | ");
}

/** Convert a parsed JSON value into TypeScript declarations. */
export function jsonToTypeScript(value: unknown, options: JsonToTsOptions = {}): string {
  const rootName = sanitizeTypeName(options.rootName?.trim() || "Root");
  const emitter: Emitter = {
    declarations: [],
    used: new Set(),
    style: options.style ?? "interface",
    exported: options.exported ?? true,
  };

  if (isPlainObject(value)) {
    const { declaration } = objectType([value], rootName, emitter, true);
    return [declaration, ...emitter.declarations].join("\n\n");
  }

  const type = typeForValues([value], rootName, emitter);
  const prefix = emitter.exported ? "export " : "";
  // An array or primitive root cannot be an interface, even in interface mode.
  const declaration = `${prefix}type ${rootName} = ${type};`;
  return [declaration, ...emitter.declarations].join("\n\n");
}
