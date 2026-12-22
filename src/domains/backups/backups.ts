// Pis' backups: each person's sessions, as files on this server's disk.
//
// How a session's history grows, and which upload may continue it, is Chord's: `FileSystemSyncRemote`, the store Pi
// Roam's own backups to a folder use. It is a person's, not a Pi's, so a new Pi finds what a lost one left. Here are
// the limits, and whose files they are.

import { mkdirSync } from "node:fs";
import { mkdir, readdir, rm, stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
	FileSystemSyncRemote,
	type JsonObject,
	type PutBatchResult,
	type SessionSummary,
	type SyncBody,
} from "@earendil-works/chord/sync";
import { Context, Effect, Layer } from "effect";
import { Changes } from "../../platform/changes.ts";
import { Settings } from "../../platform/settings.ts";
import { Accounts } from "../accounts/index.ts";
import { nodeFiles } from "./files.ts";

/** What stays free on the disk whatever is uploaded: the server itself needs some. */
const FREE_MIN = 2 * 1024 ** 3;

/** How much of an upload goes by before the disk is asked again. */
const CHECK_EVERY = 8 * 1024 * 1024;

/** What a disk gives out at a time. */
const BLOCK = 4096;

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

/** The most sessions one person's store has. */
const SESSIONS_MAX = 10_000;

/** What one person's store has, kept up as it changes. */
type Shelf = {
	readonly remote: FileSystemSyncRemote;
	readonly sessions: Set<string>;
	/** What its files take on the disk. */
	bytes: number;
	/** What uploads under way brought so far: theirs once stored, nobody's when they fail. */
	coming: number;
	at: number | undefined;
	/** Uploads under way. */
	readonly writing: Set<Promise<unknown>>;
};

export type Page = {
	readonly sessions: readonly SessionSummary[];
	/** Where the next page starts (`undefined`: this is the last). */
	readonly next: number | undefined;
};

type BackupsShape = {
	/** The store of `person`'s sessions, to read from. */
	readonly of: (person: string) => Promise<Pick<FileSystemSyncRemote, "getBatch" | "getSnapshot" | "getMeta" | "list">>;
	/** `count` sessions of `person`'s from the `from`th on. */
	readonly page: (person: string, from: number, count: number) => Promise<Page>;
	/** Stores the batch of `session` from `after` to `to`, which `device` uploads as `body`. */
	readonly put: (
		person: string,
		batch: {
			readonly session: string;
			readonly after: number;
			readonly to: number;
			readonly device: string;
			readonly archive: boolean;
		},
		body: SyncBody,
	) => Promise<PutBatchResult>;
	readonly describe: (person: string, session: string, meta: JsonObject) => Promise<void>;
	/** Deletes session `session` of `person`'s. */
	readonly remove: (person: string, session: string) => Promise<void>;
	readonly removeAll: (person: string) => Promise<void>;
	readonly summary: (person: string) => Promise<BackupSummary>;
	/** Told when something was uploaded or deleted. */
	readonly changes: Changes;
};

