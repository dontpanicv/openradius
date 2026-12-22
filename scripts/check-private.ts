// This repository is public: fails when a file git would commit names a private address, someone's home folder or
// computer, or a word of `.private-words.local` (one per line, ignored by git: real domains, host names, names).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const PATTERNS: readonly (readonly [string, RegExp])[] = [
	[
		"a private IP address",
		/\b(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+)\b/,
	],
	["a home folder", /(\/Users\/|\/home\/|C:\\Users\\)(?!<)[\w.-]+/],
	["a computer's name", /\b[\w-]+\.(local|lan|home\.arpa)\b(?!\.)/],
];

/** Files whose own names look like a computer's (`*.local.*` is what git ignores). */
const ALLOWED = /\.private-words\.local/g;

const LOCAL = ".private-words.local";
const words = existsSync(LOCAL)
	? readFileSync(LOCAL, "utf8")
			.split("\n")
			.map((line) => line.trim().toLowerCase())
			.filter((line) => line !== "")
	: [];

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
	.split("\n")
	.filter((file) => file !== "" && file !== "package-lock.json" && existsSync(file));

const found: string[] = [];
for (const file of files) {
	const lines = readFileSync(file, "utf8").replace(ALLOWED, "").split("\n");
	for (const [at, line] of lines.entries()) {
		const where = `${file}:${at + 1}`;
		for (const [what, pattern] of PATTERNS) if (pattern.test(line)) found.push(`${where}: ${what}`);
		if (words.some((word) => line.toLowerCase().includes(word))) found.push(`${where}: a word of ${LOCAL}`);
	}
}

if (found.length > 0) {
	console.error(found.join("\n"));
	process.exit(1);
}
