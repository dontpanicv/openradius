// The accounts' tables, as Better Auth and its passkey plugin declare them (made with `npx auth generate`).

import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;

const date = (name: string) => integer(name, { mode: "timestamp_ms" });

export const user = sqliteTable("user", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	email: text("email").notNull().unique(),
	emailVerified: integer("email_verified", { mode: "boolean" }).default(false).notNull(),
	image: text("image"),
	createdAt: date("created_at").default(now).notNull(),
	updatedAt: date("updated_at").default(now).notNull(),
});

export const session = sqliteTable(
	"session",
	{
		id: text("id").primaryKey(),
		expiresAt: date("expires_at").notNull(),
		token: text("token").notNull().unique(),
		createdAt: date("created_at").default(now).notNull(),
		updatedAt: date("updated_at").notNull(),
		ipAddress: text("ip_address"),
		userAgent: text("user_agent"),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
	},
	(table) => [index("session_userId_idx").on(table.userId)],
);

export const account = sqliteTable(
	"account",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id").notNull(),
		providerId: text("provider_id").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		accessToken: text("access_token"),
		refreshToken: text("refresh_token"),
		idToken: text("id_token"),
		accessTokenExpiresAt: date("access_token_expires_at"),
		refreshTokenExpiresAt: date("refresh_token_expires_at"),
		scope: text("scope"),
		password: text("password"),
		createdAt: date("created_at").default(now).notNull(),
		updatedAt: date("updated_at").notNull(),
	},
	(table) => [index("account_userId_idx").on(table.userId)],
);

export const verification = sqliteTable(
	"verification",
	{
		id: text("id").primaryKey(),
		identifier: text("identifier").notNull(),
		value: text("value").notNull(),
		expiresAt: date("expires_at").notNull(),
		createdAt: date("created_at").default(now).notNull(),
		updatedAt: date("updated_at").default(now).notNull(),
	},
	(table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const passkey = sqliteTable(
	"passkey",
	{
		id: text("id").primaryKey(),
		name: text("name"),
		publicKey: text("public_key").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		credentialID: text("credential_id").notNull(),
		counter: integer("counter").notNull(),
		deviceType: text("device_type").notNull(),
		backedUp: integer("backed_up", { mode: "boolean" }).notNull(),
		transports: text("transports"),
		createdAt: date("created_at"),
		aaguid: text("aaguid"),
	},
	(table) => [index("passkey_userId_idx").on(table.userId), index("passkey_credentialID_idx").on(table.credentialID)],
);

/** This server's one organization and its secret: a single row. */
export const installation = sqliteTable("installation", {
	id: integer("id").primaryKey(),
	organization: text("organization").notNull(),
	organizationName: text("organization_name").notNull(),
	/** What Better Auth signs its cookies with. */
	secret: text("secret").notNull(),
	/** The first account: it owns the server. */
	owner: text("owner").references(() => user.id),
});
