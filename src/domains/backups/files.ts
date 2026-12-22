// The file operations Chord's backup store works with, on this computer's disk.

import { appendFile, mkdir, open, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FileResult, SyncFileSystem } from "@earendil-works/chord/sync";

/** `run`'s outcome as the store reads it: a missing file is `not_found`. */
async function outcome<T>(run: () => Promise<T>): Promise<FileResult<T>> {
	try {
		return { ok: true, value: await run() };
	} catch (error) {
		const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
		// Without the path: it is this computer's.
		return {
			ok: false,
			error: missing ? Object.assign(new Error("not found"), { code: "not_found" }) : (error as Error),
		};
	}
}

/** Waits until what `path` holds is on the disk. */
async function flush(path: string): Promise<void> {
	const file = await open(path, "r");
	try {
		await file.sync();
	} finally {
		await file.close();
	}
}

const kindOf = (entry: { isDirectory(): boolean; isSymbolicLink(): boolean }) =>
	entry.isDirectory() ? "directory" : entry.isSymbolicLink() ? "symlink" : "file";

export const nodeFiles: SyncFileSystem = {
	joinPath: (parts) => outcome(async () => join(...parts)),
	readTextFile: (path) => outcome(() => readFile(path, "utf8")),
	readBinaryFile: (path) => outcome(() => readFile(path)),
	openBinaryReader: (path) =>
		outcome(async () => {
			const file = await open(path, "r");
			return {
				read: (offset, length) =>
					outcome(async () => {
						const { buffer, bytesRead } = await file.read(Buffer.allocUnsafe(length), 0, length, offset);
						return buffer.subarray(0, bytesRead);
					}),
				close: () => file.close(),
			};
		}),
	writeFile: (path, content) => outcome(() => writeFile(path, content, { mode: 0o600 })),
	appendFile: (path, content) => outcome(() => appendFile(path, content, { mode: 0o600 })),
	flushFile: (path) => outcome(() => flush(path)),
	flushDir: (path) => outcome(() => flush(path)),
	renameFile: (from, to) => outcome(() => rename(from, to)),
	listDir: (path) =>
		outcome(async () =>
			(await readdir(path, { withFileTypes: true })).map((entry) => ({ name: entry.name, kind: kindOf(entry) })),
		),
	createDir: (path, options) =>
		outcome(async () => void (await mkdir(path, { recursive: options?.recursive ?? false, mode: 0o700 }))),
	remove: (path, options) =>
		outcome(() => rm(path, { recursive: options?.recursive ?? false, force: options?.force ?? false })),
};
