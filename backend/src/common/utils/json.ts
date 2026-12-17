/** A value a JSON column can store. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/**
 * Converts a plain object to what a JSON column stores, exactly as
 * JSON.stringify would (undefined dropped, Dates and Decimals via toJSON);
 * bigint values become strings instead of throwing.
 */
export function toJsonObject(value: Record<string, unknown>): JsonObject {
  return JSON.parse(JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))) as JsonObject;
}
