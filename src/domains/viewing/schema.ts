// View cookies: one browser on one tunnel origin.

import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { session, user } from "../accounts/schema.ts";
import { server } from "../directory/schema.ts";
import { grant } from "../tokens/schema.ts";

/** A view ends with the shell session or the grant that opened it. */
export const view = sqliteTable(
	"view",
	{
		hash: text("hash").primaryKey(),
		/** The one host it is for. */
		host: text("host").notNull(),
		serverId: text("server_id")
			.notNull()
			.references(() => server.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		sessionId: text("session_id").references(() => session.id, { onDelete: "cascade" }),
		grantId: text("grant_id").references(() => grant.id, { onDelete: "cascade" }),
		expiresAt: integer("expires_at").notNull(),
	},
	(table) => [
		index("view_serverId_idx").on(table.serverId),
		index("view_userId_idx").on(table.userId),
		index("view_sessionId_idx").on(table.sessionId),
		index("view_grantId_idx").on(table.grantId),
	],
);
