// The web app's entry: signed in, the app over its live connection; else the page that signs in.

import { HostProvider } from "@earendil-works/chord/react";
import { Button, CSPProvider } from "@earendil-works/elanor-react";
import { type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { authClient, LinkPage, SignInPage } from "../../domains/accounts/web.ts";
import { isJoinPath, JoinPage } from "../../domains/viewing/web.ts";
import { Centered } from "../../platform/web/centered.tsx";
import { App } from "./app.tsx";
import { connect } from "./connection.ts";
import "./main.css";

const root = createRoot(document.getElementById("root")!);

function render(page: ReactNode): void {
	root.render(
		<StrictMode>
			<CSPProvider disableStyleElements>{page}</CSPProvider>
		</StrictMode>,
	);
}

/** Who the server says is here: someone, nobody, or no word (it can't be reached, or fails). */
async function standing(): Promise<"in" | "out" | "unknown"> {
	try {
		const { data, error } = await authClient.getSession();
		if (error) return "unknown";
		return data === null ? "out" : "in";
	} catch {
		// Nothing answers: the client throws then.
		return "unknown";
	}
}

async function start(): Promise<void> {
	try {
		await open();
	} catch (error) {
		console.error(error);
		render(
			<Centered title="This server did not answer" text="Check your connection, or try again in a moment.">
				<Button onClick={() => void start()}>Try again</Button>
			</Centered>,
		);
	}
}

async function open(): Promise<void> {
	switch (await standing()) {
		case "out":
			return render(<SignInPage />);
		case "unknown":
			throw new Error("no word from the server");
		case "in": {
			const { host } = await connect(async () => {
				const ended = (await standing()) === "out";
				if (ended) location.reload();
				return ended;
			});
			render(
				<HostProvider host={host}>
					<App />
				</HostProvider>,
			);
		}
	}
}

if (location.pathname === "/link") render(<LinkPage />);
else if (isJoinPath(location.pathname)) render(<JoinPage />);
else await start();
