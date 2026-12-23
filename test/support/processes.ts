// The real programs the end-to-end tests run: this server, and a Pi in a home of its own. Both are stopped, and their
// folders removed, when the test's scope ends.

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, connect, createServer } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Releases what a test took, the last first. */
export class Cleanup {
	readonly #steps: (() => unknown)[] = [];

	add(step: () => unknown): void {
		this.#steps.unshift(step);
	}

	readonly run = async (): Promise<void> => {
		for (const step of this.#steps.splice(0)) await step();
	};
}

/** Reads `read` until it answers something, for at most `ms`. */
export async function eventually<T>(what: string, read: () => Promise<T | undefined | false>, ms = 30_000): Promise<T> {
	const deadline = Date.now() + ms;
	let last: unknown;
	while (Date.now() < deadline) {
		try {
			const value = await read();
			if (value !== undefined && value !== false) return value;
		} catch (error) {
			last = error;
		}
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error(`timed out: ${what}`, { cause: last });
}

export async function freePort(): Promise<number> {
	const server = createServer();
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	await new Promise((resolve) => server.close(resolve));
	return port;
}

/** A folder with a short path: a Unix socket's path has a small limit. */
function temporary(cleanup: Cleanup): string {
	const folder = realpathSync(mkdtempSync("/tmp/orad-"));
	cleanup.add(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
	return folder;
}

class Program {
	#child: ChildProcess | undefined;
	output = "";
	readonly #start: () => ChildProcess;

	constructor(start: () => ChildProcess) {
		this.#start = start;
	}

	start(): void {
		const child = this.#start();
		this.#child = child;
		for (const stream of [child.stdout, child.stderr]) {
			stream?.on("data", (chunk: Buffer) => {
				this.output += chunk.toString("utf8");
			});
		}
	}

	async stop(signal: NodeJS.Signals = "SIGTERM"): Promise<void> {
		const child = this.#child;
		if (child === undefined || child.exitCode !== null || child.signalCode !== null) return;
		const ended = new Promise((resolve) => child.once("exit", resolve));
		child.kill(signal);
		const timer = setTimeout(() => child.kill("SIGKILL"), 15_000);
		await ended;
		clearTimeout(timer);
	}
}

export type TestServer = {
	readonly gateway: string;
	readonly shell: string;
	readonly port: number;
	readonly output: () => string;
	readonly start: () => Promise<void>;
	readonly stop: (signal?: NodeJS.Signals) => Promise<void>;
	/** Changes its settings, from its next start on. */
	readonly configure: (more: NodeJS.ProcessEnv) => void;
	/** A one-time link, as `openradius link` prints it. */
	readonly link: () => Promise<string>;
	/** Copies its database to a new file, as an owner does. */
	readonly backup: (file: string) => Promise<void>;
	/** The folder of its database. */
	readonly data: string;
};

/** Whether something listens on `port`. */
function reaches(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = connect(port, "127.0.0.1", () => resolve(true));
		socket.on("error", () => resolve(false));
		socket.on("connect", () => socket.destroy());
	});
}

/** Starts this server on loopback names, its data in a folder of its own. */
export async function startServer(cleanup: Cleanup, more: NodeJS.ProcessEnv = {}, port?: number): Promise<TestServer> {
	port ??= await freePort();
	const env = {
		...process.env,
		OPENRADIUS_GATEWAY: `http://127.0.0.1:${port}`,
		OPENRADIUS_SHELL: `http://app.radius.localhost:${port}`,
		OPENRADIUS_TUNNEL: `http://*.tun.radius.localhost:${port}`,
		OPENRADIUS_LISTEN: `127.0.0.1:${port}`,
		OPENRADIUS_DATA: join(temporary(cleanup), "data"),
		...more,
	};
	const program = new Program(() => spawn(process.execPath, ["src/main.ts", "serve"], { env }));
	cleanup.add(() => program.stop());
	const start = async () => {
		program.start();
		await eventually("the server listens", async () => reaches(port));
	};
	await start();
	return {
		gateway: env.OPENRADIUS_GATEWAY,
		shell: env.OPENRADIUS_SHELL,
		port,
		output: () => program.output,
		start,
		stop: (signal) => program.stop(signal),
		configure: (more) => void Object.assign(env, more),
		link: async () => (await run(process.execPath, ["src/main.ts", "link"], { env })).stdout.trim(),
		backup: async (file) => void (await run(process.execPath, ["src/main.ts", "backup", file], { env })),
		data: env.OPENRADIUS_DATA,
	};
}

export type TestPi = {
	readonly port: number;
	/** Its data directory. */
	readonly folder: string;
	/** Its owner's link, valid once. */
	readonly ownerLink: string;
	readonly output: () => string;
	/** Runs one of the owner's commands over the Pi's own socket, as the desktop app does. */
	readonly command: (name: string, args?: unknown) => Promise<unknown>;
	readonly start: () => Promise<void>;
	readonly stop: (signal?: NodeJS.Signals) => Promise<void>;
};

const PI_ROAM = "node_modules/@earendil-works/pi-roam/dist/pi-roam.js";

export type PiOptions = {
	/** Its `models.json`. */
	readonly models?: object;
	/** Environment variables of its own. */
	readonly env?: NodeJS.ProcessEnv;
	/** Whether it has Radius's models and tools on too, as a new Pi does. */
	readonly asNew?: true;
	/** The organization at `server` it backs up to. */
	readonly backUpTo?: string;
};

/** The environment of a Pi in `home` that knows only `server`. */
const piEnvironment = (server: TestServer, home: string): NodeJS.ProcessEnv => ({
	// Nothing of the developer's own Pi: not its home, not its settings.
	PATH: process.env.PATH,
	SHELL: "/bin/sh",
	LANG: "en_US.UTF-8",
	HOME: home,
	TMPDIR: home,
	PI_ROAM_RADIUS_GATEWAY: server.gateway,
	PI_ROAM_RADIUS_SHELL: server.shell,
});

/** Starts a real Pi that knows only `server`, in a home of its own, with remote access on. */
export async function startPi(cleanup: Cleanup, server: TestServer, options: PiOptions = {}): Promise<TestPi> {
	const home = temporary(cleanup);
	const port = await freePort();
	const folder = join(home, "pi");
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	const off = options.asNew === true ? {} : { models: false, tools: false };
	const kinds: Record<string, object> = { "pi.radius.account": { value: { remote: true, ...off } } };
	if (options.backUpTo !== undefined) {
		const target = { type: "radius", settings: { organization: options.backUpTo } };
		kinds["pi.backup.backup"] = { value: { enabled: true, target } };
	}
	writeFileSync(join(folder, "pi.json"), JSON.stringify({ kinds }));
	if (options.models !== undefined) writeFileSync(join(folder, "models.json"), JSON.stringify(options.models));
	const env = { ...piEnvironment(server, home), ...options.env };
	const program = new Program(() =>
		spawn(process.execPath, [PI_ROAM, "--dir", folder, "--port", String(port), "server"], { env }),
	);
	cleanup.add(() => program.stop());
	const ownerLink = () => /http:\/\/127\.0\.0\.1:\d+\/_pi-roam\/sign-in\/owner\/#\S+/.exec(program.output)?.[0];
	const start = async () => {
		program.output = "";
		program.start();
		await eventually("the Pi listens", async () => ownerLink(), 90_000);
	};
	await start();
	return {
		port,
		folder,
		ownerLink: ownerLink()!,
		output: () => program.output,
		command: (name, args) => ask(join(folder, "server.sock"), name, args),
		start,
		stop: (signal) => program.stop(signal),
	};
}

/**
 * Makes a new Pi from the one backup at `server`, by the command a person runs for it: `approve` gets the address with
 * the code it prints. The new Pi's folder.
 */
export async function restorePi(
	cleanup: Cleanup,
	server: TestServer,
	models: object,
	approve: (address: string, code: string) => Promise<void>,
): Promise<Pick<TestPi, "command">> {
	const home = temporary(cleanup);
	const folder = join(home, "pi");
	mkdirSync(folder, { mode: 0o700 });
	// Settings in files are no part of a backup.
	writeFileSync(join(folder, "models.json"), JSON.stringify(models));
	const port = String(await freePort());
	const pi = [PI_ROAM, "--dir", folder, "--port", port];
	const env = piEnvironment(server, home);
	// It runs in the background from here on.
	cleanup.add(async () => void (await run(process.execPath, [PI_ROAM, "--dir", folder, "stop"], { env })));
	const program = new Program(() => spawn(process.execPath, [...pi, "restore", "--radius"], { env }));
	cleanup.add(() => program.stop());
	program.start();
	const said = () => new Error(program.output);
	const address = await eventually(
		"it asks for a sign-in",
		async () => /http\S+\/device\S*/.exec(program.output)?.[0],
		90_000,
	).catch(() => Promise.reject(said()));
	await approve(address, /\b[B-Z]{4}-[B-Z]{4}\b/.exec(program.output)?.[0] ?? "");
	await eventually("it is restored", async () => program.output.includes("/sign-in/owner/"), 90_000).catch(() =>
		Promise.reject(said()),
	);
	return { command: (name, args) => ask(join(folder, "server.sock"), name, args) };
}

/** One command on a Pi's socket: a JSON line each way. */
function ask(path: string, name: string, args: unknown): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const socket = connect(path);
		let text = "";
		socket.setTimeout(30_000, () => socket.destroy(new Error(`${name}: no answer`)));
		socket.on("error", reject);
		socket.on("connect", () =>
			socket.write(`${JSON.stringify({ kind: "command", name, ...(args ? { args } : {}) })}\n`),
		);
		socket.on("data", (chunk) => {
			text += chunk.toString("utf8");
			if (!text.includes("\n")) return;
			socket.end();
			const answer = JSON.parse(text) as { kind: string; value?: unknown };
			if (answer.kind === "answer") resolve(answer.value);
			else reject(new Error(`${name}: ${text}`));
		});
	});
}

