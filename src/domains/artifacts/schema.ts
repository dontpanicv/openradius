// What agents published: an artifact, and the text of each of its versions.

import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "../accounts/schema.ts";

export const VISIBILITIES = ["private", "organization", "public"] as const;

/** Who sees it besides its maker: nobody, everyone with an account here, or anyone with its link. */
export type Visibility = (typeof VISIBILITIES)[number];

export const TYPES = ["text/html", "text/markdown"] as const;

export type ArtifactType = (typeof TYPES)[number];

export const artifact = sqliteTable(
	"artifact",
	{
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		title: text("title").notNull(),
		visibility: text("visibility").$type<Visibility>().notNull(),
		/** The number of its newest version. */
		latest: integer("latest").notNull(),
		/** How long it lives from each publish on. */
		ttlSeconds: integer("ttl_seconds").notNull(),
		createdAt: integer("created_at").notNull(),
		updatedAt: integer("updated_at").notNull(),
		expiresAt: integer("expires_at").notNull(),
	},
	(table) => [index("artifact_userId_idx").on(table.userId), index("artifact_expiresAt_idx").on(table.expiresAt)],
);

export const artifactVersion = sqliteTable(
	"artifact_version",
	{
		artifactId: text("artifact_id")
			.notNull()
			.references(() => artifact.id, { onDelete: "cascade" }),
		version: integer("version").notNull(),
		type: text("type").$type<ArtifactType>().notNull(),
		note: text("note"),
		content: text("content").notNull(),
		bytes: integer("bytes").notNull(),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [primaryKey({ columns: [table.artifactId, table.version] })],
);
