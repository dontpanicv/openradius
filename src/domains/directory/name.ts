/** The most characters of a server's name. */
const NAME_MAX = 100;

/** `given` (wire input) as one line of text without control characters; `undefined` when nothing is left. */
export function serverName(given: string): string | undefined {
	const line = given
		.replace(/[\p{Cc}\p{Cf}]/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
	return Array.from(line).slice(0, NAME_MAX).join("").trim() || undefined;
}
