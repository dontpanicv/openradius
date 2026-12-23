// Attempt limits, and small maps of things that expire. Both live in memory and are bounded: a flood evicts the
// oldest entries instead of growing.

/** Values by key, each gone after the map's lifetime. */
export class ExpiringMap<T> {
	readonly #entries = new Map<string, { readonly value: T; readonly until: number }>();
	readonly #lifetimeMs: number;
	readonly #max: number;

	constructor(lifetimeMs: number, max = 10_000) {
		this.#lifetimeMs = lifetimeMs;
		this.#max = max;
	}

	set(key: string, value: T): void {
		this.#entries.delete(key);
		const now = Date.now();
		// Oldest first: every entry lives equally long.
		for (const [old, { until }] of this.#entries) {
			if (until > now && this.#entries.size < this.#max) break;
			this.#entries.delete(old);
		}
		this.#entries.set(key, { value, until: now + this.#lifetimeMs });
	}

	/** Whether one more fits without pushing out a live one. */
	hasRoom(): boolean {
		const now = Date.now();
		for (const [old, { until }] of this.#entries) {
			if (until > now) break;
			this.#entries.delete(old);
		}
		return this.#entries.size < this.#max;
	}

	get(key: string): T | undefined {
		const entry = this.#entries.get(key);
		return entry !== undefined && entry.until > Date.now() ? entry.value : undefined;
	}

	/** Takes the value out: single use. */
	take(key: string): T | undefined {
		const value = this.get(key);
		this.#entries.delete(key);
		return value;
	}

	/** The first live value `matches` accepts. */
	find(matches: (value: T) => boolean): T | undefined {
		const now = Date.now();
		for (const { value, until } of this.#entries.values()) if (until > now && matches(value)) return value;
		return undefined;
	}
}

/** At most `count` attempts per key in `windowMs`. */
export class AttemptLimit {
	readonly #seen: ExpiringMap<{ count: number; readonly since: number }>;
	readonly #count: number;
	readonly #windowMs: number;

	constructor(count: number, windowMs: number) {
		this.#count = count;
		this.#windowMs = windowMs;
		this.#seen = new ExpiringMap(windowMs);
	}

	/** Counts one attempt; how many seconds to wait when there were too many, else 0. */
	take(key: string): number {
		const entry = this.#seen.get(key);
		if (entry === undefined) {
			this.#seen.set(key, { count: 1, since: Date.now() });
			return 0;
		}
		entry.count += 1;
		if (entry.count <= this.#count) return 0;
		return Math.max(1, Math.ceil((entry.since + this.#windowMs - Date.now()) / 1000));
	}
}
