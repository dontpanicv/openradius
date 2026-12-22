// The gateway's OAuth endpoints, as pi-ai's Radius sign-in and pi-env call them, and the bearer check every other API
// route starts with.

import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest } from "effect/http";
import { answered, formBody, json, Refusal } from "../../platform/api.ts";
import { AttemptLimit } from "../../platform/limits.ts";
import { Settings } from "../../platform/settings.ts";
import { ADDRESS_HEADER } from "../accounts/index.ts";
import { SignIns } from "./sign-ins.ts";
import { type Bearer, type TokenSet, Tokens } from "./tokens.ts";

const text = (max: number) => Schema.String.check(Schema.isMaxLength(max));

const DeviceForm = Schema.Struct({ client_id: text(64), scope: text(256) });

const TokenForm = Schema.Struct({
	grant_type: text(128),
	client_id: text(64),
	code: Schema.optional(text(256)),
	redirect_uri: Schema.optional(text(2048)),
	code_verifier: Schema.optional(text(256)),
	device_code: Schema.optional(text(256)),
	refresh_token: Schema.optional(text(256)),
});

const RevokeForm = Schema.Struct({ client_id: text(64), token: text(256) });

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

/** The request's bearer, or a 401. */
export const authenticated: Effect.Effect<Bearer, Refusal, Tokens | HttpServerRequest.HttpServerRequest> = Effect.gen(
	function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const tokens = yield* Tokens;
		const bearer = bearerIn(request.headers.authorization, tokens);
		return bearer ?? (yield* new Refusal({ status: 401, error: "invalid_token" }));
	},
);

/** Whom the `Authorization` header `value` stands for. */
export function bearerIn(value: string | undefined, tokens: Tokens["Service"]): Bearer | undefined {
	const token = /^Bearer ([\w-]{1,256})$/i.exec(value ?? "")?.[1];
	return token === undefined ? undefined : tokens.bearer(token);
}

function answer({ access, refresh, expiresIn, scope }: TokenSet) {
	return json({ access_token: access, refresh_token: refresh, expires_in: expiresIn, scope, token_type: "Bearer" });
}

/** Refuses a caller with too many attempts. */
const limited = (limit: AttemptLimit) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const retryAfter = limit.take(request.headers[ADDRESS_HEADER] ?? "");
		if (retryAfter > 0) return yield* new Refusal({ status: 429, error: "rate_limited", retryAfter });
	});

export const tokenRoutes = Layer.unwrap(
	Effect.gen(function* () {
		const { shell } = yield* Settings;
		const signIns = yield* SignIns;
		const tokens = yield* Tokens;
		const deviceLimit = new AttemptLimit(30, 10 * 60_000);
		const tokenLimit = new AttemptLimit(300, 60_000);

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
			const started = yield* signIns.startDevice(form.client_id, form.scope, request.headers[ADDRESS_HEADER] ?? "");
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

		return Layer.mergeAll(
			HttpRouter.add("GET", "/v1/oauth", json({ authorizationEndpoint: `${shell}/authorize` })),
			HttpRouter.add("POST", "/v1/oauth/device", answered(device)),
			HttpRouter.add("POST", "/v1/oauth/token", answered(token)),
			HttpRouter.add("POST", "/v1/oauth/revoke", answered(revoke)),
		);
	}),
);
