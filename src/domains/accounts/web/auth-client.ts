// Better Auth's browser client: passkeys, one-time links, signing out.

import { passkeyClient } from "@better-auth/passkey/client";
import type { BetterAuthClientPlugin } from "better-auth/client";
import { createAuthClient } from "better-auth/react";
import type { NOT_LISTED } from "../auth.ts";
import type { signInLink } from "../sign-in-link.ts";

const signInLinkClient = {
	id: "sign-in-link",
	$InferServerPlugin: {} as ReturnType<typeof signInLink>,
} satisfies BetterAuthClientPlugin;

export const authClient = createAuthClient({ basePath: "/api/auth", plugins: [passkeyClient(), signInLinkClient] });

/** Adds a passkey of this device to the signed-in person; why not, when it didn't. */
export async function addPasskey(name: string): Promise<string | undefined> {
	const { error } = await authClient.passkey.addPasskey({ name });
	return error ? (error.message ?? "The passkey was not added.") : undefined;
}

/** What a person would call this device in a list of passkeys. */
export function deviceName(): string {
	const agent = navigator.userAgent;
	if (/iPhone/.test(agent)) return "iPhone";
	// An iPad says it is a Mac, but no Mac has a touch screen.
	if (/iPad/.test(agent) || (/Mac/.test(agent) && navigator.maxTouchPoints > 1)) return "iPad";
	if (/Mac/.test(agent)) return "Mac";
	if (/Android/.test(agent)) return "Android";
	if (/Windows/.test(agent)) return "Windows";
	return "This device";
}

/** Whether this server signs people in with Google: its page says so. */
export const hasGoogle = document.querySelector('meta[name="openradius-google"]') !== null;

/** Leaves for Google, and comes back to where the page is now. Why not, when it didn't. */
export async function signInWithGoogle(): Promise<string | undefined> {
	const { pathname, search } = location;
	const here = new URLSearchParams(search);
	here.delete("error");
	const callbackURL = `${location.origin}${pathname}${here.size === 0 ? "" : `?${here}`}`;
	const { error } = await authClient.signIn.social({ provider: "google", callbackURL, errorCallbackURL: callbackURL });
	return error ? (error.message ?? "That did not work. Try again.") : undefined;
}

/** What went wrong at Google or on the way back, if this page was opened because of it. */
export function googleProblem(): string | undefined {
	const error = new URLSearchParams(location.search).get("error");
	if (error === null) return undefined;
	if (error === ("not_listed" satisfies typeof NOT_LISTED)) return "That Google account may not sign in here.";
	return error === "access_denied" ? undefined : "Signing in with Google did not work. Try again.";
}
