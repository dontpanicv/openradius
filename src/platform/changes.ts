// "Something changed, look again": how a domain tells the rest of the process, and how a Chord object follows it.

import type { Self } from "@earendil-works/chord";

/** A list of listeners. */
export class Changes {
	readonly #listeners = new Set<() => void>();

	readonly tell = (): void => {
		for (const listener of [...this.#listeners]) listener();
	};

	readonly listen = (listener: () => void): (() => void) => {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	};
}

/** What `read` answers, read again at each of `changes`, as a Chord object's state. */
export function followed<T>(self: Pick<Self, "follow">, changes: Changes, read: () => T) {
	return self.follow<T>(async (observer, context) => {
		const detach = changes.listen(() => {
			const value = read();
			observer.advance({ kind: "value", value, ops: [["r", value as never]], retired: false }, context);
		});
		return { value: read(), detach };
	});
}
