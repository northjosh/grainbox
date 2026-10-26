import * as d from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";
import { generateSandboxName } from "../src/utils/generate-name.js";
import { randomUUID } from "node:crypto";
import { DEFAULT_EXPIRY_HOURS, SESSION_TTL_SECONDS } from "../src/constants.js";

export const users = d.sqliteTable(
  "users",
  {
    id: d
      .text()
      .$default(() => randomUUID())
      .primaryKey(),
    name: d.text().notNull(),
    email: d.text().notNull(),
    role: d.text().$type<"guest" | "user" | "admin">().default("user"),
    password: d.text().notNull(),
    salt: d.text().notNull(),
    limit: d.integer(),
    createdAt: d
      .integer({ mode: "timestamp_ms" })
      .$defaultFn(() => new Date(Date.now() + DEFAULT_EXPIRY_HOURS * 60 * 60 * 1000))
      .notNull(),
  },
  (table) => [d.uniqueIndex("email_idx").on(table.email)],
);

export const sessions = d.sqliteTable("sessions", {
  id: d
    .text()
    .$default(() => randomUUID())
    .primaryKey(),
  userId: d
    .text()
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  sessionToken: d.text().notNull().unique(),
  expiresAt: d
    .integer({ mode: "timestamp_ms" })

    .$defaultFn(() => new Date(Date.now() + SESSION_TTL_SECONDS * 1000))
    .notNull(),
  createdAt: d
    .integer({ mode: "timestamp_ms" })
    .$defaultFn(() => new Date())
    .notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, {
    fields: [sessions.userId],
    references: [users.id],
  }),
}));

export const sandboxes = d.sqliteTable(
  "sandboxes",
  {
    id: d
      .text()
      .$default(() => randomUUID())
      .primaryKey(),
    name: d
      .text()
      .$default(() => generateSandboxName())
      .notNull(),
    msbName: d
      .text()
      .unique()
      .$default(() => generateSandboxName())
      .notNull(),
    hostPort: d.int().notNull().unique(),
    guestPort: d.int().notNull(),
    user: d
      .text()
      .references((): d.AnySQLiteColumn => users.id)
      .notNull(),
    memory: d.integer().default(512),
    image: d.text(),
    distro: d.text(),
    status: d.text().$type<"paused" | "running" | "stopped">().default("running"),
    cpu: d.integer().default(1),
    createdAt: d
      .integer({ mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
    expiresAt: d
      .integer({ mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
    emephemeral: d.integer({ mode: "boolean" }).default(true),
  },
  (table) => [d.uniqueIndex("sandbox_name_idx").on(table.name)],
);

export const ports = d.sqliteTable(
  "ports",
  {
    id: d
      .text()
      .$default(() => randomUUID())
      .primaryKey(),
    number: d.text().notNull(),
    url: d.text().unique().notNull(),
    sandbox: d.text().references(() => sandboxes.id),
    createdAt: d
      .integer({ mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [d.uniqueIndex("idx_port_sandbox").on(table.number, table.sandbox)],
);

export const snapshots = d.sqliteTable(
  "snapshots",
  {
    id: d
      .text()
      .$default(() => randomUUID())
      .primaryKey(),
    name: d.text().notNull(),
    msbName: d.text().notNull(),
    sandbox: d.text().notNull(),
    user: d
      .text()
      .references((): d.AnySQLiteColumn => users.id)
      .notNull(),
    createdAt: d
      .integer({ mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [d.uniqueIndex("snapshot_name_idx").on(table.name)],
);

export const sandboxRelations = relations(sandboxes, ({ one, many }) => ({
  user: one(users, {
    fields: [sandboxes.user],
    references: [users.id],
  }),
  ports: many(ports),
}));

export const portRelations = relations(ports, ({ one }) => ({
  user: one(sandboxes, {
    fields: [ports.sandbox],
    references: [sandboxes.id],
  }),
}));

export const snapshotRelations = relations(snapshots, ({ one }) => ({
  user: one(users, {
    fields: [snapshots.user],
    references: [users.id],
  }),
}));

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;
export type SandboxRecord = typeof sandboxes.$inferSelect;
export type NewSandbox = typeof sandboxes.$inferInsert;
export type SnapshotRecord = typeof snapshots.$inferSelect;
export type NewSnaphot = typeof snapshots.$inferInsert;