export type TestMachine = {
	readonly home: string;
	/** Runs one of pi-env's commands on this machine's agent; what it printed. */
	readonly piEnv: (...args: string[]) => Promise<string>;
	readonly start: () => void;
	readonly stop: () => Promise<void>;
};

const PI_ENV = `node_modules/@earendil-works/pi-env/bin/pi-env-${process.platform}-${process.arch}/pi-env`;

/**
 * Enrolls a real machine agent named `name`, its files and home in a folder of its own, and runs it: no service is
 * installed. With `code`, or without one by asking: `approve` gets what it tells the person.
 */
export async function startMachine(
	cleanup: Cleanup,
	server: TestServer,
	name: string,
	by: { readonly code: string } | { readonly approve: (told: string) => Promise<void> },
): Promise<TestMachine> {
	const home = temporary(cleanup);
	const at = ["--state", join(home, "state")];
	// Its home is the test's own too: a session it runs is a login shell.
	const env = { PATH: process.env.PATH, HOME: home, SHELL: "/bin/sh", LANG: "en_US.UTF-8" };
	const piEnv = async (...args: string[]) => (await run(PI_ENV, [...args, ...at], { env })).stdout;
	const enroll = ["enroll", "--gateway", server.gateway, "--name", name];
	if ("code" in by) await piEnv(...enroll, "--code", by.code);
	else {
		const asking = new Program(() => spawn(PI_ENV, [...enroll, ...at], { env }));
		asking.start();
		cleanup.add(() => asking.stop());
		await by.approve(await eventually("pi-env asks", async () => /\b[A-Z]{4}-[A-Z]{4}\b/.exec(asking.output)?.[0]));
		await eventually("pi-env is enrolled", async () => asking.output.includes('"server_id"'));
	}
	const program = new Program(() => spawn(PI_ENV, ["agent", ...at], { env }));
	cleanup.add(() => program.stop());
	program.start();
	return { home, piEnv, start: () => program.start(), stop: () => program.stop() };
}
