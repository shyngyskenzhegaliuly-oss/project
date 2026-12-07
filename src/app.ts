import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { ApiError, conflict, forbidden, invalid, notFound, unauthorized } from "./errors.ts";
import {
  addAudit, canSee, checkBookingMove, checkEvent, checkEventMove, isActive, manages, publicEvent, takenSeats,
} from "./rules.ts";
import type { User } from "./rules.ts";
import type { Store } from "./store.ts";
import type { Booking, Database, FestEvent } from "./types.ts";
import { instant, int, oneOf, parse, text } from "./validate.ts";
import { weatherService } from "./weather.ts";

const tokens: Record<string, string> = {
  "demo-visitor": "u-visitor",
  "demo-visitor2": "u-visitor2",
  "demo-coordinator": "u-coord",
  "demo-admin": "u-admin",
};

const eventShape = {
  venueId: text(100),
  title: text(200),
  description: text(2000),
  status: oneOf("draft", "published", "completed", "cancelled"),
  capacity: int(1, 100000),
  startsAt: instant,
  endsAt: instant,
};

const files: Record<string, [string, string]> = {
  "/openapi.yaml": ["openapi.yaml", "text/yaml"],
};
for (const path of ["/Main.html", "/pages/events.html", "/pages/bookings.html", "/pages/register.html"]) {
  files[path] = [`public${path}`, "text/html"];
}
for (const path of ["/js/app.js", "/js/register.js"]) files[path] = [`public${path}`, "text/javascript"];
files["/style_for_project.css"] = ["public/style_for_project.css", "text/css"];
files["/"] = files["/Main.html"]!;

function authenticate(db: Database, req: IncomingMessage): User | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const token = header.replace(/^Bearer /, "");
  const userId = Object.hasOwn(tokens, token) ? tokens[token] : undefined;
  const assigned = db.roles.filter((r) => r.userId === userId);
  const first = assigned[0];
  if (!userId || !first) throw unauthorized();
  return { id: userId, role: first.role, venueIds: assigned.flatMap((r) => (r.venueId ? [r.venueId] : [])) };
}

function required(user: User | null): User {
  if (!user) throw unauthorized();
  return user;
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!req.headers["content-type"]?.startsWith("application/json")) {
    throw new ApiError(400, "BAD_CONTENT_TYPE", "Content-Type application/json болуы тиіс.");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 100_000) throw new ApiError(400, "BODY_TOO_LARGE", "Сұрау тым үлкен.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(400, "INVALID_JSON", "JSON пішімі қате.");
  }
}

function queryInt(query: URLSearchParams, name: string, fallback: number, min: number, max: number) {
  const raw = query.get(name);
  if (raw === null) return fallback;
  const value = /^\d+$/.test(raw) ? int(min, max)(Number(raw)) : undefined;
  if (value === undefined) throw new ApiError(400, "BAD_QUERY", `Сүзгі қате: ${name}`);
  return value;
}

function queryValue<T>(query: URLSearchParams, name: string, check: (v: unknown) => T | undefined) {
  const raw = query.get(name);
  if (raw === null || raw === "") return undefined;
  const value = check(raw);
  if (value === undefined) throw new ApiError(400, "BAD_QUERY", `Сүзгі қате: ${name}`);
  return value;
}

function paginate<T>(items: T[], query: URLSearchParams) {
  const page = queryInt(query, "page", 1, 1, 100000);
  const pageSize = queryInt(query, "pageSize", 10, 1, 50);
  return { items: items.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: items.length };
}

const byKey = <T extends { id: string }>(key: (item: T) => string) => (a: T, b: T) =>
  key(a).localeCompare(key(b)) || a.id.localeCompare(b.id);

function idempotent(
  store: Store, req: IncomingMessage, user: User, path: string, body: unknown, create: (db: Database) => unknown,
) {
  const header = req.headers["idempotency-key"];
  if (typeof header !== "string" || header.length < 8 || header.length > 100) {
    throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key тақырыбы қажет (8–100 таңба).");
  }
  const key = `${user.id}:${path}:${header}`;
  const requestHash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const saved = store.db.idempotency.find((r) => r.key === key);
  if (saved) {
    if (saved.requestHash !== requestHash) {
      throw conflict("IDEMPOTENCY_MISMATCH", "Бұл кілт басқа сұрауға қолданылған.");
    }
    return { status: 200, body: saved.body };
  }
  const result = store.transaction((db) => {
    const created = create(db);
    db.idempotency.push({ key, requestHash, body: created });
    return created;
  });
  return { status: 201, body: result };
}

function checkVersion(actual: number, expected: number) {
  if (actual !== expected) throw conflict("VERSION_CONFLICT", "Дерек өзгерген. Бетті жаңартыңыз.");
}

