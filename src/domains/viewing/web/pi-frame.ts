// The frame that shows a Pi's page, and the host's side of Pi Roam's host bridge (`plugins/host-bridge/spec/README.md`
// in Pi Roam): the page says when it is on screen, where it is and whether it is signed in; this says where the
// shell's own control lies over it.

import { safeRoute } from "../../../platform/route.ts";
import { CHANNEL, type HostMessage, type PageMessage, type Values, VERSION } from "./bridge.ts";

/** Where Pi Roam signs in whom the relay vouches for. The page posts there and goes on to `#route=`. */
const SIGN_IN_PATH = "/_p4/sign-in/radius/";

export type FrameState =
	/** The page is on its way, or signing in: covered. */
	| "opening"
	| "shown"
	/** This person may not open this Pi. */
	| "refused"
	/** It would not open, however often it was tried. */
	| "failed";

export type FrameParts = {
	/** An address that opens `path` on the Pi, once (`null`: refused). */
	readonly open: (path: string) => Promise<string | null>;
	/** The page went to `path`, titled `title`. */
	readonly moved: (path: string, title: string) => void;
	readonly show: (state: FrameState) => void;
};

/** How often in a minute a page may be opened or signed in again by itself. */
const TRIES_MAX = 4;

/** Half of a view's life: a renewal that fails has hours left to succeed. */
const RENEW_MS = 6 * 60 * 60_000;

export class PiFrame {
	readonly #frame: HTMLIFrameElement;
	readonly #parts: FrameParts;
	readonly #timer: number;
	#values: Values;
	#path: string;
	/** The Pi's origin, once an address named it. */
	#origin: string | undefined;
	#sequence = 0;
	/** The port of the latest `hello`. */
	#port: MessagePort | undefined;
	/** The latest `hello`'s number, until its page leaves. */
	#asked: number | undefined;
	#tries: number[] = [];
	#renewed = Date.now();

	constructor(frame: HTMLIFrameElement, path: string, values: Values, parts: FrameParts) {
		this.#frame = frame;
		this.#path = isRoute(path) ? path : "/";
		this.#values = values;
		this.#parts = parts;
		addEventListener("message", this.#received);
		// On the clock, not a long timer: a laptop that slept renews as it wakes.
		this.#timer = window.setInterval(() => void this.#renew(), 60_000);
	}

	stop(): void {
		removeEventListener("message", this.#received);
		clearInterval(this.#timer);
		this.#port?.close();
	}

	/** Opens the page where it was last. */
	async load(): Promise<void> {
		this.#parts.show("opening");
		this.#asked = undefined;
		try {
			const url = await this.#parts.open(this.#path);
			if (url === null) return this.#parts.show("refused");
			this.#origin = new URL(url).origin;
			this.#renewed = Date.now();
			this.#frame.src = url;
		} catch (error) {
			console.error(error);
			this.#parts.show("failed");
		}
	}

	/** The shell's control moved, or the window changed. */
	place(values: Values): void {
		this.#values = values;
		if (this.#asked !== undefined) {
			this.#send({ kind: "values", version: VERSION, sequence: ++this.#sequence, values });
		}
	}

	/** Whether the page may be opened or signed in once more without a person asking. */
	#mayTry(): boolean {
		const now = Date.now();
		this.#tries = [...this.#tries.filter((at) => at > now - 60_000), now];
		if (this.#tries.length <= TRIES_MAX) return true;
		this.#parts.show("failed");
		return false;
	}

	readonly #received = (event: MessageEvent<unknown>): void => {
		const data = event.data as { channel?: unknown; type?: unknown; message?: unknown } | null;
		if (event.source !== this.#frame.contentWindow || typeof data !== "object" || data === null) return;
		// The gateway's page: the view's cookie is over. It names nothing this acts on, so its origin is no matter.
		if (data.channel === "openradius" && data.type === "view-ended" && this.#mayTry()) void this.load();
		if (data.channel === CHANNEL && event.origin === this.#origin) this.#take(data.message as PageMessage);
	};

	#take(message: PageMessage): void {
		if (message?.version !== VERSION) return;
		switch (message.kind) {
			case "hello":
				return this.#hello();
			case "ready":
				if (this.#answers(message.sequence)) this.#parts.show("shown");
				return;
			case "signedOut":
				if (this.#answers(message.sequence) && this.#mayTry()) {
					this.#parts.show("opening");
					this.#asked = undefined;
					this.#frame.src = `${this.#origin}${SIGN_IN_PATH}#route=${encodeURIComponent(this.#path)}`;
				}
				return;
			case "route":
				if (this.#asked === undefined || !isRoute(message.key)) return;
				this.#path = message.key;
				return this.#parts.moved(message.key, String(message.title).slice(0, 256));
			case "bye":
				this.#asked = undefined;
				return this.#parts.show("opening");
		}
	}

	#answers(sequence: number): boolean {
		return this.#asked !== undefined && sequence >= this.#asked;
	}

	#hello(): void {
		// One port at a time, however often the page asks.
		this.#port?.close();
		this.#parts.show("opening");
		this.#asked = ++this.#sequence;
		const channel = new MessageChannel();
		this.#port = channel.port1;
		// A hidden page's window is gone: its `bye` comes on this port.
		const asked = this.#asked;
		channel.port1.onmessage = ({ data }: MessageEvent<{ message?: PageMessage }>) => {
			if (data?.message?.kind === "bye" && this.#asked === asked) this.#take(data.message);
		};
		const capabilities = ["route", "signIn"];
		this.#send(
			{ kind: "hello", version: VERSION, sequence: this.#asked, values: this.#values, capabilities },
			channel.port2,
		);
	}

	#send(message: HostMessage, ...ports: MessagePort[]): void {
		if (this.#origin === undefined) return;
		this.#frame.contentWindow?.postMessage({ channel: CHANNEL, message }, this.#origin, ports);
	}

	/** A new cookie for the page's origin before its own runs out; the page notices nothing. */
	async #renew(): Promise<void> {
		if (Date.now() - this.#renewed < RENEW_MS || this.#origin === undefined) return;
		try {
			const opened = await this.#parts.open("/");
			if (opened === null) {
				// Asked again when the next one is due: the page itself says when its cookie is over.
				this.#renewed = Date.now();
				return;
			}
			const url = new URL(opened);
			url.searchParams.delete("path");
			await fetch(url, { mode: "no-cors", credentials: "include" });
			this.#renewed = Date.now();
		} catch (error) {
			console.error(error);
		}
	}
}

/**
 * Whether `key` (the page's word) is a path on the Pi, fit to put in this page's address: one with `..` in it would show
 * another page of this app there.
 */
function isRoute(key: unknown): key is string {
	return typeof key === "string" && !/[\\#\s]/.test(key) && safeRoute(key) !== undefined;
}
