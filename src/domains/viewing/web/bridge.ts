// The messages of Pi Roam's host bridge this app uses, version 1 (`plugins/host-bridge/spec/schemas.ts` in Pi Roam).

export const VERSION = 1;

/** The envelope's channel on `postMessage`. */
export const CHANNEL = "pi-host";

type Rect = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** What the shell covers of the page, in CSS pixels of its window. */
export type Values = {
	/** How far from each edge full-width content keeps. */
	readonly insets: { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number };
	/** What is left of the top bar beside the shell's control. */
	readonly titlebarArea: Rect;
	readonly titlebarAreaInsetRight: number;
	/** The shell's controls. */
	readonly regions: readonly ({ readonly id: string } & Rect)[];
	/** Where links to the page's own addresses lead outside it. */
	readonly linkBase: string;
};

export type HostMessage = { readonly version: 1; readonly sequence: number; readonly values: Values } & (
	| { readonly kind: "hello"; readonly capabilities: readonly string[] }
	| { readonly kind: "values" }
);

/** A page's message, as far as it is read here. A page may be another person's: every field is checked at its use. */
export type PageMessage = { readonly version: 1 } & (
	| { readonly kind: "hello" | "bye" }
	| { readonly kind: "ready" | "signedOut"; readonly sequence: number }
	| { readonly kind: "route"; readonly key: unknown; readonly title: unknown }
);
