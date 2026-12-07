import { conflict, forbidden, invalid, notFound } from "./errors.ts";
import type { AuditEvent, Booking, BookingStatus, Database, EventStatus, FestEvent, Role } from "./types.ts";

export interface User {
  id: string;
  role: Role;
  venueIds: string[];
}

export const isActive = (b: Booking) => b.status === "pending" || b.status === "confirmed";

export const takenSeats = (db: Database, eventId: string) =>
  db.bookings.filter((b) => b.eventId === eventId && isActive(b)).reduce((sum, b) => sum + b.seats, 0);

export const manages = (user: User | null, venueId: string) =>
  user !== null && (user.role === "admin" || (user.role === "coordinator" && user.venueIds.includes(venueId)));

export const canSee = (user: User | null, event: FestEvent) =>
  event.status === "published" || event.status === "completed" || manages(user, event.venueId);

export const publicEvent = (db: Database, event: FestEvent) => ({
  ...event,
  venueName: db.venues.find((v) => v.id === event.venueId)?.name ?? "",
  remaining: event.capacity - takenSeats(db, event.id),
});

export function checkEvent(db: Database, event: FestEvent) {
  if (!db.venues.some((v) => v.id === event.venueId)) throw invalid({ venueId: "Алаң табылмады." });
  if (event.endsAt <= event.startsAt) throw invalid({ endsAt: "Аяқталу уақыты басталудан кейін болуы тиіс." });
  if (event.capacity < takenSeats(db, event.id)) {
    throw conflict("CAPACITY_BELOW_BOOKED", "Сыйымдылық брондалған орындардан аз болмауы тиіс.");
  }
  const occupies = (e: FestEvent) => e.status === "published" || e.status === "completed";
  const overlap = db.events.some(
    (other) =>
      occupies(event) && occupies(other) && other.id !== event.id && other.venueId === event.venueId &&
      event.startsAt < other.endsAt && other.startsAt < event.endsAt,
  );
  if (overlap) throw conflict("TIME_OVERLAP", "Бұл алаңда уақыт аралығы бос емес.");
}

const eventMoves: Record<EventStatus, EventStatus[]> = {
  draft: ["published", "cancelled"],
  published: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export function checkEventMove(from: EventStatus, to: EventStatus) {
  if (from !== to && !eventMoves[from].includes(to)) {
    throw conflict("INVALID_TRANSITION", "Күйді бұлай өзгертуге болмайды.");
  }
}

export function checkBookingMove(user: User, booking: Booking, venueId: string, to: BookingStatus) {
  const manager = manages(user, venueId);
  const owner = booking.userId === user.id;
  if (!manager && !owner) throw notFound();
  if (!manager && to !== "cancelled") throw forbidden();
  const allowed =
    (booking.status === "pending" && (to === "confirmed" || to === "rejected" || to === "cancelled")) ||
    (booking.status === "confirmed" && to === "cancelled");
  if (!allowed) throw conflict("INVALID_TRANSITION", "Күйді бұлай өзгертуге болмайды.");
}

export function addAudit(
  db: Database,
  user: User,
  entry: Pick<AuditEvent, "action" | "entityId" | "venueId" | "ownerId" | "isPublic" | "version">,
) {
  db.audit.push({
    ...entry,
    seq: (db.audit.at(-1)?.seq ?? 0) + 1,
    at: new Date().toISOString(),
    actorId: user.id,
    actorRole: user.role,
  });
}
