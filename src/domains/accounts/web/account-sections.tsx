import { useHold } from "@earendil-works/chord/react";
import { DeleteIcon, PasskeyIcon } from "@earendil-works/elanor-icons-react";
import { Button, CopyButton, IconButton, Stack, Text } from "@earendil-works/elanor-react";
import { useCallback, useState } from "react";
import { context, useAction } from "../../../platform/web/objects.ts";
import { Row, Rows, Titled } from "../../../platform/web/rows.tsx";
import { ago } from "../../../platform/web/time.ts";
import { Account } from "../contract.ts";
import { addPasskey, authClient, deviceName } from "./auth-client.ts";

/** The person's passkeys, and signing in on another device. */
export function PasskeysSection() {
	const { data: passkeys, refetch } = authClient.useListPasskeys();
	const [problem, setProblem] = useState<string>();
	const add = useAction(
		useCallback(async () => {
			setProblem(await addPasskey(deviceName()));
			refetch();
		}, [refetch]),
	);
	const remove = async (id: string) => {
		const { error } = await authClient.passkey.deletePasskey({ id });
		if (error) setProblem(error.message);
		refetch();
	};
	return (
		<Titled title="Passkeys" text="What signs you in to OpenRadius.">
			<Rows empty="You have no passkey yet. Without one, only a one-time link signs you in again.">
				{(passkeys ?? []).map(({ id, name, createdAt }) => (
					<Row
						key={id}
						icon={<PasskeyIcon />}
						title={name || "Passkey"}
						text={`Added ${ago(new Date(createdAt).getTime())}`}
						actions={
							<IconButton aria-label={`Remove ${name || "passkey"}`} onClick={() => void remove(id)}>
								<DeleteIcon />
							</IconButton>
						}
					/>
				))}
			</Rows>
			<Button hierarchy="secondary" pending={add.pending} onClick={() => void add.run()}>
				Add a passkey on this device
			</Button>
			{problem === undefined ? null : <Text role="alert">{problem}</Text>}
		</Titled>
	);
}

/** A one-time link that signs this person in on another device. */
export function AddDeviceSection() {
	const account = useHold(Account, {});
	const [link, setLink] = useState<string>();
	const make = useAction(useCallback(async () => setLink(await account?.signInLink(context)), [account]));
	return (
		<Titled title="Add a device" text="A link signs you in once on another phone or computer, within 30 minutes.">
			{link === undefined ? (
				<Button hierarchy="secondary" pending={make.pending} onClick={() => void make.run()}>
					Make a link
				</Button>
			) : (
				<Stack gap="small">
					<Text>Send it only to yourself: whoever opens it is signed in as you.</Text>
					<CopyButton value={link} aria-label="Copy sign-in link">
						Copy link
					</CopyButton>
				</Stack>
			)}
			{make.failed ? <Text role="alert">That did not work. Try again.</Text> : null}
		</Titled>
	);
}

export async function signOut(): Promise<void> {
	const { error } = await authClient.signOut();
	if (error) throw new Error(error.message);
	location.replace("/");
}
