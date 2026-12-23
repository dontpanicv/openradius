// The web app's addresses: the page's URL as React state, and the links that change it without a load.

import { type MouseEvent, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	addEventListener("popstate", listener);
	return () => {
		listeners.delete(listener);
		removeEventListener("popstate", listener);
	};
}

/** The path the page is at. */
export function usePath(): string {
	return useSyncExternalStore(subscribe, () => location.pathname);
}

/** Whether the server has a newer web app than this page. */
let outdated = false;

/**
 * The server has a newer web app: the page is loaded again, since the two may no longer understand each other. A Pi on
 * screen is left alone, so nobody loses what they are writing, and the next step in this app loads it.
 */
export function renew(): void {
	if (!location.pathname.startsWith("/pi/")) return location.reload();
	outdated = true;
}

/** Moves the page to `to`, as a new history entry or in place of this one. */
export function go(to: string, how: "push" | "replace" = "push"): void {
	if (outdated) return how === "push" ? location.assign(to) : location.replace(to);
	if (how === "push") history.pushState(null, "", to);
	else history.replaceState(null, "", to);
	for (const listener of [...listeners]) listener();
}

/** A link's props: a plain click moves the page, any other opens the address as the browser does. */
export function linkTo(to: string) {
	return {
		href: to,
		onClick: (event: MouseEvent) => {
			if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
			event.preventDefault();
			go(to);
		},
	};
}
