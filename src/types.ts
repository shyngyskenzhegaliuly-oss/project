export type Role = "visitor" | "coordinator" | "admin";
export type EventStatus = "draft" | "published" | "completed" | "cancelled";
export type BookingStatus = "pending" | "confirmed" | "rejected" | "cancelled";

export interface Venue {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
}

export interface FestEvent {
  id: string;
  venueId: string;
  title: string;
  description: string;
  status: EventStatus;
  capacity: number;
  version: number;
  startsAt: string;
  endsAt: string;
}

export interface Booking {
  id: string;
  eventId: string;
  userId: string;
  seats: number;
  status: BookingStatus;
  version: number;
  createdAt: string;
}

export interface RoleAssignment {
  id: string;
  userId: string;
  role: Role;
  venueId: string | null;
}

export interface AuditEvent {
  seq: number;
  at: string;
  actorId: string;
  actorRole: Role;
  action: "event.created" | "event.updated" | "booking.created" | "booking.updated";
  entityId: string;
  venueId: string;
  ownerId: string | null;
  isPublic: boolean;
  version: number;
}

export interface IdempotencyRecord {
  key: string;
  requestHash: string;
  body: unknown;
}

export interface Database {
  venues: Venue[];
  events: FestEvent[];
  bookings: Booking[];
  roles: RoleAssignment[];
  audit: AuditEvent[];
  idempotency: IdempotencyRecord[];
}