const context = BACKGROUND_CONTEXT;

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
			/** People whose accounts were removed: what of theirs is still under way stores nothing. */
			const gone = new Set<string>();

			/** The folder named `name` in `folder`, and never another: people's and sessions' ids name folders. */
			const inside = (folder: string, name: string) => {
				if (!/^[\w-][\w.-]*$/.test(name)) throw new Error("not a name of a folder");
				return join(folder, name);
			};
			const folderOf = (person: string) => inside(root, person);

			const open = async (person: string): Promise<Shelf> => {
				const folder = folderOf(person);
				await mkdir(folder, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
					if (error.code !== "EEXIST") throw error;
				});
				const sessions = new Set(await namesIn(folder));
				const remote = new FileSystemSyncRemote(nodeFiles, folder);
				const counted = { bytes: await sizeOf(folder), at: await lastUpload(folder, sessions) };
				return { remote, sessions, coming: 0, writing: new Set(), ...counted };
			};
			const shelf = (person: string): Promise<Shelf> => {
				if (gone.has(person)) return Promise.reject(new Error("the account was removed"));
				const known = shelves.get(person);
				if (known !== undefined) return known;
				const made = open(person);
				shelves.set(person, made);
				// Tried again the next time.
				made.catch(() => shelves.delete(person));
				return made;
			};

			/**
			 * Runs `write`, which stores `bodies` it is given through `admit` in `session`. They are counted as they come, so
			 * that uploads at the same time share the room, and stay counted only when `write` says they were stored.
			 */
			const storing = async <T>(
				person: string,
				session: string,
				write: (shelf: Shelf, admit: (body: SyncBody) => SyncBody, taken: () => number) => Promise<T>,
			): Promise<T> => {
				const mine = await shelf(person);
				if (!mine.sessions.has(session) && mine.sessions.size >= SESSIONS_MAX) throw new UploadError("full");
				let taken = 0;
				const admit = async function* (body: SyncBody): SyncBody {
					let unchecked = Number.POSITIVE_INFINITY;
					for await (const part of unlessStalled(body)) {
						unchecked += part.byteLength;
						if (unchecked > CHECK_EVERY) {
							// Asked of the disk again and again: others write to it, too.
							const { bavail, bsize } = await statfs(root);
							if (bavail * bsize < FREE_MIN) throw new UploadError("full");
							unchecked = 0;
						}
						taken += part.byteLength;
						mine.coming += part.byteLength;
						if (gone.has(person)) throw new Error("the account was removed");
						if (mine.bytes + mine.coming > settings.maxBytes) throw new UploadError("full");
						yield part;
					}
				};
				const written = write(mine, admit, () => taken).finally(() => {
					mine.coming -= taken;
				});
				mine.writing.add(written);
				try {
					return await written;
				} finally {
					mine.writing.delete(written);
				}
			};

			/** Counts `person`'s again, after something was deleted. */
			const recount = async (person: string) => {
				const mine = await shelf(person);
				const folder = folderOf(person);
				const names = await namesIn(folder);
				mine.sessions.clear();
				for (const name of names) mine.sessions.add(name);
				mine.bytes = await sizeOf(folder);
				mine.at = await lastUpload(folder, names);
				changes.tell();
			};

			const run = Effect.runForkWith(yield* Effect.context());
			accounts.onRemove((person) => {
				const folder = folderOf(person);
				const known = shelves.get(person);
				gone.add(person);
				shelves.delete(person);
				(async () => {
					// What is under way ends first: it would make the folder again.
					await Promise.allSettled((await known?.catch(() => undefined))?.writing ?? []);
					await rm(folder, { recursive: true, force: true });
				})().catch((error: unknown) =>
					run(Effect.logWarning("The backups of a removed person could not be deleted", error)),
				);
			});

			return Backups.of({
				of: async (person) => (await shelf(person)).remote,
				page: async (person, from, count) => {
					const names = [...(await shelf(person)).sessions].sort();
					const page = names.slice(from, from + count);
					const folder = folderOf(person);
					// The store lists all there is in its folder: this one is shown the page alone.
					const listDir: typeof nodeFiles.listDir = async (path, ctx) =>
						path === folder
							? { ok: true, value: page.map((name) => ({ name, kind: "directory" })) }
							: nodeFiles.listDir(path, ctx);
					const { sessions } = await new FileSystemSyncRemote({ ...nodeFiles, listDir }, folder).sessions(
						undefined,
						context,
					);
					return { sessions, next: from + count < names.length ? from + count : undefined };
				},
				put: (person, { session, after, to, device, archive }, body) =>
					storing(person, session, async (mine, admit, taken) => {
						const result = await mine.remote.putBatch(session, after, to, device, admit(body), context, { archive });
						if (result.type === "created") {
							mine.sessions.add(session);
							// The batch, and the file that says where it is.
							mine.bytes += onDisk(taken()) + onDisk(1);
							mine.at = Date.now();
							changes.tell();
						}
						return result;
					}),
				describe: (person, session, meta) =>
					storing(person, session, async (mine, admit) => {
						const before = await mine.remote.getMeta(session, context);
						const size = (of: JsonObject) => Buffer.byteLength(JSON.stringify(of));
						for await (const _ of admit(once(JSON.stringify(meta))));
						await mine.remote.putMeta(session, meta, context);
						mine.sessions.add(session);
						mine.bytes += onDisk(size(meta)) - (before === undefined ? 0 : onDisk(size(before)));
					}),
				remove: async (person, session) => {
					await rm(inside(folderOf(person), session), { recursive: true, force: true });
					await recount(person);
				},
				removeAll: async (person) => {
					// The folder itself stays: its store expects it.
					for (const session of await namesIn(folderOf(person))) {
						await rm(inside(folderOf(person), session), { recursive: true, force: true });
					}
					await recount(person);
				},
				summary: async (person) => {
					const { sessions, bytes, at } = await shelf(person);
					return { sessions: sessions.size, bytes, at };
				},
				changes,
			});
		}),
	);
}

async function* once(text: string): SyncBody {
	yield Buffer.from(text);
}

/** What a file of `size` bytes takes on a disk: whole blocks, however little is in it. */
function onDisk(size: number): number {
	return Math.ceil(size / BLOCK) * BLOCK;
}

/** When something was last uploaded to one of `sessions` in `folder`. */
async function lastUpload(folder: string, sessions: Iterable<string>): Promise<number | undefined> {
	let last = 0;
	for (const session of sessions) {
		const at = await stat(join(folder, session, "head.json")).then(
			({ mtimeMs }) => mtimeMs,
			() => 0,
		);
		last = Math.max(last, at);
	}
	return last === 0 ? undefined : last;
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
			({ size }) => onDisk(size),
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
