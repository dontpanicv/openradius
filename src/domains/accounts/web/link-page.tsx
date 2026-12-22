import { Button, Field, Form, Input, SkeletonText, Stack, Text } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { Centered } from "../../../platform/web/centered.tsx";
import { addPasskey, authClient, deviceName } from "./auth-client.ts";

type Step =
	| { readonly kind: "checking" | "gone" | "new-owner" | "new-member" | "sign-in" }
	| { readonly kind: "passkey"; readonly problem?: string };

/** The token of this one-time link, kept once the address no longer shows it. */
const token = location.pathname === "/link" ? location.hash.slice(1) : "";

/** A one-time link: makes the owner's account or signs in, then adds a passkey of this device. */
export function LinkPage() {
	const [step, setStep] = useState<Step>({ kind: "checking" });
	const [pending, setPending] = useState(false);
	useEffect(() => {
		history.replaceState(null, "", "/link");
		void authClient.signInLink.check({ token }).then(({ data }) => {
			setStep({ kind: data?.kind ?? "gone" });
		});
	}, []);

	const redeem = async (name?: string) => {
		setPending(true);
		const { error } = await authClient.signInLink.redeem({ token, ...(name === undefined ? {} : { name }) });
		setPending(false);
		setStep(error ? { kind: "gone" } : { kind: "passkey" });
	};
	const makePasskey = async () => {
		setPending(true);
		const problem = await addPasskey(deviceName());
		setPending(false);
		if (problem === undefined) location.replace("/");
		else setStep({ kind: "passkey", problem });
	};

	switch (step.kind) {
		case "checking":
			return (
				<Centered title="One moment…">
					<SkeletonText lines={2} />
				</Centered>
			);
		case "gone":
			return (
				<Centered
					title="This link no longer works"
					text="It was used or has expired. Make a new one in your account, or with “openradius link” on the server."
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
					<Form onFormSubmit={(values) => void redeem(String(values.name))}>
						<Stack align="stretch">
							<Field.Root name="name">
								<Field.Label>Your name</Field.Label>
								<Input autoComplete="name" required maxLength={100} />
								<Field.Error match="valueMissing">Enter your name.</Field.Error>
							</Field.Root>
							<Button type="submit" pending={pending}>
								Continue
							</Button>
						</Stack>
					</Form>
				</Centered>
			);
		case "sign-in":
			return (
				<Centered title="Sign in on this device" text="This link signs you in once.">
					<Button pending={pending} onClick={() => void redeem()}>
						Continue
					</Button>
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
