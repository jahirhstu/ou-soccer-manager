import { z } from "zod";

const optionalNumber = z.preprocess(
  (value) => (value === "" || value == null ? undefined : value),
  z.coerce.number().nonnegative().optional()
);

export const programSchema = z.object({
  program_template_id: z.string().uuid(),
  name: z.string().min(2),
  status: z.enum(["active", "archived"]).default("active"),
  notes: z.string().optional().nullable()
});

export const seasonSchema = z.object({
  program_id: z.preprocess((value) => (value === "" || value == null ? undefined : value), z.string().uuid().optional()),
  name: z.string().min(2),
  start_date: z.string().optional().nullable(),
  end_date: z.string().optional().nullable(),
  total_planned_sessions: z.preprocess(
    (value) => (value === "" || value == null ? undefined : value),
    z.coerce.number().int().nonnegative().optional()
  ),
  price_per_session: z.coerce.number().nonnegative(),
  status: z.enum(["draft", "active", "archived"]).default("draft"),
  notes: z.string().optional().nullable()
});

export const sessionRateOverrideSchema = z.preprocess(
  value => value == null || (typeof value === "string" && value.trim() === "") ? null : value,
  z.coerce.number().finite().min(0).max(99999999.99).multipleOf(0.01).nullable()
);

export const sessionSchema = z.object({
  season_id: z.string().uuid(),
  program_id: z.preprocess((value) => (value === "" || value == null ? undefined : value), z.string().uuid().optional()),
  package_session_number: z.preprocess((value) => value === "" || value == null ? undefined : value, z.coerce.number().int().positive().optional()),
  playground_id: z.preprocess((value) => (value === "" || value == null ? undefined : value), z.string().uuid().optional()),
  name: z.string().optional().nullable(),
  session_date: z.string().min(8),
  location: z.string().optional().nullable(),
  start_time: z.string().optional().nullable(),
  end_time: z.string().optional().nullable(),
  price_per_session: optionalNumber,
  member_rate_override: sessionRateOverrideSchema,
  drop_in_rate_override: sessionRateOverrideSchema,
  status: z.enum(["scheduled", "completed", "cancelled"]).default("scheduled"),
  notes: z.string().optional().nullable()
});

export const playerSchema = z.object({
  display_name: z.string().min(2),
  phone: z.string().optional().nullable(),
  email: z.string().email().optional().or(z.literal("")).nullable(),
  status: z.enum(["active", "inactive"]).default("active"),
  preferred_position: z.string().optional().nullable(),
  notes: z.string().optional().nullable()
});

export const paymentSchema = z.object({
  program_id: z.preprocess((value) => (value === "" || value == null ? undefined : value), z.string().uuid().optional()),
  season_id: z.string().uuid(),
  session_id: z.preprocess((value) => (value === "" || value == null ? undefined : value), z.string().uuid().optional()),
  player_id: z.string().uuid(),
  payment_date: z.string().min(8),
  amount: z.coerce.number().positive(),
  sessions_covered: optionalNumber,
  payment_method: z.preprocess(
    (value) => (value === "" || value == null ? "e-transfer" : value),
    z.string()
  ),
  reference_note: z.string().optional().nullable()
});

export const expenseSchema = z.object({
  program_id: z.preprocess((value) => (value === "" || value == null ? undefined : value), z.string().uuid().optional()),
  season_id: z.string().uuid(),
  session_id: z.preprocess((value) => (value === "" || value == null ? undefined : value), z.string().uuid().optional()),
  expense_date: z.string().min(8),
  category: z.enum(["dome_rent", "food", "jersey", "equipment", "other"]),
  amount: z.coerce.number().positive(),
  vendor: z.string().optional().nullable(),
  notes: z.string().optional().nullable()
});

export const attendanceSchema = z.object({
  session_id: z.string().uuid(),
  program_id: z.preprocess((value) => (value === "" || value == null ? undefined : value), z.string().uuid().optional()),
  player_id: z.string().uuid(),
  status: z.enum(["confirmed", "played", "absent", "dropped", "replacement", "waitlisted"]),
  notes: z.string().optional().nullable()
});

export const leagueSchema = z.object({
  program_id: z.string().uuid(),
  season_id: z.preprocess((value) => (value === "" || value == null ? undefined : value), z.string().uuid().optional()),
  name: z.string().min(2),
  status: z.enum(["draft", "active", "completed", "archived"]).default("draft"),
  points_for_win: z.coerce.number().int().nonnegative().default(3),
  points_for_draw: z.coerce.number().int().nonnegative().default(1),
  points_for_loss: z.coerce.number().int().nonnegative().default(0),
  start_date: z.string().optional().nullable(),
  end_date: z.string().optional().nullable(),
  notes: z.string().optional().nullable()
});

export const leagueTeamSchema = z.object({
  league_id: z.string().uuid(),
  name: z.string().min(1),
  captain_player_id: z.preprocess((value) => (value === "" || value == null ? undefined : value), z.string().uuid().optional()),
  seed_order: z.preprocess((value) => (value === "" || value == null ? undefined : value), z.coerce.number().int().nonnegative().optional()),
  player_ids: z.array(z.string().uuid()).default([])
});

export const whatsappInputSchema = z.object({
  rawText: z.string().min(2),
  seasonId: z.union([z.string().uuid(), z.literal("__create__")]).optional(),
  sessionId: z.union([z.string().uuid(), z.literal("__create__")]).optional()
});
