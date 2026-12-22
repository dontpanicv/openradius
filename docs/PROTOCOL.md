# Protocol notes

What the open-source clients call, as a map into upstream code. This is an inventory, not a full specification: read the
source named for each part. Paths are in `earendil-works/pi` at `0e3a2b51a152dfcd348be1abfb057ecfe44f9ac8`.

## Where to read

| Topic | Source |
|---|---|
| Sharing, invites, principals, wire contract | `apps/roam/docs/radius-sharing.md` |
| Host protocol v6 messages and frames | `apps/roam/plugins/radius/remote-protocol.ts` |
| Host link, channels, forwards | `apps/roam/plugins/radius/remote*.ts`, `relay-origins.ts` |
| Directory, enrollment, grants | `apps/roam/plugins/radius/radius-api.ts` |
| Pi sign-in | `packages/ai/src/auth/oauth/radius.ts`, `apps/roam/plugins/radius/identity.ts` |
| Machine agent, host protocol v5, forwards | `packages/env/docs/agent.md`, `packages/env/daemon/src/agent/` |
| Desktop app | `apps/roam-mac/PiKit/Sources/Pi/Radius*.swift`, `ViewCookie.swift` |
| Fake servers used by upstream tests | `apps/roam/test/radius-stand-in.ts`, `apps/roam/plugins/radius/test/fake-relay.ts`, `apps/roam/plugins/radius/test/radius.ts`, `packages/env/test/fixtures/agent-relay.ts` |

## Gateway

| Request | Used for |
|---|---|
| `GET /v1/oauth` | OAuth discovery |
| `POST /v1/oauth/device`, `/v1/oauth/token`, `/v1/oauth/revoke` | Device code, tokens (including enrollment codes), revoking |
| `GET /v1/context` | Who a token belongs to |
| `GET /v1/organizations/{org}/members/{id}` and the roster and group lists | Names and people (`organization-roster.ts`) |
| `GET /v1/pi/servers?kind=pi` or `kind=env` | Pis or machines |
| `POST /v1/pi/servers/enrollments` | One-time machine code with install commands |
| `DELETE /v1/pi/servers/{org}/{server}` | Remove a machine |
| `POST /v1/pi/servers/{org}/{server}/open?path=` | Grant that opens a Pi |
| `PUT /v1/servers/{server}/access` | Access report: the whole set of users and admissions |
| `PUT /v1/servers/{server}/name` | Rename |
| `WS /v1/servers/{server}/connect` | Host link (`pi-server.host.v6`, `.v5`) or client channel (`pi-server.client.v2`) |
| `WS /v1/servers/{server}/channels/{connection}` | One WebSocket channel (`pi-server.channel.v1`) |
| `GET /v1/config` | Models; out of scope |

The host link's upgrade answer names the Pi's addresses: `x-radius-origin`, `x-radius-join-url`,
`x-radius-forward-origin` and `x-radius-public-forward-origin`.

## Tunnel origins and shell

| Address | Used for |
|---|---|
| `/__grant` | Exchange a grant for a view cookie. The desktop app expects `204` with the cookie |
| `/__join-link` | Exchange the link page's token for a join cookie |
| `/__leave` | Clear the cookie and return to the shell |
| Gateway `/pi/forward` | Where a page with an expired cookie is sent |
| Shell `/pi/{org}/{server}` | A Pi's page |
| Shell `/j/{handle}/{id}.{secret}` | Join link |

A Pi's answer to a joining channel may carry `x-radius-admit`. The relay acts on it and never passes it on.

## Open questions

- Exact `/__grant` address and status codes for each kind of caller.
- How the shell frames a Pi's page and signs it in (`apps/roam/plugins/host-bridge/spec/`).
- Which headers the relay must strip or add on tunnel requests.
- What `replace=1`, close codes and reconnect timing mean on the server's side.