export function createApp(store: Store, options: { weather?: ReturnType<typeof weatherService>; limit?: number } = {}) {
  const weather = options.weather ?? weatherService();
  const limit = options.limit ?? 60;
  const hits = new Map<string, { count: number; reset: number }>();

  function rateLimit(req: IncomingMessage, res: ServerResponse) {
    const key = req.socket.remoteAddress ?? "unknown";
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) hits.set(key, (entry = { count: 0, reset: now + 60_000 }));
    if (++entry.count > limit) {
      res.setHeader("Retry-After", Math.ceil((entry.reset - now) / 1000));
      throw new ApiError(429, "RATE_LIMITED", "Сұрау тым көп. Кейінірек қайталаңыз.");
    }
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<{ status: number; body: unknown }> {
    const url = new URL(`http://localhost${req.url}`);
    const path = url.pathname;
    const query = url.searchParams;
    const method = req.method;
    const ok = (body: unknown) => ({ status: 200, body });
    if (method === "POST" || method === "PATCH") rateLimit(req, res);
    const user = authenticate(store.db, req);
    const body = method === "POST" || method === "PATCH" ? await readJson(req) : undefined;
    const db = store.db;
    const eventId = /^\/api\/events\/([\w-]+)$/.exec(path)?.[1];
    const bookingId = /^\/api\/bookings\/([\w-]+)$/.exec(path)?.[1];

    if (method === "GET" && path === "/api/events") {
      const q = query.get("q")?.trim().toLocaleLowerCase("kk") ?? "";
      const status = queryValue(query, "status", eventShape.status);
      const from = queryValue(query, "from", instant);
      const to = queryValue(query, "to", instant);
      const venueId = query.get("venueId");
      const found = db.events
        .filter((e) =>
          canSee(user, e) &&
          (!q || `${e.title} ${e.description}`.toLocaleLowerCase("kk").includes(q)) &&
          (!status || e.status === status) &&
          (!venueId || e.venueId === venueId) &&
          (!from || e.endsAt > from) &&
          (!to || e.startsAt < to))
        .sort(byKey((e) => e.startsAt));
      const result = paginate(found, query);
      return ok({ ...result, items: result.items.map((e) => publicEvent(db, e)) });
    }

    if (method === "GET" && eventId) {
      const event = db.events.find((e) => e.id === eventId);
      if (!event || !canSee(user, event)) throw notFound();
      return ok(publicEvent(db, event));
    }

    if (method === "GET" && (path === "/api/me/bookings" || path === "/api/ops/queue")) {
      const me = required(user);
      const queue = path === "/api/ops/queue";
      if (queue && me.role === "visitor") throw forbidden();
      const status = queryValue(query, "status", oneOf("pending", "confirmed", "rejected", "cancelled"))
        ?? (queue ? "pending" : undefined);
      const wanted = query.get("eventId");
      const found = db.bookings
        .filter((b) => {
          const venueId = db.events.find((e) => e.id === b.eventId)?.venueId ?? "";
          return (queue ? manages(me, venueId) : b.userId === me.id) &&
            (!status || b.status === status) && (!wanted || b.eventId === wanted);
        })
        .sort(byKey((b) => b.createdAt));
      return ok(paginate(found, query));
    }

    if (method === "POST" && path === "/api/bookings") {
      const me = required(user);
      if (me.role !== "visitor") throw forbidden();
      const input = parse(body, { eventId: text(100), seats: int(1, 10), expectedVersion: int(1, 1e9) });
      return idempotent(store, req, me, path, input, (draft) => {
        const event = draft.events.find((e) => e.id === input.eventId);
        if (!event || !canSee(me, event)) throw notFound();
        checkVersion(event.version, input.expectedVersion);
        if (event.status !== "published" || event.endsAt <= new Date().toISOString()) {
          throw conflict("EVENT_NOT_BOOKABLE", "Бұл іс-шараны брондау мүмкін емес.");
        }
        if (draft.bookings.some((b) => b.eventId === event.id && b.userId === me.id && isActive(b))) {
          throw conflict("ALREADY_BOOKED", "Сізде белсенді бронь бар.");
        }
        if (takenSeats(draft, event.id) + input.seats > event.capacity) {
          throw conflict("NOT_ENOUGH_SEATS", "Бос орын жеткіліксіз.");
        }
        const booking: Booking = {
          id: `b-${randomUUID()}`, eventId: event.id, userId: me.id, seats: input.seats,
          status: "pending", version: 1, createdAt: new Date().toISOString(),
        };
        draft.bookings.push(booking);
        addAudit(draft, me, {
          action: "booking.created", entityId: booking.id, venueId: event.venueId,
          ownerId: me.id, isPublic: false, version: 1,
        });
        return booking;
      });
    }

    if (method === "PATCH" && bookingId) {
      const me = required(user);
      const input = parse(body, { status: oneOf("confirmed", "rejected", "cancelled"), expectedVersion: int(1, 1e9) });
      return ok(store.transaction((draft) => {
        const booking = draft.bookings.find((b) => b.id === bookingId);
        const event = draft.events.find((e) => e.id === booking?.eventId);
        if (!booking || !event || (booking.userId !== me.id && !manages(me, event.venueId))) throw notFound();
        checkVersion(booking.version, input.expectedVersion);
        checkBookingMove(me, booking, event.venueId, input.status);
        booking.status = input.status;
        booking.version++;
        addAudit(draft, me, {
          action: "booking.updated", entityId: booking.id, venueId: event.venueId,
          ownerId: booking.userId, isPublic: false, version: booking.version,
        });
        return booking;
      }));
    }

    if (method === "POST" && path === "/api/events") {
      const me = required(user);
      if (me.role === "visitor") throw forbidden();
      const input = parse(body, eventShape);
      if (!manages(me, input.venueId)) throw forbidden();
      if (input.status !== "draft" && input.status !== "published") {
        throw invalid({ status: "Жаңа іс-шара draft немесе published болуы тиіс." });
      }
      return idempotent(store, req, me, path, input, (draft) => {
        const event: FestEvent = { ...input, id: `e-${randomUUID()}`, version: 1 };
        checkEvent(draft, event);
        draft.events.push(event);
        addAudit(draft, me, {
          action: "event.created", entityId: event.id, venueId: event.venueId,
          ownerId: null, isPublic: event.status === "published", version: 1,
        });
        return publicEvent(draft, event);
      });
    }

    if (method === "PATCH" && eventId) {
      const me = required(user);
      if (me.role === "visitor") throw forbidden();
      const { expectedVersion, ...changes } = parse(
        body, { ...eventShape, expectedVersion: int(1, 1e9) }, Object.keys(eventShape) as (keyof typeof eventShape)[],
      );
      return ok(store.transaction((draft) => {
        const index = draft.events.findIndex((e) => e.id === eventId);
        const old = draft.events[index];
        if (!old || !manages(me, old.venueId)) throw notFound();
        checkVersion(old.version, expectedVersion);
        if (old.status === "completed" || old.status === "cancelled") {
          throw conflict("EVENT_CLOSED", "Жабылған іс-шара өзгертілмейді.");
        }
        const event: FestEvent = { ...old, ...changes, version: old.version + 1 };
        if (!manages(me, event.venueId)) throw forbidden();
        checkEventMove(old.status, event.status);
        checkEvent(draft, event);
        draft.events[index] = event;
        if (event.status === "cancelled") {
          for (const booking of draft.bookings.filter((b) => b.eventId === event.id && isActive(b))) {
            booking.status = "cancelled";
            booking.version++;
            addAudit(draft, me, {
              action: "booking.updated", entityId: booking.id, venueId: event.venueId,
              ownerId: booking.userId, isPublic: false, version: booking.version,
            });
          }
        }
        for (const venueId of new Set([old.venueId, event.venueId])) {
          addAudit(draft, me, {
            action: "event.updated", entityId: event.id, venueId,
            ownerId: null, isPublic: old.status === "published" || event.status === "published", version: event.version,
          });
        }
        return publicEvent(draft, event);
      }));
    }

    if (method === "GET" && path === "/api/audit") {
      const me = required(user);
      if (me.role === "visitor") throw forbidden();
      const venueId = query.get("venueId");
      if (venueId && !manages(me, venueId)) throw forbidden();
      const found = db.audit.filter((a) => manages(me, a.venueId) && (!venueId || a.venueId === venueId));
      return ok(paginate(found.toReversed(), query));
    }

    if (method === "GET" && path === "/api/changes") {
      const afterSeq = queryInt(query, "afterSeq", 0, 0, Number.MAX_SAFE_INTEGER);
      const visible = db.audit.filter((a) =>
        a.seq > afterSeq && (a.isPublic || manages(user, a.venueId) || (user !== null && a.ownerId === user.id)));
      const page = visible.slice(0, 100);
      const hasMore = visible.length > page.length;
      return ok({
        items: page.map(({ seq, at, action, entityId, version }) => ({ seq, at, action, entityId, version })),
        nextSeq: hasMore ? page.at(-1)!.seq : Math.max(afterSeq, db.audit.at(-1)?.seq ?? 0),
        hasMore,
      });
    }

    if (method === "GET" && path === "/api/weather") {
      const venue = db.venues.find((v) => v.id === (query.get("venueId") ?? "v-stage"));
      if (!venue) throw notFound();
      return ok(await weather(venue));
    }

    throw notFound();
  }

  return createServer(async (req, res) => {
    const requestId = randomUUID();
    res.setHeader("X-Request-Id", requestId);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      const pathname = (req.url ?? "").split("?")[0]!;
      const file = req.method === "GET" && Object.hasOwn(files, pathname) ? files[pathname] : undefined;
      if (file) {
        const content = await readFile(new URL(`../${file[0]}`, import.meta.url));
        res.writeHead(200, { "Content-Type": `${file[1]}; charset=utf-8` });
        res.end(content);
        return;
      }
      const result = await route(req, res);
      send(result.status, result.body);
    } catch (error) {
      if (error instanceof ApiError) {
        send(error.status, { code: error.code, message: error.message, fieldErrors: error.fieldErrors, requestId });
      } else {
        console.error(requestId, error);
        send(500, { code: "INTERNAL_ERROR", message: "Сервер қатесі.", requestId });
      }
    }
  });
}
