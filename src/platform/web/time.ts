const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

const UNITS = [
	["day", 86_400],
	["hour", 3_600],
	["minute", 60],
] as const;

/** `at` as a person says it: "5 minutes ago", "yesterday". */
export function ago(at: number): string {
	const seconds = Math.max(0, (Date.now() - at) / 1000);
	for (const [unit, size] of UNITS) if (seconds >= size) return relative.format(-Math.floor(seconds / size), unit);
	return "just now";
}
