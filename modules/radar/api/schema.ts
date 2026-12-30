import {
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// Server-only tables (not synced): the feed is computed on the server (PLNRAPP-935).
const ts = () => timestamp({ withTimezone: true, mode: 'string' });

/** Project settings of the radar; no row — the defaults. */
export const radarSettings = pgTable('radar_settings', {
  projectId: uuid().primaryKey(),
  config: jsonb().notNull(),
  updatedBy: uuid().notNull(),
  updatedAt: ts().notNull().defaultNow(),
});

/** «Не важно»: the signal is hidden for the user while its fingerprint is the same. */
export const radarDismissals = pgTable(
  'radar_dismissals',
  {
    userId: uuid().notNull(),
    key: text().notNull(),
    fingerprint: text().notNull(),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

/** A daily digest already sent: scope — 'user:<id>' or 'chat:<projectId>', day — local YYYY-MM-DD. */
export const radarDigests = pgTable(
  'radar_digests',
  {
    scope: text().notNull(),
    day: text().notNull(),
    createdAt: ts().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.scope, t.day] })],
);

/** AI tone of the recent comments of a task (written by the ai module, job ai.radar.tone). */
export const radarTone = pgTable(
  'radar_tone',
  {
    taskId: uuid().primaryKey(),
    projectId: uuid().notNull(),
    score: integer().notNull(),
    reason: text().notNull(),
    commentIds: jsonb().notNull(),
    checkedAt: ts().notNull().defaultNow(),
  },
  (t) => [index('radar_tone_project_id_idx').on(t.projectId)],
);
