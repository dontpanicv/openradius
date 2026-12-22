// What agents may ask about people.

import { Effect, Layer, Schema } from "effect";
import { McpServer, Tool, Toolkit } from "effect/ai";
import { Accounts, type Person } from "../accounts/index.ts";
import { Caller } from "../tokens/index.ts";

const Member = Schema.Struct({
	userId: Schema.String,
	name: Schema.String,
	role: Schema.Literals(["owner", "member"]),
});

const readContext = Tool.make("context_read", {
	description: "Read whom this Pi is signed in to OpenRadius as.",
	success: Member,
	dependencies: [Caller],
}).annotate(Tool.Readonly, true);

const listMembers = Tool.make("members_list", {
	description: "List the people with an account on this OpenRadius server.",
	success: Schema.Struct({ members: Schema.Array(Member) }),
	dependencies: [Caller],
}).annotate(Tool.Readonly, true);

const toolkit = Toolkit.make(readContext, listMembers);

const member = ({ id, name, owner }: Person) => ({
	userId: id,
	name,
	role: owner ? ("owner" as const) : ("member" as const),
});

export const rosterTools = McpServer.registerToolkit(toolkit).pipe(
	Layer.effectDiscard,
	Layer.provide(
		toolkit.toLayer(
			Effect.map(Accounts, ({ person, people }) => ({
				// Someone removed while they ask is nobody any more.
				context_read: () =>
					Effect.map(Caller, ({ person: id }) => member(person(id) ?? { id, name: "", owner: false })),
				members_list: () => Effect.succeed({ members: people().map(member) }),
			})),
		),
	),
);
