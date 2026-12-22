// The tunnel's host names: `<label>` is a server's own page, `fwd--<label>--<forward>` one of its forwards for those
// who may open it, `pub--<label>--<forward>` one for anyone.

import type { Settings } from "../../platform/settings.ts";

export type Tunnel = Pick<Settings["Service"], "tunnel">;

/** What a tunnel host name is for. */
export type TunnelHost =
	| { readonly kind: "page"; readonly label: string }
	| { readonly kind: "forward" | "public"; readonly label: string; readonly forward: string };

const HOST = /^(?:(fwd|pub)--)?([0-9a-f]{32})(?:--([a-z0-9]{1,24}))?$/;

/** What `host` (a request's, with its port) is for, if it is a tunnel host. */
export function tunnelHost({ tunnel }: Tunnel, host: string): TunnelHost | undefined {
	const suffix = `.${tunnel.suffix}`;
	if (!host.endsWith(suffix)) return undefined;
	const [, type, label, forward] = HOST.exec(host.slice(0, -suffix.length)) ?? [];
	if (label === undefined || (type === undefined) !== (forward === undefined)) return undefined;
	if (forward === undefined) return { kind: "page", label };
	return { kind: type === "pub" ? "public" : "forward", label, forward };
}

export function originOf({ tunnel }: Tunnel, name: string): string {
	return `${tunnel.scheme}//${name}.${tunnel.suffix}`;
}

/** The addresses of a server's forwards, `{forward}` standing for a forward's id. */
export function templatesOf(settings: Tunnel, label: string): { readonly owner: string; readonly public: string } {
	return {
		owner: originOf(settings, `fwd--${label}--{forward}`),
		public: originOf(settings, `pub--${label}--{forward}`),
	};
}
