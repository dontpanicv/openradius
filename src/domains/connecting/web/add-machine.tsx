import { useHold } from "@earendil-works/chord/react";
import { Button, CodeSnippet, CopyButton, Stack, Text } from "@earendil-works/elanor-react";
import { useCallback, useState } from "react";
import { context, useAction } from "../../../platform/web/objects.ts";
import { Connections } from "../contract.ts";

/** Makes the commands that connect a machine, and shows them. */
export function AddMachine() {
	const connections = useHold(Connections, {});
	const [commands, setCommands] = useState<{ readonly sh: string; readonly ps1: string }>();
	const make = useAction(useCallback(async () => setCommands(await connections?.addMachine(context)), [connections]));
	if (commands === undefined) {
		return (
			<>
				<Button hierarchy="secondary" pending={make.pending} onClick={() => void make.run()}>
					Add a machine
				</Button>
				{make.failed ? <Text role="alert">That did not work. Try again.</Text> : null}
			</>
		);
	}
	return (
		<Stack align="stretch" gap="small">
			<Text>Run this on the machine within an hour. It works once.</Text>
			<Command title="macOS and Linux" command={commands.sh} />
			<Command title="Windows PowerShell (experimental)" command={commands.ps1} />
		</Stack>
	);
}

function Command({ title, command }: { title: string; command: string }) {
	return (
		<Stack align="stretch" gap="xSmall">
			<Text>{title}</Text>
			<CodeSnippet actions={<CopyButton value={command} aria-label={`Copy the command for ${title}`} />}>
				{command}
			</CodeSnippet>
		</Stack>
	);
}
