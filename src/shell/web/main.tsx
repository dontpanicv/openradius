// The web app's entry: signed in, the app over its live connection; else the page that signs in.

import { HostProvider } from "@earendil-works/chord/react";
import { CSPProvider } from "@earendil-works/elanor-react";
import { type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { authClient, LinkPage, SignInPage } from "../../domains/accounts/web.ts";
import { isJoinPath, JoinPage } from "../../domains/viewing/web.ts";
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

/** Whether the server says nobody is signed in here (not merely that it can't be reached). */
async function signedOut(): Promise<boolean> {
	const { data, error } = await authClient.getSession();
	return data === null && error === null;
}

if (location.pathname === "/link") render(<LinkPage />);
else if (isJoinPath(location.pathname)) render(<JoinPage />);
else if (await signedOut()) render(<SignInPage />);
else {
	const { host } = await connect(async () => {
		const ended = await signedOut();
		if (ended) location.reload();
		return ended;
	});
	render(
		<HostProvider host={host}>
			<App />
		</HostProvider>,
	);
}
