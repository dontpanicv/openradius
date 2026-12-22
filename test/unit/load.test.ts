// Many at once: what a household's browsers never come to, so a real evening stays far below what was tried.

import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { afterAll, beforeAll, expect, it } from "vitest";
import { Directory } from "../../src/domains/directory/index.ts";
import { Tokens } from "../../src/domains/tokens/index.ts";
import { Views } from "../../src/domains/viewing/index.ts";
import { type App, connected, startApp } from "../support/app.ts";
import { send } from "../support/http.ts";
import { eventually } from "../support/processes.ts";

const WINDOW = 256 * 1024;
const MB = 1024 * 1024;

let app: App;

beforeAll(async () => {
	app = await startApp();
});

afterAll(() => app.stop());

/** A Pi that answers every request with `size` bytes as its credit allows, and a view of it. */
async function busyPi(size: number) {
	const person = app.person(`p${randomBytes(4).toString("hex")}`);
	const server = randomUUID();
	const { access } = app.tokens(person);
	const host = await connected(app, access, { server });
	const means = { grant: app.get(Tokens).bearer(access)!.grant };
	const url = new URL(app.get(Views).open({ person, means }, app.get(Directory).byId(server)!, "/")!);
	const taken = await send(app, url.origin, { path: url.pathname + url.search });
	const cookie = String(taken.headers["set-cookie"]).split(";")[0]!;
	const sent = new Map<string, { bytes: number; credit: number }>();
	const chunk = randomBytes(64 * 1024);
	const pump = (id: string) => {
		const state = sent.get(id);
		if (state === undefined) return;
		while (state.bytes < size && state.credit >= chunk.byteLength) {
			host.send(id, chunk);
			state.bytes += chunk.byteLength;
			state.credit -= chunk.byteLength;
		}
		if (state.bytes >= size && sent.delete(id)) host.send(id, "end");
	};
	let read = 0;
	const timer = setInterval(() => {
		for (const message of host.messages.slice(read)) {
			const id = message.connection_id;
			if (message.type === "connection_open") {
				host.say({ type: "response", connection_id: id, status: 200, headers: [] });
				sent.set(id, { bytes: 0, credit: WINDOW });
			} else if (message.type === "credit") {
				// Also for one that was sent whole by now.
				const state = sent.get(id);
				if (state !== undefined) state.credit += Number(message.bytes);
			} else continue;
			pump(id);
		}
		read = host.messages.length;
	}, 1);
	return {
		ask: () => send(app, url.origin, { headers: { cookie } }),
		stop: () => {
			clearInterval(timer);
			host.close();
		},
	};
}

/** `count` of `ask`, all open together, begun 50 at a time: a Mac refuses more than 128 connections in one instant. */
async function together(count: number, ask: () => Promise<IncomingMessage>): Promise<IncomingMessage[]> {
	const responses: IncomingMessage[] = [];
	while (responses.length < count) {
		const some = Math.min(50, count - responses.length);
		responses.push(...(await Promise.all(Array.from({ length: some }, ask))));
	}
	return responses;
}

async function sizeOf(response: IncomingMessage): Promise<number> {
	let size = 0;
	for await (const part of response) size += (part as Buffer).byteLength;
	return size;
}

it("200 downloads of 2 MB at once come through whole", async () => {
	const pi = await busyPi(2 * MB);
	const started = performance.now();
	const sizes = await Promise.all((await together(200, pi.ask)).map(sizeOf));
	const seconds = (performance.now() - started) / 1000;
	expect(new Set(sizes)).toEqual(new Set([2 * MB]));
	console.log(`relayed 400 MB in ${seconds.toFixed(1)} s, both ends in the same process`);
	pi.stop();
}, 60_000);

it("400 browsers that stop reading cost their window each, not the whole download", async () => {
	const pi = await busyPi(50 * MB);
	const before = process.memoryUsage().rss;
	const stuck = await together(400, pi.ask);
	for (const response of stuck) response.pause();
	await new Promise((resolve) => setTimeout(resolve, 2_000));
	const grown = (process.memoryUsage().rss - before) / MB;
	console.log(`400 stuck downloads of 50 MB hold ${Math.round(grown)} MB`);
	expect(grown).toBeLessThan(600);
	for (const response of stuck) response.destroy();
	pi.stop();
}, 60_000);

it("a Pi with too many requests open refuses more at once, and takes them again later", async () => {
	const pi = await busyPi(50 * MB);
	const held = await together(512, pi.ask);
	for (const response of held) response.pause();
	expect((await pi.ask()).statusCode).toBe(503);
	for (const response of held) response.destroy();
	await eventually("there is room again", async () => {
		const response = await pi.ask();
		response.destroy();
		return response.statusCode === 200;
	});
	pi.stop();
}, 60_000);
