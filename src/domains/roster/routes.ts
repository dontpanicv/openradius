// The gateway's routes about people: who a bearer is, and the organization's roster, which a Pi reads every minute.
//
// A person has no email here, and Pi Roam's roster needs one: it gets an address that can't exist. Their name is what
// Pi Roam shows.

import { Effect, Layer, Schema } from "effect";
import { HttpRouter } from "effect/http";
import { answered, checked, json, Refusal } from "../../platform/api.ts";
import { Accounts, type Person } from "../accounts/index.ts";
import { authenticated } from "../tokens/index.ts";

/** Radius's built-in groups, which a Pi can share with as a whole. */
const OWNERS = { id: "@owners", name: "Owners" };
const MEMBERS = { id: "@members", name: "Members" };

const member = ({ id, name, owner }: Person) => ({
	user_id: id,
	email: `${id}@openradius.invalid`,
	display_name: name,
	role: owner ? "owner" : "member",
	groups: [{ id: owner ? OWNERS.id : MEMBERS.id }],
});

const Path = Schema.Struct({ organization: Schema.String, member: Schema.optional(Schema.String) });

export const rosterRoutes = Layer.unwrap(
	Effect.map(Accounts, ({ organization, person, people }) => {
		const context = Effect.gen(function* () {
			const bearer = yield* authenticated;
			return json({
				actor: { principal_id: bearer.person, principal_kind: "user", name: person(bearer.person)?.name },
				organization,
			});
		});

		/** The path's parts, for a member of the organization it names. */
		const inOrganization = Effect.gen(function* () {
			yield* authenticated;
			const path = yield* checked(Path, yield* HttpRouter.params);
			if (path.organization !== organization.id) return yield* new Refusal({ status: 403, error: "forbidden" });
			return path;
		});

		const oneMember = Effect.gen(function* () {
			const found = person((yield* inOrganization).member ?? "");
			if (found === undefined) return yield* new Refusal({ status: 404, error: "not_found" });
			return json({ ok: true, member: member(found) });
		});

		const members = Effect.map(inOrganization, () => json({ ok: true, members: people().map(member) }));
		const groups = Effect.map(inOrganization, () => json({ ok: true, groups: [OWNERS, MEMBERS] }));

		return Layer.mergeAll(
			HttpRouter.add("GET", "/v1/context", answered(context)),
			HttpRouter.add("GET", "/v1/organizations/:organization/members", answered(members)),
			HttpRouter.add("GET", "/v1/organizations/:organization/members/:member", answered(oneMember)),
			HttpRouter.add("GET", "/v1/organizations/:organization/groups", answered(groups)),
		);
	}),
);
