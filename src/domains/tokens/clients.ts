// The two programs that sign in here, by the client ids they were built with. Both are public clients: they have no
// secret, so what protects a sign-in is PKCE, the code's short life and the person's approval.

export type Client = {
	readonly id: "pi-gateway" | "pi-env";
	/** What the approval page calls it. */
	readonly kind: "pi" | "machine";
	readonly scopes: ReadonlySet<string>;
	/** The one without which it can do nothing here: a sign-in has to name it. */
	readonly scope: string;
};

const CLIENTS: readonly Client[] = [
	{ id: "pi-gateway", kind: "pi", scope: "gateway", scopes: new Set(["gateway", "offline_access"]) },
	{ id: "pi-env", kind: "machine", scope: "host", scopes: new Set(["host", "offline_access"]) },
];

export function clientOf(id: string): Client | undefined {
	return CLIENTS.find((client) => client.id === id);
}

/** `asked` when `client` may have all of it, and it has what the client is for: a grant is all or nothing here. */
export function scopeFor(client: Client, asked: string): string | undefined {
	const scopes = asked.split(" ").filter((scope) => scope !== "");
	const fits = scopes.includes(client.scope) && scopes.every((scope) => client.scopes.has(scope));
	return fits ? scopes.join(" ") : undefined;
}

/**
 * Whether a sign-in may send its code to `uri`: a program on the computer the browser runs on, at any port and path (a
 * Pi's own page or pi-ai's listener).
 */
export function isLoopbackRedirect(uri: string): boolean {
	if (!URL.canParse(uri)) return false;
	const { protocol, hostname, port, username, password, hash } = new URL(uri);
	const local = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";
	return protocol === "http:" && local && port !== "" && username === "" && password === "" && hash === "";
}
