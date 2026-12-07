import { ApiError, invalid } from "./errors.ts";
import type { FieldErrors } from "./errors.ts";
import type { Database } from "./types.ts";

type Check<T> = (value: unknown) => T | undefined;
type Shape = Record<string, Check<unknown>>;
type Output<S extends Shape> = { [K in keyof S]: S[K] extends Check<infer T> ? T : never };

export const text = (max: number): Check<string> => (v) =>
  typeof v === "string" && v.trim().length > 0 && v.length <= max ? v.trim() : undefined;

export const int = (min: number, max: number): Check<number> => (v) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined;

export const num: Check<number> = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export const bool: Check<boolean> = (v) => (typeof v === "boolean" ? v : undefined);

export const oneOf = <T extends string>(...values: T[]): Check<T> => (v) =>
  values.find((item) => item === v);

export const instant: Check<string> = (v) => {
  if (typeof v !== "string") return undefined;
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.exec(v);
  if (!match) return undefined;
  const day = new Date(`${match[1]}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== match[1]) return undefined;
  const time = Date.parse(v);
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
};

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parse<S extends Shape>(input: unknown, shape: S, optional: (keyof S)[] = []): Output<S> {
  if (!isObject(input)) throw new ApiError(400, "BAD_REQUEST", "JSON нысаны күтіледі.");
  const errors: FieldErrors = {};
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(shape, key)) errors[key] = "Белгісіз өріс.";
  }
  for (const [key, check] of Object.entries(shape)) {
    if (input[key] === undefined && optional.includes(key)) continue;
    const value = check(input[key]);
    if (value === undefined) errors[key] = "Мәні жоқ немесе жарамсыз.";
    else result[key] = value;
  }
  if (Object.keys(errors).length > 0) throw invalid(errors);
  return result as Output<S>;
}

const nullableText: Check<string | null> = (v) => (v === null ? null : text(200)(v));
const anything: Check<unknown> = (v) => v;
const big = Number.MAX_SAFE_INTEGER;
const role = oneOf("visitor", "coordinator", "admin");

const tables: Record<keyof Database, Shape> = {
  venues: { id: text(100), name: text(200), latitude: num, longitude: num },
  events: {
    id: text(100), venueId: text(100), title: text(200), description: text(2000),
    status: oneOf("draft", "published", "completed", "cancelled"),
    capacity: int(1, 100000), version: int(1, big), startsAt: instant, endsAt: instant,
  },
  bookings: {
    id: text(100), eventId: text(100), userId: text(100), seats: int(1, 10),
    status: oneOf("pending", "confirmed", "rejected", "cancelled"),
    version: int(1, big), createdAt: instant,
  },
  roles: { id: text(100), userId: text(100), role, venueId: nullableText },
  audit: {
    seq: int(1, big), at: instant, actorId: text(100), actorRole: role,
    action: oneOf("event.created", "event.updated", "booking.created", "booking.updated"),
    entityId: text(100), venueId: text(100), ownerId: nullableText, isPublic: bool, version: int(1, big),
  },
  idempotency: { key: text(500), requestHash: text(100), body: anything },
};

export function parseDatabase(input: unknown): Database {
  if (!isObject(input)) throw new Error("Invalid database file");
  const result: Record<string, unknown[]> = {};
  for (const [name, shape] of Object.entries(tables)) {
    const rows = input[name];
    if (!Array.isArray(rows)) throw new Error(`Invalid database table: ${name}`);
    result[name] = rows.map((row) => parse(row, shape));
  }
  return result as unknown as Database;
}
