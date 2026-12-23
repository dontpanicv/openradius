// A browser's request through a host, and its answer back. Both ways are bounded: the request is read only as fast as
// the host gives credit, and the host gets credit only for what the browser's connection took.

import type { IncomingMessage, ServerResponse } from "node:http";
import type { Channel, Holder, HostLink } from "./host-link.ts";
import { type HeaderPairs, type Opening, WINDOW_BYTES } from "./protocol.ts";

/** Why a request got no answer from its host. */
export type HttpFailure = "busy" | "refused" | "failed" | "timeout";

export type HttpRelay = {
	readonly link: HostLink;
	readonly opening: Opening;
	readonly holder: Holder;
	readonly request: IncomingMessage;
	readonly response: ServerResponse;
	/** The answer's headers as the browser gets them. */
	readonly headers: (headers: HeaderPairs) => HeaderPairs;
	/** Answers in the host's place. */
	readonly fail: (failure: HttpFailure) => void;
};

/** How long a host may think before its answer starts. */
const ANSWER_MS = 5 * 60_000;

/** Credit goes back in parts of this size at least, not for every few bytes. */
const CREDIT_BYTES = WINDOW_BYTES / 4;

export function relayHttp({ link, opening, holder, request, response, headers, fail }: HttpRelay): void {
	let over = false;
	let available = WINDOW_BYTES;
	let pending: Buffer[] = [];
	/** The body: still coming, read to its end, or passed on whole. */
	let body: "coming" | "read" | "sent" = "coming";
	let unwritten = 0;
	let uncredited = 0;
	/** How much of a body whose length the host said is still to come. */
	let owed: number | undefined;

	/** Ends it once; before the answer began, `failure` answers instead, after it the connection is cut. */
	const end = (failure: HttpFailure, quiet?: "quiet") => {
		if (over) return;
		over = true;
		clearTimeout(timer);
		channel?.close(quiet);
		pending = [];
		// The rest of the body is read and dropped, so the answer reaches a browser that is still sending.
		request.resume();
		if (response.headersSent) response.destroy();
		else if (!response.destroyed) fail(failure);
	};
	const flush = () => {
		while (pending.length > 0 && available > 0) {
			const chunk = pending[0]!;
			const part = chunk.subarray(0, available);
			channel?.send(part);
			available -= part.byteLength;
			if (part.byteLength === chunk.byteLength) pending.shift();
			else pending[0] = chunk.subarray(part.byteLength);
		}
		if (pending.length > 0) request.pause();
		else if (body === "coming") request.resume();
		else if (body === "read") {
			body = "sent";
			channel?.send("end");
		}
	};

	const channel: Channel | undefined = link.openHttp(opening, holder, {
		response: (status, given) => {
			if (over || response.headersSent) return;
			clearTimeout(timer);
			// The host's word on where its answer ends must hold: a proxy on the way takes the next answer from there.
			const lengths = new Set(
				given.filter(([name]) => name.toLowerCase() === "content-length").map(([, value]) => value),
			);
			const [length] = lengths;
			if (lengths.size > 1 || (length !== undefined && !/^\d{1,15}$/.test(length))) return end("failed");
			const bodiless = request.method === "HEAD" || status === 204 || status === 304;
			if (length !== undefined && !bodiless) owed = Number(length);
			const once = given.filter(([name]) => name.toLowerCase() !== "content-length");
			if (length !== undefined) once.push(["content-length", length]);
			try {
				response.writeHead(status, headers(once).flat());
				response.flushHeaders();
			} catch {
				// A header Node refuses to write.
				end("failed");
			}
		},
		data: (payload) => {
			if (over) return;
			unwritten += payload.byteLength;
			// Bytes before the head, or more than the window: the host broke the protocol.
			if (!response.headersSent || unwritten > WINDOW_BYTES) return end("failed");
			if (owed !== undefined) {
				owed -= payload.byteLength;
				if (owed < 0) return end("failed");
			}
			response.write(payload, () => {
				unwritten -= payload.byteLength;
				uncredited += payload.byteLength;
				if (over || uncredited < CREDIT_BYTES) return;
				channel?.credit(uncredited);
				uncredited = 0;
			});
		},
		end: () => {
			if (over) return;
			if (!response.headersSent || (owed ?? 0) > 0) return end("failed");
			over = true;
			channel?.close("quiet");
			response.end();
			request.resume();
		},
		credit: (bytes) => {
			if (over) return;
			available = Math.min(available + bytes, WINDOW_BYTES);
			flush();
		},
		closed: (code) => end(code === 1008 ? "refused" : "failed", "quiet"),
	});
	const timer = setTimeout(() => end("timeout"), ANSWER_MS);
	if (channel === undefined) return end("busy");
	request.on("data", (chunk: Buffer) => {
		if (over) return;
		pending.push(chunk);
		flush();
	});
	request.on("end", () => {
		body = "read";
		if (!over) flush();
	});
	request.on("error", () => end("failed"));
	response.on("close", () => end("failed"));
	response.on("error", () => end("failed"));
}
