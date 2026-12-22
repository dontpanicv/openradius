// Requests with every header as the test gives it: `fetch` sets some itself, and knows no host name of a test's.

import { request as httpRequest, type IncomingMessage } from "node:http";

export type RawRequest = {
	readonly method?: string;
	readonly path?: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly body?: Buffer;
};

/** A request to `origin`, every header as given; its response with the body still unread. */
export function send(to: { readonly port: number }, origin: string, raw: RawRequest = {}): Promise<IncomingMessage> {
	return new Promise((resolve, reject) => {
		const { method = "GET", path = "/", headers = {}, body } = raw;
		const options = {
			host: "127.0.0.1",
			port: to.port,
			method,
			path,
			headers: { ...headers, host: new URL(origin).host },
		};
		const request = httpRequest({ ...options, agent: false }, resolve);
		request.on("error", reject);
		request.end(body);
	});
}

export async function bodyOf(response: IncomingMessage): Promise<Buffer> {
	const parts: Buffer[] = [];
	for await (const part of response) parts.push(part as Buffer);
	return Buffer.concat(parts);
}
