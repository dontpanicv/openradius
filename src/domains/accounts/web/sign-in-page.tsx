import { PasskeyIcon } from "@earendil-works/elanor-icons-react";
import { Button, Text } from "@earendil-works/elanor-react";
import { useCallback, useState } from "react";
import { Centered } from "../../../platform/web/centered.tsx";
import { useAction } from "../../../platform/web/objects.ts";
import { authClient } from "./auth-client.ts";

/** Signs in with a passkey, then loads the page again as that person. */
export function SignInPage() {
	const [problem, setProblem] = useState<string>();
	const signIn = useAction(
		useCallback(async () => {
			setProblem(undefined);
			const { error } = await authClient.signIn.passkey();
			if (error) setProblem(error.message ?? "That did not work. Try again.");
			else location.reload();
		}, []),
	);
	return (
		<Centered title="OpenRadius" text="Sign in to reach your Pis.">
			<Button iconStart={<PasskeyIcon />} pending={signIn.pending} onClick={() => void signIn.run()}>
				Sign in with a passkey
			</Button>
			{problem === undefined ? null : <Text role="alert">{problem}</Text>}
			<Text>
				No passkey on this device? Open your account on a device where you are signed in and choose “Add a device”.
			</Text>
		</Centered>
	);
}
