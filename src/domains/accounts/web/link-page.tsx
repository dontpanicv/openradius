import { Button, Field, Form, Input, SkeletonText, Stack, Text } from "@earendil-works/elanor-react";
import { useCallback, useEffect, useState } from "react";
import { Centered } from "../../../platform/web/centered.tsx";
import { addPasskey, authClient, deviceName } from "./auth-client.ts";

type Step =
	| { readonly kind: "checking" | "gone" | "new-owner" | "new-member" | "sign-in" }
	| { readonly kind: "passkey"; readonly problem?: string };

/** The answer to a link that is used up or expired; any other error may pass. */
const GONE = 404;

/** The token of this one-time link, kept once the address no longer shows it. */
const token = location.pathname === "/link" ? location.hash.slice(1) : "";

/** A one-time link: makes the owner's account or signs in, then adds a passkey of this device. */
export function LinkPage() {
	const [step, setStep] = useState<Step>({ kind: "checking" });
	const [pending, setPending] = useState(false);
	const [failed, setFailed] = useState(false);
	const check = useCallback(async () => {
		setFailed(false);
		const { data, error } = await authClient.signInLink.check({ token });
		if (data) setStep({ kind: data.kind });
		else if (error.status === GONE) setStep({ kind: "gone" });
		else setFailed(true);
	}, []);
	useEffect(() => {
		history.replaceState(null, "", "/link");
		void check();
	}, [check]);

	const redeem = async (name?: string) => {
		setPending(true);
		setFailed(false);
		const { error } = await authClient.signInLink.redeem({ token, ...(name === undefined ? {} : { name }) });
		setPending(false);
		if (!error) setStep({ kind: "passkey" });
		else if (error.status === GONE) setStep({ kind: "gone" });
		else setFailed(true);
	};
	const makePasskey = async () => {
		setPending(true);
		const refused = await addPasskey(deviceName());
		setPending(false);
		if (refused === undefined) location.replace("/");
		else setStep({ kind: "passkey", problem: refused });
	};

	const problem = failed ? <Text role="alert">That did not work. The link is still good: try again.</Text> : null;

	switch (step.kind) {
		case "checking":
			if (failed) {
				return (
					<Centered title="This server did not answer">
						<Button onClick={() => void check()}>Try again</Button>
					</Centered>
				);
			}
			return (
				<Centered title="One moment…">
					<SkeletonText lines={2} />
				</Centered>
			);
		case "gone":
			return (
				<Centered
					title="This link no longer works"
					text="It was used or has expired. Make a new one in your account, or with “npm run link” on the server."
				/>
			);
		case "new-owner":
		case "new-member":
			return (
				<Centered
					title="Welcome to OpenRadius"
					text={
						step.kind === "new-owner"
							? "You are the first one here, so this server will be yours."
							: "Make your account: it opens Pis that are shared with you, and connects your own."
					}
				>
					<Form onFormSubmit={(values) => void redeem(String(values.name).trim())}>
						<Stack align="stretch">
							<Field.Root name="name">
								<Field.Label>Your name</Field.Label>
								<Input autoComplete="name" required maxLength={100} pattern=".*\S.*" />
								<Field.Error match="valueMissing">Enter your name.</Field.Error>
								<Field.Error match="patternMismatch">Enter your name.</Field.Error>
							</Field.Root>
							<Button type="submit" pending={pending}>
								Continue
							</Button>
						</Stack>
					</Form>
					{problem}
				</Centered>
			);
		case "sign-in":
			return (
				<Centered title="Sign in on this device" text="This link signs you in once.">
					<Button pending={pending} onClick={() => void redeem()}>
						Continue
					</Button>
					{problem}
				</Centered>
			);
		case "passkey":
			return (
				<Centered
					title="Add a passkey"
					text="It signs you in on this device from now on, and on others that share your passkeys."
				>
					<Stack align="stretch" gap="small">
						<Button pending={pending} onClick={() => void makePasskey()}>
							Add a passkey
						</Button>
						<Button hierarchy="tertiary" onClick={() => location.replace("/")}>
							Not now
						</Button>
					</Stack>
					{step.problem === undefined ? null : <Text role="alert">{step.problem}</Text>}
				</Centered>
			);
	}
}
