import { PasskeyIcon } from "@earendil-works/elanor-icons-react";
import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { useCallback, useState } from "react";
import { Centered } from "../../../platform/web/centered.tsx";
import { useAction } from "../../../platform/web/objects.ts";
import { authClient, googleProblem, hasGoogle, signInWithGoogle } from "./auth-client.ts";
import { GoogleButton } from "./google-button.tsx";

/** Signs in with Google or a passkey, then shows the page again as that person. */
export function SignInPage() {
	const [problem, setProblem] = useState<string | undefined>(googleProblem);
	const passkey = useAction(
		useCallback(async () => {
			setProblem(undefined);
			const { error } = await authClient.signIn.passkey();
			if (error) setProblem(error.message ?? "That did not work. Try again.");
			else location.reload();
		}, []),
	);
	const google = useAction(useCallback(async () => setProblem(await signInWithGoogle()), []));
	return (
		<Centered title="OpenRadius" text="Sign in to reach your Pis.">
			<Stack align="stretch" gap="small">
				{hasGoogle ? (
					<GoogleButton pending={google.pending} onClick={() => void google.run()}>
						Continue with Google
					</GoogleButton>
				) : null}
				<Button
					hierarchy={hasGoogle ? "tertiary" : "primary"}
					iconStart={<PasskeyIcon />}
					pending={passkey.pending}
					onClick={() => void passkey.run()}
				>
					Sign in with a passkey
				</Button>
			</Stack>
			{problem === undefined ? null : <Text role="alert">{problem}</Text>}
			{hasGoogle ? null : (
				<Text>
					No passkey on this device? Open your account on a device where you are signed in and choose “Add a device”.
				</Text>
			)}
		</Centered>
	);
}
