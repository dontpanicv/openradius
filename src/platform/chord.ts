// The web app's API is Chord objects, as Pi Roam's is: this names its server host and its principals. Contracts import
// it in the browser too, so nothing here is the server's alone.

import { defineFacet as chordFacet, type FacetHost, hostKind } from "@earendil-works/chord";

/** The server: every object of this app lives there. */
export const Server = hostKind("server");

/** Who calls: the server itself, or a signed-in person's browser (its session, so ending that ends its calls). */
export type Caller =
	{ readonly kind: "server" } | { readonly kind: "person"; readonly id: string; readonly session: string };

export function defineFacet(setup: (host: FacetHost<Caller>) => void) {
	return chordFacet<Caller>(setup);
}

/** The person who calls: the server holds no objects for itself. */
export function personOf(caller: Caller): Extract<Caller, { kind: "person" }> {
	if (caller.kind !== "person") throw new Error("not a person's object");
	return caller;
}
