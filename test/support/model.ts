// A model on loopback that a test's Pi can talk to: an OpenAI-compatible endpoint that streams the last message back,
// word by word. Told `run: <command>`, it runs that command with its shell tool and says what came
// back; told `code: <script>`, the same with Pi Roam's code mode, where its other tools are.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Cleanup } from "./processes.ts";

/** What its answers start with. */
export const ECHO = "You said:";

type Message = { readonly role: string; readonly content: string | readonly { readonly text?: string }[] };

/** The last message that is a person's or a tool's: who said it, and what. */
function lastSaid(body: string): { readonly role: string; readonly text: string } {
	const { messages } = JSON.parse(body) as { messages: readonly Message[] };
	const { role, content } = messages.findLast((message) => ["user", "tool"].includes(message.role))!;
	return { role, text: typeof content === "string" ? content : content.map(({ text = "" }) => text).join("") };
}

/** Starts the model; the Pi's `models.json` that names it. */
export async function startModel(cleanup: Cleanup): Promise<object> {
	const server = createServer(async (request, response) => {
		let body = "";
		for await (const chunk of request) body += String(chunk);
		response.writeHead(200, { "content-type": "text/event-stream" });
		const send = (delta: object, finish: string | null = null) => {
			const choices = [{ index: 0, delta, finish_reason: finish }];
			response.write(
				`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: "echo", choices })}\n\n`,
			);
		};
		const { role, text } = lastSaid(body);
		// Pi Roam puts who said it in front.
		const [, tool = "", asked] = (role === "user" && /^(?:<sender[^>]*>)?(run|code): (.*)$/m.exec(text)) || [];
		if (asked !== undefined) {
			const call =
				tool === "run"
					? { name: "bash", arguments: JSON.stringify({ command: asked }) }
					: { name: "codemode", arguments: JSON.stringify({ code: asked }) };
			send({ role: "assistant", tool_calls: [{ index: 0, id: "call_1", type: "function", function: call }] });
			send({}, "tool_calls");
			return response.end("data: [DONE]\n\n");
		}
		for (const word of `${ECHO} ${text}`.split(/(?<= )/)) {
			send({ role: "assistant", content: word });
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		send({}, "stop");
		response.end("data: [DONE]\n\n");
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	cleanup.add(() => {
		server.closeAllConnections();
		server.close();
	});
	const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
	const echo = { baseUrl, api: "openai-completions", apiKey: "none", models: [{ id: "echo", name: "Echo" }] };
	return { providers: { echo } };
}
