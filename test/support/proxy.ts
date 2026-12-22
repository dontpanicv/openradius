// A TLS proxy in front of the server, as Caddy is in life: https and wss on names of its own, plain HTTP behind.

import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, request as httpRequest, type IncomingMessage } from "node:http";
import { createServer } from "node:https";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Cleanup, freePort, startServer, type TestServer } from "./processes.ts";

const NAMES = ["radius.example.com", "app.example.com", "*.tun.example.com"];

export type TlsProxy = {
	readonly port: number /** Its certificate, for programs that must trust it. */;
	readonly certificate: string;
};

/** Listens on `port` and passes everything to `target` on this machine. */
export async function startTlsProxy(cleanup: Cleanup, port: number, target: number): Promise<TlsProxy> {
	const folder = mkdtempSync(join(tmpdir(), "openradius-tls-"));
	cleanup.add(() => rmSync(folder, { recursive: true, force: true }));
	const [key, certificate] = [join(folder, "key"), join(folder, "certificate")];
	const names = NAMES.map((name) => `DNS:${name}`).join(",");
	const subject = ["-subj", "/CN=radius.example.com", "-addext", `subjectAltName=${names}`];
	const files = ["-keyout", key, "-out", certificate];
	execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", ...files, ...subject], {
		stdio: "ignore",
	});
	// With CADDY=<path of caddy> it is Caddy itself, with the file from deploy/.
	if (process.env.CADDY) {
		const config = join(folder, "Caddyfile");
		const example = readFileSync(new URL("../../deploy/Caddyfile", import.meta.url), "utf8")
			.replaceAll(/^.*example\.com.* \{$/gm, `${NAMES.map((name) => `${name}:${port}`).join(", ")} {\n\tbind 127.0.0.1`)
			.replace(/tls \{[^}]*\}\n\t\}/, `tls ${certificate} ${key}`)
			.replace("127.0.0.1:8787", `127.0.0.1:${target}`);
		writeFileSync(config, `{\n\tadmin off\n\tauto_https disable_redirects\n}\n${example}`);
		const caddy = spawn(process.env.CADDY, ["run", "--config", config], { stdio: ["ignore", "ignore", "inherit"] });
		cleanup.add(() => void caddy.kill());
		return { port, certificate };
	}
	const pass = (request: IncomingMessage) => {
		const headers = {
			...request.headers,
			"x-forwarded-for": request.socket.remoteAddress ?? "",
			"x-forwarded-proto": "https",
			"x-forwarded-host": request.headers.host ?? "",
		};
		return httpRequest({ host: "127.0.0.1", port: target, method: request.method, path: request.url, headers });
	};
	const server = createServer({ key: readFileSync(key), cert: readFileSync(certificate) }, (request, response) => {
		const passed = pass(request);
		passed.on("response", (answer) => {
			response.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
			answer.pipe(response);
		});
		passed.on("error", () => response.writeHead(502).end());
		response.on("close", () => passed.destroy());
		request.pipe(passed);
	});
	server.on("upgrade", (request, socket, head) => {
		const passed = pass(request);
		const lines = (answer: IncomingMessage) => {
			const pairs = Array.from({ length: answer.rawHeaders.length / 2 }, (_, at) => at * 2);
			const headers = pairs.map((at) => `${answer.rawHeaders[at]}: ${answer.rawHeaders[at + 1]}`);
			return [`HTTP/1.1 ${answer.statusCode} ${answer.statusMessage}`, ...headers, "", ""].join("\r\n");
		};
		passed.on("upgrade", (answer, upstream, first) => {
			socket.write(lines(answer));
			socket.write(first);
			upstream.write(head);
			socket.pipe(upstream).pipe(socket);
			const cut = () => {
				socket.destroy();
				upstream.destroy();
			};
			for (const end of [socket, upstream]) end.on("error", cut);
		});
		passed.on("response", (answer) => {
			socket.write(lines(answer));
			answer.pipe(socket);
		});
		passed.on("error", () => socket.destroy());
		passed.end();
	});
	await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
	cleanup.add(() => {
		server.closeAllConnections();
		server.close();
	});
	return { port, certificate };
}

/** An HTTP proxy that takes every name to this machine: for a browser that can't be told where names are. */
export async function startNameProxy(cleanup: Cleanup): Promise<string> {
	const server = createHttpServer();
	server.on("connect", (request, socket) => {
		const upstream = connect(Number(request.url?.split(":").at(-1)), "127.0.0.1", () => {
			socket.write("HTTP/1.1 200 OK\r\n\r\n");
			socket.pipe(upstream).pipe(socket);
		});
		upstream.on("error", () => socket.destroy());
		socket.on("error", () => upstream.destroy());
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	cleanup.add(() => {
		server.closeAllConnections();
		server.close();
	});
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Starts the server on names under example.com, https in front; what a Pi's environment needs to reach it. */
export async function startServerOnNames(
	cleanup: Cleanup,
): Promise<{ readonly server: TestServer; readonly env: NodeJS.ProcessEnv }> {
	const [front, behind] = [await freePort(), await freePort()];
	const { certificate } = await startTlsProxy(cleanup, front, behind);
	const names = {
		OPENRADIUS_GATEWAY: `https://radius.example.com:${front}`,
		OPENRADIUS_SHELL: `https://app.example.com:${front}`,
		OPENRADIUS_TUNNEL: `https://*.tun.example.com:${front}`,
	};
	// A Pi resolves names as its system does: it is told where these are.
	const resolve = new URL("./resolve-example.cjs", import.meta.url).pathname;
	const env = { NODE_EXTRA_CA_CERTS: certificate, NODE_OPTIONS: `--require=${resolve}` };
	return { server: await startServer(cleanup, names, behind), env };
}
