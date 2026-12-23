// The gateway's OAuth endpoints, as pi-ai's Radius sign-in and pi-env call them, and the codes that enroll machines.

import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest } from "effect/http";
import { answered, attemptKey, formBody, json, jsonBody, Refusal } from "../../platform/api.ts";
import { AttemptLimit } from "../../platform/limits.ts";
import { Settings } from "../../platform/settings.ts";
import { Accounts, ADDRESS_HEADER } from "../accounts/index.ts";
import { originOf } from "../relay/index.ts";
import { authenticated, Tokens } from "../tokens/index.ts";
import { type Connected, SignIns } from "./sign-ins.ts";

const text = (max: number) => Schema.String.check(Schema.isMaxLength(max));

const ClientId = Schema.Literals(["pi-gateway", "pi-env"]);

const DeviceForm = Schema.Struct({ client_id: text(64), scope: text(256), server_id: Schema.optional(text(64)) });

const TokenForm = Schema.Struct({
	grant_type: text(128),
	client_id: ClientId,
	code: Schema.optional(text(256)),
	redirect_uri: Schema.optional(text(2048)),
	code_verifier: Schema.optional(text(256)),
	device_code: Schema.optional(text(256)),
	refresh_token: Schema.optional(text(256)),
	server_id: Schema.optional(text(64)),
	name: Schema.optional(text(256)),
});

const RevokeForm = Schema.Struct({ client_id: ClientId, token: text(256) });

const EnrollmentBody = Schema.Struct({ name: Schema.optional(text(256)) });

const ENROLLMENT_GRANT = "urn:radius:params:oauth:grant-type:enrollment_code";

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

/** Refuses a caller with too many attempts. */
const limited = (limit: AttemptLimit) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const retryAfter = limit.take(attemptKey(request.headers[ADDRESS_HEADER] ?? ""));
		if (retryAfter > 0) return yield* new Refusal({ status: 429, error: "rate_limited", retryAfter });
	});

export const connectingRoutes = Layer.unwrap(
	Effect.gen(function* () {
		const settings = yield* Settings;
		const { organization } = yield* Accounts;
		const signIns = yield* SignIns;
		const tokens = yield* Tokens;
		const deviceLimit = new AttemptLimit(30, 10 * 60_000);
		const enrollLimit = new AttemptLimit(30, 10 * 60_000);
		const tokenLimit = new AttemptLimit(300, 60_000);

		const answer = ({ access, refresh, expiresIn, scope, machine }: Connected) =>
			json({
				access_token: access,
				refresh_token: refresh,
				expires_in: expiresIn,
				scope,
				token_type: "Bearer",
				...(machine === undefined
					? {}
					: {
							server_id: machine.id,
							organization_id: organization.id,
							principal_id: machine.userId,
							public_origin: originOf(settings, machine.label),
						}),
			});

		const token = Effect.gen(function* () {
			yield* limited(tokenLimit);
			const form = yield* formBody(TokenForm);
			switch (form.grant_type) {
				case "authorization_code": {
					const { code = "", redirect_uri = "", code_verifier = "" } = form;
					return answer(yield* signIns.redeemCode(code, form.client_id, redirect_uri, code_verifier));
				}
				case DEVICE_GRANT:
					return answer(yield* signIns.redeemDevice(form.device_code ?? "", form.client_id));
				case ENROLLMENT_GRANT:
					if (form.client_id !== "pi-env") return yield* new Refusal({ status: 400, error: "invalid_client" });
					return answer(yield* signIns.redeemEnrollment(form.code ?? "", form.server_id ?? "", form.name));
				case "refresh_token": {
					const refreshed = tokens.refresh(form.client_id, form.refresh_token ?? "");
					if (refreshed === undefined) return yield* new Refusal({ status: 400, error: "invalid_grant" });
					return answer(refreshed);
				}
				default:
					return yield* new Refusal({ status: 400, error: "unsupported_grant_type" });
			}
		});

		const device = Effect.gen(function* () {
			yield* limited(deviceLimit);
			const form = yield* formBody(DeviceForm);
			const request = yield* HttpServerRequest.HttpServerRequest;
			const started = yield* signIns.startDevice(
				form.client_id,
				form.scope,
				request.headers[ADDRESS_HEADER] ?? "",
				form.server_id,
			);
			return json({
				device_code: started.deviceCode,
				user_code: started.userCode,
				verification_uri: started.uri,
				expires_in: started.expiresIn,
				interval: started.interval,
			});
		});

		const revoke = Effect.gen(function* () {
			yield* limited(tokenLimit);
			const form = yield* formBody(RevokeForm);
			tokens.revokeByToken(form.client_id, form.token);
			// RFC 7009: the same answer whether or not there was such a token.
			return json({});
		});

		const enroll = Effect.gen(function* () {
			const { person, grant } = yield* authenticated;
			const retryAfter = enrollLimit.take(grant);
			if (retryAfter > 0) return yield* new Refusal({ status: 429, error: "rate_limited", retryAfter });
			const { name } = yield* jsonBody(EnrollmentBody);
			const { code, expiresAt, sh, ps1 } = signIns.enroll(person, name, grant);
			const expires = new Date(expiresAt).toISOString();
			return json({ code, expires_at: expires, gateway: settings.gateway, install: { sh, ps1 } }, 201);
		});

		return Layer.mergeAll(
			HttpRouter.add("POST", "/v1/pi/servers/enrollments", answered(enroll)),
			HttpRouter.add("GET", "/v1/oauth", json({ authorizationEndpoint: `${settings.shell}/authorize` })),
			HttpRouter.add("POST", "/v1/oauth/device", answered(device)),
			HttpRouter.add("POST", "/v1/oauth/token", answered(token)),
			HttpRouter.add("POST", "/v1/oauth/revoke", answered(revoke)),
		);
	}),
);
