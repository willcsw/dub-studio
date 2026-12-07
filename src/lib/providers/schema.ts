/** A small JSON Schema checker covering what the pipeline's schemas use. */

export type JsonSchema = Record<string, unknown>;

/** Returns a description of the first mismatch, or null if `value` fits `schema`. */
export function checkSchema(value: unknown, schema: JsonSchema, path = "$"): string | null {
  const type = schema.type as string | undefined;
  if (type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return `${path} should be an object`;
    const obj = value as Record<string, unknown>;
    for (const key of (schema.required as string[] | undefined) ?? []) {
      if (!(key in obj)) return `${path}.${key} is missing`;
    }
    const props = (schema.properties as Record<string, JsonSchema> | undefined) ?? {};
    for (const [key, sub] of Object.entries(props)) {
      if (key in obj) {
        const p = checkSchema(obj[key], sub, `${path}.${key}`);
        if (p) return p;
      }
    }
    return null;
  }
  if (type === "array") {
    if (!Array.isArray(value)) return `${path} should be a list`;
    const items = schema.items as JsonSchema | undefined;
    if (items) {
      for (let i = 0; i < value.length; i++) {
        const p = checkSchema(value[i], items, `${path}[${i}]`);
        if (p) return p;
      }
    }
    return null;
  }
  if (type === "string") {
    if (typeof value !== "string") return `${path} should be text`;
    const allowed = schema.enum as string[] | undefined;
    if (allowed && !allowed.includes(value)) return `${path} should be one of ${allowed.join(", ")}`;
    return null;
  }
  if (type === "integer") return Number.isInteger(value) ? null : `${path} should be a whole number`;
  if (type === "number") return typeof value === "number" ? null : `${path} should be a number`;
  if (type === "boolean") return typeof value === "boolean" ? null : `${path} should be true or false`;
  return null;
}
