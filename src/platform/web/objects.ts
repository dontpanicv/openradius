// Calling the server's Chord objects from React.

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { useCallback, useRef, useState } from "react";

/** What calls a person started take as their context: they run to their end. */
export const context = BACKGROUND_CONTEXT;

/** An action with its state: `run` starts it, one at a time; `failed` once it threw. */
export function useAction<A extends unknown[]>(action: (...args: A) => Promise<unknown>) {
	const [state, setState] = useState<"idle" | "pending" | "failed">("idle");
	const busy = useRef(false);
	const run = useCallback(
		async (...args: A) => {
			if (busy.current) return;
			busy.current = true;
			setState("pending");
			try {
				await action(...args);
				setState("idle");
			} catch (error) {
				console.error(error);
				setState("failed");
			} finally {
				busy.current = false;
			}
		},
		[action],
	);
	return { run, pending: state === "pending", failed: state === "failed" };
}
