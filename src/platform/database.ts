// The database: one SQLite file through Node's own driver and Drizzle. Each domain declares its tables in its
// `schema.ts`; `npm run db:generate` turns a change of them into a migration, which the next start applies.
//
// The driver is synchronous, so a query is a plain call and a transaction is never interleaved with other work.

import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { drizzle, type NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { migrate } from "drizzle-orm/node-sqlite/migrator";
import { Context, Effect, Layer } from "effect";
import { Settings } from "./settings.ts";

export class Database extends Context.Service<Database, NodeSQLiteDatabase & { readonly $client: DatabaseSync }>()(
	"openradius/platform/Database",
) {
	static readonly layer = Layer.effect(
		Database,
		Effect.gen(function* () {
			const { dataDir } = yield* Settings;
			const client = yield* Effect.acquireRelease(
				Effect.sync(() => openFile(dataDir)),
				(open) => Effect.sync(() => open.close()),
			);
			const db = drizzle({ client });
			migrate(db, { migrationsFolder: MIGRATIONS });
			return db;
		}),
	);
}

const MIGRATIONS = fileURLToPath(new URL("../../drizzle", import.meta.url));

/** The database file in `dataDir`, both readable by this user only. */
function openFile(dataDir: string): DatabaseSync {
	mkdirSync(dataDir, { recursive: true, mode: 0o700 });
	const file = join(dataDir, "openradius.sqlite");
	const client = new DatabaseSync(file);
	chmodSync(file, 0o600);
	client.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
	return client;
}
