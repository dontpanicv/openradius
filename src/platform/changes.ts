// "Something changed, look again": how a domain tells the rest of the process, and how a Chord object follows it.

import type { Self } from "@earendil-works/chord";
import { Effect } from "effect";

/**
 * Calls each of `listeners` with `values`. One that fails is logged and holds up neither the others nor who tells: what
 * is told may be that someone's access ended, and all of it has to end.
 */
export function tellAll<A extends unknown[]>(listeners: Iterable<(...values: A) => void>, ...values: A): void {
	for (const listener of [...listeners]) {
		try {
			listener(...values);
		} catch (error) {
			Effect.runFork(Effect.logError("A listener failed", error));
		}
	}
}

/** A list of listeners. */
export class Changes {
	readonly #listeners = new Set<() => void>();

	readonly tell = (): void => {
		tellAll(this.#listeners);
	};

	readonly listen = (listener: () => void): (() => void) => {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	};
}

/** What `read` answers, read again at each of `changes`, as a Chord object's state. */
export function followed<T>(self: Pick<Self, "follow">, changes: Changes, read: () => T) {
	return self.follow<T>(async (observer, context) => {
		// Read before it listens: a read that fails leaves nothing behind.
		const first = read();
		const detach = changes.listen(() => {
			const value = read();
			observer.advance({ kind: "value", value, ops: [["r", value as never]], retired: false }, context);
		});
		return { value: first, detach };
	});
}
