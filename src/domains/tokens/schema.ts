// The tokens of Pis and machines. A grant is one sign-in of one of them; its tokens come and go.

import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "../accounts/schema.ts";
import type { Client } from "./clients.ts";

export const grant = sqliteTable(
	"grant",
	{
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		clientId: text("client_id").$type<Client["id"]>().notNull(),
		scope: text("scope").notNull(),
		/** The one machine it is for (none: a Pi's). */
		serverId: text("server_id"),
		createdAt: integer("created_at").notNull(),
		seenAt: integer("seen_at").notNull(),
	},
	(table) => [index("grant_userId_idx").on(table.userId)],
);

/**
 * `fresh`: given out, not seen in use yet. `used`: its client has it. `spent`: exchanged for a new one. `dropped`: given
 * out, but its client went on with another answer.
 */
export type RefreshState = "fresh" | "used" | "spent" | "dropped";

export const refreshToken = sqliteTable(
	"refresh_token",
	{
		hash: text("hash").primaryKey(),
		grantId: text("grant_id")
			.notNull()
			.references(() => grant.id, { onDelete: "cascade" }),
		/** The token it was given for (none: the grant's first). It may be pruned already. */
		parent: text("parent"),
		state: text("state").$type<RefreshState>().notNull(),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [index("refresh_token_grantId_idx").on(table.grantId), index("refresh_token_parent_idx").on(table.parent)],
);

export const accessToken = sqliteTable(
	"access_token",
	{
		hash: text("hash").primaryKey(),
		refresh: text("refresh")
			.notNull()
			.references(() => refreshToken.hash, { onDelete: "cascade" }),
		expiresAt: integer("expires_at").notNull(),
	},
	(table) => [index("access_token_refresh_idx").on(table.refresh)],
);
