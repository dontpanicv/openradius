import { Button, SkeletonText, Stack, Text } from "@earendil-works/elanor-react";
import { useCallback, useEffect, useState } from "react";
import { Centered } from "../../../platform/web/centered.tsx";
import { useAction } from "../../../platform/web/objects.ts";
import { authClient, GoogleButton, hasGoogle, signInWithGoogle } from "../../accounts/web.ts";
import type { JoinInfo } from "../join-routes.ts";

const JOIN_PATH = /^\/j\/([0-9a-z]+)\/([\w.~-]+)$/;

/** Whether `path` is an invite link's. */
export const isJoinPath = (path: string) => path.startsWith("/j/");

/** An invite link to someone's Pi: with an account of this server or without one, on to the Pi's own page. */
export function JoinPage() {
	const [, handle = "", token = ""] = JOIN_PATH.exec(location.pathname) ?? [];
	const [info, setInfo] = useState<JoinInfo>();
	const { run: look, failed } = useAction(
		useCallback(async () => {
			const answer = await fetch(`/api/join/${handle || "-"}`);
			if (!answer.ok) throw new Error(`refused with ${answer.status}`);
			setInfo((await answer.json()) as JoinInfo);
		}, [handle]),
	);
	useEffect(() => void look(), [look]);
	const enter = useAction(
		useCallback(
			async (as: "guest" | "account") => {
				const body = JSON.stringify({ token, as });
				const headers = { "content-type": "application/json" };
				const answer = await fetch(`/api/join/${handle}`, { method: "POST", headers, body });
				if (!answer.ok) throw new Error(`refused with ${answer.status}`);
				location.assign(((await answer.json()) as { readonly url: string }).url);
			},
			[handle, token],
		),
	);
	const signIn = useAction(
		useCallback(async () => {
			const { error } = await authClient.signIn.passkey();
			if (error) throw new Error(error.message);
			await enter.run("account");
		}, [enter.run]),
	);

	const google = useAction(
		useCallback(async () => {
			const problem = await signInWithGoogle();
			if (problem !== undefined) throw new Error(problem);
		}, []),
	);

	if (info === undefined && failed) {
		return (
			<Centered title="This server did not answer" text="Wait a minute, then try again.">
				<Button onClick={() => void look()}>Try again</Button>
			</Centered>
		);
	}
	if (info === undefined) {
		return (
			<Centered title="One moment…">
				<SkeletonText lines={2} />
			</Centered>
		);
	}
	if (info.standing === "gone" || token === "") {
		return <Centered title="This link no longer works" text="Ask whoever sent it for a new one." />;
	}
	if (info.standing === "offline") {
		return (
			<Centered title={`${info.name} is offline right now`} text={`Try again later, or ask ${info.owner}.`}>
				<Button hierarchy="secondary" onClick={() => void look()}>
					Try again
				</Button>
			</Centered>
		);
	}
	return (
		<Centered
			title={`${info.owner} invites you to ${info.name}`}
			text="It is a Pi: a place where people and agents work."
		>
			<Stack align="stretch" gap="small">
				{info.me === null ? (
					<Button pending={enter.pending} onClick={() => void enter.run("guest")}>
						Continue
					</Button>
				) : (
					<Button pending={enter.pending} onClick={() => void enter.run("account")}>
						Continue as {info.me}
					</Button>
				)}
				{info.me === null ? (
					<>
						{hasGoogle ? (
							<GoogleButton pending={google.pending} onClick={() => void google.run()}>
								Sign in with Google first
							</GoogleButton>
						) : null}
						<Button hierarchy="tertiary" pending={signIn.pending} onClick={() => void signIn.run()}>
							{hasGoogle ? "Sign in with a passkey first" : "I have an account here"}
						</Button>
					</>
				) : (
					<Button hierarchy="tertiary" onClick={() => void enter.run("guest")}>
						Continue without my account
					</Button>
				)}
			</Stack>
			{enter.failed || signIn.failed || google.failed ? <Text role="alert">That did not work. Try again.</Text> : null}
		</Centered>
	);
}
