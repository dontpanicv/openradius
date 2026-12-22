// Pis' backups: each person's sessions, as files on this server's disk.
//
// How a session's history grows, and which upload may continue it, is Chord's: `FileSystemSyncRemote`, the store Pi
// Roam's own backups to a folder use. It is a person's, not a Pi's, so a new Pi finds what a lost one left. Here are
// the limits, and whose files they are.

import { mkdirSync } from "node:fs";
import { mkdir, readdir, rm, stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import { FileSystemSyncRemote, type SyncBody } from "@earendil-works/chord/sync";
import { Context, Effect, Layer } from "effect";
import { Changes } from "../../platform/changes.ts";
import { Settings } from "../../platform/settings.ts";
import { Accounts } from "../accounts/index.ts";
import { nodeFiles } from "./files.ts";

/** What stays free on the disk whatever is uploaded: the server itself needs some. */
const FREE_MIN = 2 * 1024 ** 3;

/** An upload that sends nothing for this long is over: others of its session wait for it. */
const IDLE_MS = 60_000;

export type BackupSummary = {
	readonly sessions: number;
	readonly bytes: number;
	/** When a Pi last uploaded something. */
	readonly at: number | undefined;
};

/** An upload that can't go on: there is no room, or nothing comes. */
export class UploadError extends Error {
	readonly reason: "full" | "stalled";

	constructor(reason: "full" | "stalled") {
		super(reason);
		this.reason = reason;
	}
}

type Shelf = {
	readonly remote: FileSystemSyncRemote;
	/** What its files take, as far as counted. */
	bytes: number;
};

type BackupsShape = {
	/** The store of `person`'s sessions. */
	readonly of: (person: string) => Promise<FileSystemSyncRemote>;
	/** `body` as it is stored for `person`: counted, and ended by an `UploadError` where it can't go on. */
	readonly admitted: (person: string, body: SyncBody) => SyncBody;
	/** Deletes session `session` of `person`'s. */
	readonly remove: (person: string, session: string) => Promise<void>;
	readonly removeAll: (person: string) => Promise<void>;
	readonly summary: (person: string) => Promise<BackupSummary>;
	/** Told when something was uploaded or deleted. */
	readonly changes: Changes;
};

export class Backups extends Context.Service<Backups, BackupsShape>()("openradius/backups/Backups") {
	static readonly layer = Layer.effect(
		Backups,
		Effect.gen(function* () {
			const { dataDir, backups: settings } = yield* Settings;
			const accounts = yield* Accounts;
			const changes = new Changes();
			// A folder the owner named is not made: missing, it is a disk that is not connected now.
			const root = settings.folder ?? join(dataDir, "backups");
			if (settings.folder === undefined) mkdirSync(root, { recursive: true, mode: 0o700 });
			const shelves = new Map<string, Promise<Shelf>>();

			const folderOf = (person: string) => {
				// Whatever asks, nothing outside the root is read, written or deleted.
				if (!/^[\w-]+$/.test(person)) throw new Error("not a person's id");
				return join(root, person);
			};
			const shelf = (person: string): Promise<Shelf> => {
				const known = shelves.get(person);
				if (known !== undefined) return known;
				const made = (async () => {
					await mkdir(folderOf(person), { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
						if (error.code !== "EEXIST") throw error;
					});
					return {
						remote: new FileSystemSyncRemote(nodeFiles, folderOf(person)),
						bytes: await sizeOf(folderOf(person)),
					};
				})();
				shelves.set(person, made);
				// Tried again the next time.
				made.catch(() => shelves.delete(person));
				return made;
			};

			const remove = async (person: string, path: string) => {
				await rm(path, { recursive: true, force: true });
				const kept = await shelves.get(person)?.catch(() => undefined);
				if (kept !== undefined) kept.bytes = await sizeOf(folderOf(person));
				changes.tell();
			};

			const run = Effect.runForkWith(yield* Effect.context());
			accounts.onRemove((person) => {
				shelves.delete(person);
				rm(folderOf(person), { recursive: true, force: true }).catch((error: unknown) =>
					run(Effect.logWarning("The backups of a removed person could not be deleted", error)),
				);
			});

			return Backups.of({
				of: async (person) => (await shelf(person)).remote,
				admitted: async function* (person, body) {
					const mine = await shelf(person);
					const { bavail, bsize } = await statfs(root);
					let room = bavail * bsize - FREE_MIN;
					for await (const part of unlessStalled(body)) {
						room -= part.byteLength;
						if (room < 0 || mine.bytes + part.byteLength > settings.maxBytes) throw new UploadError("full");
						// Counted as it comes: uploads at the same time share the room.
						mine.bytes += part.byteLength;
						yield part;
					}
				},
				remove: (person, session) => remove(person, join(folderOf(person), session)),
				removeAll: async (person) => {
					// The folder itself stays: its store expects it.
					for (const session of await namesIn(folderOf(person))) {
						await rm(join(folderOf(person), session), { recursive: true, force: true });
					}
					await remove(person, join(folderOf(person), ".none"));
				},
				summary: async (person) => {
					const folder = folderOf(person);
					const times = await Promise.all(
						(await namesIn(folder)).map((session) =>
							stat(join(folder, session, "head.json")).then(
								({ mtimeMs }) => mtimeMs,
								() => 0,
							),
						),
					);
					const at = Math.max(0, ...times);
					return {
						// A Pi's own data is kept as a session of its own.
						sessions: times.length,
						bytes: times.length === 0 ? 0 : (await shelf(person)).bytes,
						at: at === 0 ? undefined : at,
					};
				},
				changes,
			});
		}),
	);
}

async function namesIn(folder: string): Promise<string[]> {
	try {
		return (await readdir(folder, { withFileTypes: true }))
			.filter((entry) => entry.isDirectory())
			.map(({ name }) => name);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
}

/** What the files in `folder` hold together. */
async function sizeOf(folder: string): Promise<number> {
	let bytes = 0;
	for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile()) continue;
		// One that went meanwhile takes nothing.
		bytes += await stat(join(entry.parentPath, entry.name)).then(
			({ size }) => size,
			() => 0,
		);
	}
	return bytes;
}

async function* unlessStalled(body: SyncBody): SyncBody {
	const parts = body[Symbol.asyncIterator]();
	try {
		for (;;) {
			const next = parts.next();
			let timer: NodeJS.Timeout | undefined;
			const stalled = new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new UploadError("stalled")), IDLE_MS);
			});
			const { done, value } = await Promise.race([next, stalled]).finally(() => clearTimeout(timer));
			if (done) return;
			yield value;
		}
	} finally {
		// Not waited for: one that stalled may never answer.
		void parts.return?.().catch(() => {});
	}
}
