// Sign-ins of Pis and machines while a person decides: by browser (an authorization code, RFC 6749 with PKCE), by device
// code (RFC 8628), and by an enrollment code, which a person makes beforehand and a machine redeems. Nothing here
// outlives a restart: a sign-in under way is started again.

import { createHash } from "node:crypto";
import { Context, Effect, Layer } from "effect";
import { Refusal } from "../../platform/api.ts";
import { ExpiringMap } from "../../platform/limits.ts";
import { newSecret, newUserCode, normalUserCode, randomHex } from "../../platform/random.ts";
import { Settings } from "../../platform/settings.ts";
import { Directory, type ServerRow, serverName } from "../directory/index.ts";
import { type Client, clientOf, isLoopbackRedirect, scopeFor, type TokenSet, Tokens } from "../tokens/index.ts";

/** What a Pi asks of the browser sign-in page. */
export type AuthorizationRequest = {
	readonly responseType: string;
	readonly clientId: string;
	readonly redirectUri: string;
	readonly scope: string;
	readonly state: string;
	readonly challenge: string;
	readonly challengeMethod: string;
};

type Code = {
	readonly client: Client;
	readonly person: string;
	readonly redirectUri: string;
	readonly challenge: string;
	readonly scope: string;
};

type Device = {
	readonly client: Client;
	readonly scope: string;
	readonly userCode: string;
	/** Where the request came from: the person compares it. */
	readonly address: string;
	readonly startedAt: number;
	/** The id a machine wants (none: a Pi's sign-in). */
	readonly server: string | undefined;
	decision:
		| { readonly kind: "none" }
		| { readonly kind: "denied" }
		| { readonly kind: "approved"; readonly person: string };
	polledAt: number;
};

/** A device sign-in as the approval page shows it. */
export type DeviceRequest = Pick<Device, "address" | "startedAt"> & { readonly kind: Client["kind"] };

/** A person's leave for one new machine. */
type Enrollment = {
	/** Its end: also of one put back after a try that failed. */
	readonly until: number;
	readonly person: string;
	readonly grant: string | undefined;
	readonly name: string | undefined;
};

/** What a sign-in answers: tokens, and for a machine what it is here. */
export type Connected = TokenSet & { readonly machine?: ServerRow };

const CODE_MS = 60_000;
const ENROLLMENT_MS = 60 * 60_000;
const DEVICE_MS = 10 * 60_000;
const POLL_S = 3;

const SERVER_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Upstream's installers of the machine agent: they take any gateway. */
const INSTALL_SH = "https://pi.dev/roam/install.sh";
const INSTALL_PS1 = "https://radius.earendil.com/pi-env/install.ps1";

type SignInsShape = {
	/** Whether `request` can be granted: what the page asks before it shows it. */
	readonly check: (request: AuthorizationRequest) => boolean;
	/** `person` decided `request`: where the browser goes next. */
	readonly decide: (request: AuthorizationRequest, person: string, approve: boolean) => string | undefined;
	readonly redeemCode: (
		code: string,
		client: string,
		redirectUri: string,
		verifier: string,
	) => Effect.Effect<TokenSet, Refusal>;
	readonly startDevice: (
		client: string,
		scope: string,
		address: string,
		server: string | undefined,
	) => Effect.Effect<
		{
			readonly deviceCode: string;
			readonly userCode: string;
			readonly uri: string;
			readonly expiresIn: number;
			readonly interval: number;
		},
		Refusal
	>;
	readonly device: (typed: string) => DeviceRequest | undefined;
	readonly decideDevice: (typed: string, person: string, approve: boolean) => boolean;
	readonly redeemDevice: (deviceCode: string, client: string) => Effect.Effect<Connected, Refusal>;
	/**
	 * A code that connects one machine as `person`'s, with the commands that install its agent. One a Pi asked for is
	 * good while the Pi's `grant` stands.
	 */
	readonly enroll: (
		person: string,
		name?: string,
		grant?: string,
	) => {
		readonly code: string;
		readonly expiresAt: number;
		readonly sh: string;
		readonly ps1: string;
	};
	readonly redeemEnrollment: (code: string, server: string, name?: string) => Effect.Effect<Connected, Refusal>;
};

const refuse = (error: string) => new Refusal({ status: 400, error });

