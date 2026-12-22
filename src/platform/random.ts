// Random ids and secrets. A secret is stored only as its hash; ids are public.

import { createHash, randomBytes, randomInt } from "node:crypto";

/** A secret of 256 bits: a token, a cookie, a grant, a ticket. */
export function newSecret(): string {
	return randomBytes(32).toString("base64url");
}

/** How a secret is stored and looked up: with 256 random bits behind it, a plain hash is enough. */
export function hashOf(secret: string): string {
	return createHash("sha256").update(secret).digest("base64url");
}

/** A public id such as `org_…`. */
export function newId(prefix: string): string {
	return `${prefix}_${randomHex(12)}`;
}

/** `bytes` random bytes as hex digits: letters and digits a host name can have. */
export function randomHex(bytes: number): string {
	return randomBytes(bytes).toString("hex");
}

/** Letters without vowels or look-alikes: easy to type, spelling no words. */
const CODE_LETTERS = "BCDFGHJKLMNPQRSTVWXZ";

/** A code a person types, as `BCDF-GHJK`. */
export function newUserCode(): string {
	const letters = Array.from({ length: 8 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");
	return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

const TYPED_CODE = new RegExp(`^[${CODE_LETTERS}]{8}$`);

/** What a person typed as a code, in the form `newUserCode` makes; `undefined` when it can be none. */
export function normalUserCode(typed: string): string | undefined {
	const letters = typed.toUpperCase().replace(/[^A-Z]/g, "");
	return TYPED_CODE.test(letters) ? `${letters.slice(0, 4)}-${letters.slice(4)}` : undefined;
}
