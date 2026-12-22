import { useHold } from "@earendil-works/chord/react";
import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { useCallback, useEffect, useState } from "react";
import { Centered } from "../../../platform/web/centered.tsx";
import { context, useAction } from "../../../platform/web/objects.ts";
import { type Authorization, Connections } from "../contract.ts";

function requested(): Authorization {
	const query = new URLSearchParams(location.search);
	const read = (name: string) => query.get(name) ?? "";
	return {
		responseType: read("response_type"),
		clientId: read("client_id"),
		redirectUri: read("redirect_uri"),
		scope: read("scope"),
		state: read("state"),
		challenge: read("code_challenge"),
		challengeMethod: read("code_challenge_method"),
	};
}

/** A Pi's sign-in by browser: the person decides, and the browser goes back to the Pi. */
export function AuthorizePage() {
	const connections = useHold(Connections, {});
	const [request] = useState(requested);
	const [valid, setValid] = useState<boolean>();
	useEffect(() => {
		connections?.checkAuthorization(request, context).then(setValid, () => setValid(false));
	}, [connections, request]);
	const decide = useAction(
		useCallback(
			async (approve: boolean) => {
				const back = await connections?.decideAuthorization({ request, approve }, context);
				if (back) location.replace(back);
				else setValid(false);
			},
			[connections, request],
		),
	);
	if (valid === false) {
		return <Centered title="This sign-in can't go on" text="Start it again in your Pi." />;
	}
	return (
		<Centered
			title="Connect a Pi?"
			text="A Pi on this computer wants to use your OpenRadius account. It will appear in your list, and you can open it from your other devices."
		>
			<Stack align="stretch" gap="small">
				<Button pending={valid === undefined || decide.pending} onClick={() => void decide.run(true)}>
					Connect
				</Button>
				<Button hierarchy="tertiary" onClick={() => void decide.run(false)}>
					Cancel
				</Button>
			</Stack>
			{decide.failed ? <Text role="alert">That did not work. Try again.</Text> : null}
		</Centered>
	);
}
