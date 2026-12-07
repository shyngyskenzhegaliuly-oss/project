import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { Store } from "../src/store.ts";
import { weatherService } from "../src/weather.ts";

const server = createApp(new Store(null), {
  limit: 1000,
  weather: weatherService(async () => { throw new Error("offline"); }),
});
let base = "";

before(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); });

async function call(method: string, path: string, who?: string, body?: unknown, key?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (who) headers.Authorization = `Bearer demo-${who}`;
  if (key) headers["Idempotency-Key"] = key;
  const response = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, data: (await response.json()) as any };
}

const booking = { eventId: "e-1", seats: 2, expectedVersion: 1 };

test("booking: 201, replay, duplicate, capacity, permissions, version", async () => {
  const first = await call("POST", "/api/bookings", "visitor", booking, "key-00001");
  assert.equal(first.status, 201);
  const replay = await call("POST", "/api/bookings", "visitor", booking, "key-00001");
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.data, first.data);
  assert.equal((await call("POST", "/api/bookings", "visitor", { ...booking, seats: 3 }, "key-00001")).data.code, "IDEMPOTENCY_MISMATCH");
  assert.equal((await call("POST", "/api/bookings", "visitor", booking, "key-00002")).data.code, "ALREADY_BOOKED");
  assert.equal((await call("GET", "/api/events/e-1")).data.remaining, 48);
  const low = await call("PATCH", "/api/events/e-1", "admin", { capacity: 1, expectedVersion: 1 });
  assert.equal(low.data.code, "CAPACITY_BELOW_BOOKED");
  const path = `/api/bookings/${first.data.id}`;
  assert.equal((await call("PATCH", path, "visitor2", { status: "cancelled", expectedVersion: 1 })).status, 404);
  assert.equal((await call("PATCH", path, "visitor", { status: "confirmed", expectedVersion: 1 })).status, 403);
  assert.equal((await call("PATCH", path, "coordinator", { status: "confirmed", expectedVersion: 1 })).status, 200);
  assert.equal((await call("PATCH", path, "visitor", { status: "cancelled", expectedVersion: 1 })).data.code, "VERSION_CONFLICT");
});

test("events: overlap uses [start, end), version grows", async () => {
  const event = {
    venueId: "v-stage", title: "Тест", description: "Тест", status: "published", capacity: 10,
    startsAt: "2026-12-15T14:00:00Z", endsAt: "2026-12-15T16:00:00Z",
  };
  assert.equal((await call("POST", "/api/events", "coordinator", event, "event-0001")).data.code, "TIME_OVERLAP");
  const next = { ...event, startsAt: "2026-12-15T20:00:00+05:00", endsAt: "2026-12-15T22:00:00+05:00" };
  const created = await call("POST", "/api/events", "coordinator", next, "event-0002");
  assert.equal(created.status, 201);
  assert.equal(created.data.startsAt, "2026-12-15T15:00:00.000Z");
  const updated = await call("PATCH", `/api/events/${created.data.id}`, "coordinator", { title: "Жаңа", expectedVersion: 1 });
  assert.equal(updated.data.version, 2);
});

test("errors, access to audit and changes, weather outage", async () => {
  assert.equal((await call("GET", "/api/me/bookings")).status, 401);
  assert.equal((await call("GET", "/api/audit", "visitor")).status, 403);
  assert.equal((await call("GET", "/api/audit?venueId=v-expo", "coordinator")).status, 403);
  assert.equal((await call("GET", "/api/events?page=0")).status, 400);
  const bad = await call("POST", "/api/bookings", "visitor", { eventId: "e-2" }, "key-00003");
  assert.equal(bad.status, 422);
  assert.ok(bad.data.fieldErrors.seats && bad.data.requestId);
  const anonymous = await call("GET", "/api/changes?afterSeq=0");
  assert.ok(anonymous.data.items.every((c: any) => c.action.startsWith("event.")));
  assert.equal((await call("GET", "/api/weather")).status, 503);
  assert.equal((await call("GET", "/api/events")).status, 200);
});

test("weather: 15 minute cache, then stale data", async () => {
  let time = 0;
  let calls = 0;
  const raw = { current_units: { temperature_2m: "°C", wind_speed_10m: "km/h" }, current: { temperature_2m: 1, wind_speed_10m: 2 } };
  const get = weatherService(async () => { if (++calls > 1) throw new Error("offline"); return raw; }, () => time);
  const venue = { id: "v", name: "v", latitude: 1, longitude: 2 };
  await get(venue);
  time = 14 * 60_000;
  assert.equal((await get(venue)).stale, false);
  assert.equal(calls, 1);
  time = 16 * 60_000;
  assert.equal((await get(venue)).stale, true);
});

test("rate limit gives 429", async () => {
  const limited = createApp(new Store(null), { limit: 1 });
  await new Promise<void>((done) => limited.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(limited.address() as AddressInfo).port}/api/bookings`;
  await fetch(url, { method: "POST" });
  assert.equal((await fetch(url, { method: "POST" })).status, 429);
  limited.close();
});
