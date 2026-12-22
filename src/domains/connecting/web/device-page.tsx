import { useHold } from "@earendil-works/chord/react";
import { Button, Field, Form, Input, KeyValue, Stack, Text } from "@earendil-works/elanor-react";
import { useCallback, useState } from "react";
import { Centered } from "../../../platform/web/centered.tsx";
import { context, useAction } from "../../../platform/web/objects.ts";
import { ago } from "../../../platform/web/time.ts";
import { Connections, type DeviceRequest } from "../contract.ts";

type Step =
	| { readonly kind: "code"; readonly problem?: string }
	| { readonly kind: "decide"; readonly code: string; readonly request: DeviceRequest }
	| { readonly kind: "done"; readonly approved: boolean };

const NAMES = { pi: "Pi", machine: "machine" } as const;

/** A sign-in by code: the person types what their Pi or machine shows, sees what it is, and decides. */
export function DevicePage() {
	const connections = useHold(Connections, {});
	const [step, setStep] = useState<Step>({ kind: "code" });
	const look = useAction(
		useCallback(
			async (code: string) => {
				const request = await connections?.device({ code }, context);
				if (request) setStep({ kind: "decide", code, request });
				else setStep({ kind: "code", problem: "No sign-in is waiting for this code. Check it, or start again." });
			},
			[connections],
		),
	);
	const decide = useAction(
		useCallback(
			async (code: string, approve: boolean) => {
				const decided = await connections?.decideDevice({ code, approve }, context);
				if (decided) setStep({ kind: "done", approved: approve });
				else setStep({ kind: "code", problem: "That sign-in has ended. Start it again." });
			},
			[connections],
		),
	);
	const failed = look.failed || decide.failed ? <Text role="alert">That did not work. Try again.</Text> : null;

	switch (step.kind) {
		case "code":
			return (
				<Centered title="Enter the code" text="Your Pi or machine shows it while it signs in.">
					<Form
						errors={step.problem === undefined ? {} : { code: step.problem }}
						onFormSubmit={(values) => void look.run(String(values.code))}
					>
						<Stack align="stretch">
							<Field.Root name="code">
								<Field.Label>Code</Field.Label>
								<Input required autoComplete="off" autoCapitalize="characters" placeholder="BCDF-GHJK" maxLength={20} />
								<Field.Error />
							</Field.Root>
							<Button type="submit" pending={look.pending}>
								Continue
							</Button>
						</Stack>
					</Form>
					{failed}
				</Centered>
			);
		case "decide": {
			const { code, request } = step;
			return (
				<Centered
					title={`Connect this ${NAMES[request.kind]}?`}
					text="Connect it only if you started this sign-in yourself. Whoever sent you a code gets into your account."
				>
					<KeyValue.Grid>
						<KeyValue.Key>From</KeyValue.Key>
						<KeyValue.Value>{request.address}</KeyValue.Value>
						<KeyValue.Key>Started</KeyValue.Key>
						<KeyValue.Value>{ago(request.startedAt)}</KeyValue.Value>
					</KeyValue.Grid>
					<Stack align="stretch" gap="small">
						<Button pending={decide.pending} onClick={() => void decide.run(code, true)}>
							Connect
						</Button>
						<Button hierarchy="tertiary" onClick={() => void decide.run(code, false)}>
							It wasn't me
						</Button>
					</Stack>
					{failed}
				</Centered>
			);
		}
		case "done":
			return step.approved ? (
				<Centered title="Connected" text="You can close this page. It goes on by itself." />
			) : (
				<Centered title="Not connected" text="The sign-in was refused." />
			);
	}
}