export class SignIns extends Context.Service<SignIns, SignInsShape>()("openradius/tokens/SignIns") {
	static readonly layer = Layer.effect(
		SignIns,
		Effect.gen(function* () {
			const { shell, gateway } = yield* Settings;
			const tokens = yield* Tokens;
			const directory = yield* Directory;
			const codes = new ExpiringMap<Code>(CODE_MS);
			const devices = new ExpiringMap<Device>(DEVICE_MS, 1_000);
			const enrollments = new ExpiringMap<Enrollment>(ENROLLMENT_MS, 1_000);

			/** Registers machine `id` as `person`'s, with tokens for it alone. */
			const connectMachine = (
				person: string,
				id: string,
				scope: string,
				name: string | undefined,
			): Effect.Effect<Connected, Refusal> => {
				const client = clientOf("pi-env")!;
				if (!SERVER_ID.test(id)) return Effect.fail(refuse("invalid_request"));
				if (directory.byId(id) !== undefined) return Effect.fail(refuse("server_id_claimed"));
				const { grant, ...issued } = tokens.issue(client, person, scope, id);
				const machine = directory.arrive({ id, kind: "env", person, grant, name });
				if (typeof machine === "string") {
					tokens.revoke(grant);
					return Effect.fail(refuse(machine));
				}
				return Effect.succeed({ ...issued, machine });
			};

			const granted = (request: AuthorizationRequest) => {
				const client = clientOf(request.clientId);
				const scope = client && scopeFor(client, request.scope);
				const fits =
					// A machine names itself as it signs in, by a code: this way it would get tokens good for any machine.
					client?.kind === "pi" &&
					request.responseType === "code" &&
					request.challengeMethod === "S256" &&
					/^[\w-]{43}$/.test(request.challenge) &&
					request.state.length <= 512 &&
					isLoopbackRedirect(request.redirectUri);
				return fits && client !== undefined && scope !== undefined ? { client, scope } : undefined;
			};
			const waiting = (typed: string) => {
				const userCode = normalUserCode(typed);
				const found = devices.find((device) => device.userCode === userCode);
				return found?.decision.kind === "none" ? found : undefined;
			};

			return SignIns.of({
				check: (request) => granted(request) !== undefined,
				decide: (request, person, approve) => {
					const allowed = granted(request);
					if (allowed === undefined) return undefined;
					const back = new URL(request.redirectUri);
					back.searchParams.set("state", request.state);
					if (!approve) {
						back.searchParams.set("error", "access_denied");
						return back.href;
					}
					const code = newSecret();
					const { redirectUri, challenge } = request;
					codes.set(code, { ...allowed, person, redirectUri, challenge });
					back.searchParams.set("code", code);
					return back.href;
				},
				redeemCode: Effect.fnUntraced(function* (code, client, redirectUri, verifier) {
					const held = codes.take(code);
					const challenge = createHash("sha256").update(verifier).digest("base64url");
					if (
						held === undefined ||
						held.client.id !== client ||
						held.redirectUri !== redirectUri ||
						held.challenge !== challenge
					) {
						return yield* refuse("invalid_grant");
					}
					return tokens.issue(held.client, held.person, held.scope);
				}),
				startDevice: Effect.fnUntraced(function* (clientId, asked, address, server) {
					const client = clientOf(clientId);
					if (client === undefined) return yield* refuse("invalid_client");
					const scope = scopeFor(client, asked);
					if (scope === undefined) return yield* refuse("invalid_scope");
					if (client.kind === "machine" && !SERVER_ID.test(server ?? "")) return yield* refuse("invalid_request");
					if (server !== undefined && directory.byId(server) !== undefined) return yield* refuse("server_id_claimed");
					// Anyone may start one: a flood is refused, instead of pushing out those that people are approving.
					if (!devices.hasRoom()) return yield* new Refusal({ status: 429, error: "rate_limited", retryAfter: 60 });
					const deviceCode = newSecret();
					const userCode = newUserCode();
					devices.set(deviceCode, {
						client,
						scope,
						userCode,
						address,
						startedAt: Date.now(),
						server: client.kind === "machine" ? server : undefined,
						decision: { kind: "none" },
						polledAt: 0,
					});
					return { deviceCode, userCode, uri: `${shell}/device`, expiresIn: DEVICE_MS / 1000, interval: POLL_S };
				}),
				device: (typed) => {
					const found = waiting(typed);
					return found && { kind: found.client.kind, address: found.address, startedAt: found.startedAt };
				},
				decideDevice: (typed, person, approve) => {
					const found = waiting(typed);
					if (found === undefined) return false;
					found.decision = approve ? { kind: "approved", person } : { kind: "denied" };
					return true;
				},
				redeemDevice: Effect.fnUntraced(function* (deviceCode, client) {
					const found = devices.get(deviceCode);
					if (found === undefined) return yield* refuse("expired_token");
					if (found.client.id !== client) return yield* refuse("invalid_grant");
					const now = Date.now();
					const early = now - found.polledAt < (POLL_S - 1) * 1000;
					found.polledAt = now;
					switch (found.decision.kind) {
						case "none":
							return yield* refuse(early ? "slow_down" : "authorization_pending");
						case "denied":
							devices.take(deviceCode);
							return yield* refuse("access_denied");
						case "approved":
							devices.take(deviceCode);
							if (found.server !== undefined) {
								return yield* connectMachine(found.decision.person, found.server, found.scope, undefined);
							}
							return tokens.issue(found.client, found.decision.person, found.scope);
					}
				}),
				enroll: (person, name, grant) => {
					const code = randomHex(16);
					enrollments.set(code, {
						until: Date.now() + ENROLLMENT_MS,
						person,
						grant,
						name: name === undefined ? undefined : serverName(name),
					});
					return {
						code,
						expiresAt: Date.now() + ENROLLMENT_MS,
						sh: `curl -fsSL ${INSTALL_SH} | PI_ENV_CODE=${code} sh -s -- --machine --gateway ${gateway}`,
						ps1: `& ([scriptblock]::Create((irm ${INSTALL_PS1}))) -Gateway ${gateway} -Code ${code}`,
					};
				},
				redeemEnrollment: Effect.fnUntraced(function* (code, server, name) {
					const enrollment = enrollments.take(code);
					if (enrollment === undefined || enrollment.until < Date.now()) return yield* refuse("invalid_grant");
					// A Pi that was signed out leaves no way in behind.
					const { person, grant } = enrollment;
					if (grant !== undefined && !tokens.stands(grant)) return yield* refuse("invalid_grant");
					const given = name === undefined ? undefined : serverName(name);
					// The code is good for another try when the machine's id is taken.
					return yield* connectMachine(person, server, "host offline_access", given ?? enrollment.name).pipe(
						Effect.tapError(() => Effect.sync(() => enrollments.set(code, enrollment))),
					);
				}),
			});
		}),
	);
}
