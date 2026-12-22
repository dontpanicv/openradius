// The Pis and machines this server knows, and whom each lets in.

import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "../accounts/schema.ts";

/** A Pi (`pi`) or a machine (`env`), under the id it made itself. */
export const server = sqliteTable(
	"server",
	{
		id: text("id").primaryKey(),
		kind: text("kind").$type<"pi" | "env">().notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		/** What its tunnel origins are made with: random, so an address tells nothing and can't be guessed. */
		label: text("label").notNull().unique(),
		/** What its join links start with. */
		handle: text("handle").notNull().unique(),
		name: text("name").notNull(),
		/** The sign-in it last connected with. */
		grantId: text("grant_id").notNull(),
		createdAt: integer("created_at").notNull(),
		seenAt: integer("seen_at").notNull(),
	},
	(table) => [index("server_userId_idx").on(table.userId)],
);

/** Whom a server's last access report lets in besides its owner. Ids unknown here are kept as reported. */
export const serverUser = sqliteTable(
	"server_user",
	{
		serverId: text("server_id")
			.notNull()
			.references(() => server.id, { onDelete: "cascade" }),
		userId: text("user_id").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.serverId, table.userId] }),
		index("server_user_userId_idx").on(table.userId),
	],
);

/** The guests a server's last access report lets in. Ids no guest here has are kept: a report may come first. */
export const serverAdmission = sqliteTable(
	"server_admission",
	{
		serverId: text("server_id")
			.notNull()
			.references(() => server.id, { onDelete: "cascade" }),
		admission: text("admission").notNull(),
	},
	(table) => [primaryKey({ columns: [table.serverId, table.admission] })],
);
