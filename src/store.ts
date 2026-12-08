import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ApiError } from "./errors.ts";
import { parseDatabase } from "./validate.ts";
import type { Booking, Database } from "./types.ts";

function seed(): Database {
  const titles = [
    ["Музыкалық фестиваль", "Танымал орындаушылардың концерттері.", "v-stage"],
    ["Өнер көрмесі", "Суретшілер мен қолөнершілер көрмесі.", "v-expo"],
    ["Шығармашылық шеберхана", "Жаңа дағдыларды үйренуге арналған сабақтар.", "v-work"],
    ["Street Food Festival", "Әртүрлі елдердің көше тағамдары.", "v-square"],
    ["Би фестивалі", "Заманауи және дәстүрлі би қойылымдары.", "v-stage"],
    ["Кино кеші", "Ашық аспан астындағы кино көрсетілімі.", "v-square"],
  ];
  const sizes = [
    { capacity: 120, taken: 70 },
    { capacity: 60, taken: 24 },
    { capacity: 30, taken: 18 },
    { capacity: 200, taken: 145 },
    { capacity: 80, taken: 52 },
    { capacity: 150, taken: 96 },
  ];
  const bookings: Booking[] = sizes.flatMap(({ taken }, i) => {
    const seats = Array.from({ length: Math.ceil(taken / 10) }, (_, n) => Math.min(10, taken - n * 10));
    return seats.map((count, n) => ({
      id: `b-seed-${i + 1}-${n + 1}`,
      eventId: `e-${i + 1}`,
      userId: `guest-${i + 1}-${n + 1}`,
      seats: count,
      status: "confirmed" as const,
      version: 1,
      createdAt: `2026-12-01T10:${String(n).padStart(2, "0")}:00.000Z`,
    }));
  });
  const venue = (id: string, name: string) => ({ id, name, latitude: 44.85, longitude: 65.51 });
  return {
    venues: [
      venue("v-stage", "Негізгі сахна"),
      venue("v-expo", "Көрме орталығы"),
      venue("v-work", "Шеберхана"),
      venue("v-square", "Фестиваль алаңы"),
    ],
    events: titles.map(([title, description, venueId], i) => ({
      id: `e-${i + 1}`,
      venueId: venueId!,
      title: title!,
      description: description!,
      status: "published",
      capacity: sizes[i]!.capacity,
      version: 1,
      startsAt: `2026-12-${15 + i}T13:00:00.000Z`,
      endsAt: `2026-12-${15 + i}T15:00:00.000Z`,
    })),
    bookings,
    roles: [
      { id: "r-1", userId: "u-visitor", role: "visitor", venueId: null },
      { id: "r-2", userId: "u-visitor2", role: "visitor", venueId: null },
      { id: "r-3", userId: "u-coord", role: "coordinator", venueId: "v-stage" },
      { id: "r-4", userId: "u-admin", role: "admin", venueId: null },
    ],
    audit: [],
    idempotency: [],
  };
}

export class Store {
  db: Database;
  file: string | null;

  constructor(file: string | null) {
    this.file = file;
    this.db = file && existsSync(file) ? parseDatabase(JSON.parse(readFileSync(file, "utf8"))) : seed();
  }

  transaction<T>(change: (draft: Database) => T): T {
    const draft = structuredClone(this.db);
    const result = change(draft);
    if (this.file) {
      try {
        mkdirSync(dirname(this.file), { recursive: true });
        writeFileSync(`${this.file}.tmp`, JSON.stringify(draft, null, 2));
        renameSync(`${this.file}.tmp`, this.file);
      } catch {
        throw new ApiError(503, "STORAGE_UNAVAILABLE", "Дерек сақтау уақытша қолжетімсіз.");
      }
    }
    this.db = draft;
    return result;
  }
}