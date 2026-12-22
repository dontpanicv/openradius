// One-time sign-in links, as a Better Auth plugin. The first one makes the owner's account; later ones make another
// person's, or sign a person in on another device, where they add a passkey. The token travels in the link's fragment, so it reaches no log, and
// opening the link uses nothing up: only the page's post does.

import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import * as z from "zod";
import { hashOf } from "../../platform/random.ts";

/** What the identifiers of links start with. */
export const LINK_PREFIX = "sign-in-link:";

/** How a link's token is stored: as the hash, under Better Auth's `verification` table. */
export function linkIdentifier(token: string): string {
	return LINK_PREFIX + hashOf(token);
}

/** A link's value when it makes an account instead of signing someone in. */
export type NewAccount = "new-owner" | "new-member";

const isNew = (value: string): value is NewAccount => value === "new-owner" || value === "new-member";

export type SignInLinkOptions = {
	/** Makes an account named `name`; its id, `undefined` when a second owner is asked for. */
	readonly makeAccount: (kind: NewAccount, name: string) => string | undefined;
};

const Body = z.object({ token: z.string().max(128), name: z.string().trim().min(1).max(100).optional() });

export const signInLink = ({ makeAccount }: SignInLinkOptions) =>
	({
		id: "sign-in-link",
		endpoints: {
			/** What a link does, without using it up. */
			checkSignInLink: createAuthEndpoint("/sign-in-link/check", { method: "POST", body: Body }, async (ctx) => {
				const found = await ctx.context.internalAdapter.findVerificationValue(linkIdentifier(ctx.body.token));
				if (!found || found.expiresAt < new Date()) throw gone();
				return ctx.json({ kind: isNew(found.value) ? found.value : ("sign-in" as const) });
			}),
			/** Uses a link up and signs its person in. */
			redeemSignInLink: createAuthEndpoint("/sign-in-link/redeem", { method: "POST", body: Body }, async (ctx) => {
				const { token, name } = ctx.body;
				const { internalAdapter } = ctx.context;
				const found = await internalAdapter.findVerificationValue(linkIdentifier(token));
				if (found && isNew(found.value) && name === undefined) throw new APIError("BAD_REQUEST");
				const taken = await internalAdapter.consumeVerificationValue(linkIdentifier(token));
				if (!taken || taken.expiresAt < new Date()) throw gone();
				const id = isNew(taken.value) ? makeAccount(taken.value, name ?? "") : taken.value;
				const user = id === undefined ? null : await internalAdapter.findUserById(id);
				if (!user) throw gone();
				const session = await internalAdapter.createSession(user.id);
				await setSessionCookie(ctx, { session, user });
				return ctx.json({ signedIn: true });
			}),
		},
		rateLimit: [{ pathMatcher: (path) => path.startsWith("/sign-in-link/"), window: 60, max: 20 }],
	}) satisfies BetterAuthPlugin;

function gone(): APIError {
	return new APIError("NOT_FOUND", { message: "This link was used or has expired." });
}
