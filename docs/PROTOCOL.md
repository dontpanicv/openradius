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

## What this server answers

Found while building; checked against a real Pi 1.11, unless it says otherwise.

- **`/__grant?token=&path=`**: `302` to the path with the view cookie, `204` with it when there is no `path`, `403` for a
  token that was used, expired, is for another host or comes from another site (`Sec-Fetch-Site: cross-site`).
- **A request without a view**: a page load goes to the gateway's `/pi/forward?host=&path=` (`302`), anything else is `401`.
  In a tab, `/pi/forward` goes on to the shell. In the shell's frame it answers a page that tells the shell to open the Pi
  again. The desktop app reads `path` alone.
- **The shell's frame** opens at a grant's address. The page speaks the host bridge (`plugins/host-bridge/spec/README.md`)
  over `postMessage`. When it says `signedOut`, the shell sends the frame to `/_p4/sign-in/radius/#route=<route>`, which
  signs in whom the relay names and goes on to the route.
- **Request headers** for a Pi's page: hop-by-hop ones, cookies, client addresses and everything named `x-radius-*` or
  `x-pi-radius-*` are dropped, `x-radius-shell-origin` is added. **Answer headers**: hop-by-hop ones, `set-cookie`,
  `clear-site-data`, `alt-svc` and `x-radius-*` are dropped.
- **WebSockets**: a host never says which subprotocol its own server chose. The relay answers the browser with the first
  one offered.
- **`replace=1`** ends the connected host with 1012 "Server host replaced"; without it a second host gets `409`. A host
  whose sign-in ended is closed with 1008, and its next connect gets `401`.
- **Machines** (`pi-env`, host protocol v5) enroll with an enrollment code or by device code, naming the id they want. An
  id in use is refused with `server_id_claimed`, and the code stays good for another try. There are no re-enroll codes
  yet. A machine asks for no channel tickets: its channel sockets come with its bearer. Its registration ends with its
  sign-in, which `pi-env uninstall` revokes.
- **The install commands** are upstream's (`https://pi.dev/roam/install.sh --machine --gateway`, and a PowerShell script
  at `radius.earendil.com`): they take any gateway.
- **A Pi's channel to a machine** (`pi-server.client.v2`) is announced as a WebSocket channel with no `request` and no
  `public_origin`. `404`: no such machine of this person; `503`: it is offline.
- **Forwards** are at `fwd--<label>--<id>` for the owner alone, with a view cookie of their own, and at
  `pub--<label>--<id>` for anyone, with no principal. The host decides whether a forward exists and is public. The
  program's cookies pass, without `Domain`. Which pages may use the owner's access is in `fetch-site.ts`: pi-env's rules,
  and stricter for files another tunnel page would load.
- **Invite links** are `<shell>/j/<handle>/<token>`. The page offers to go on with an account of this server or without
  one, and leads to `/__join-link?token=&path=<join prefix><token>` on the Pi's origin, which sets a pass: an hour, for
  that prefix alone. Requests with it are the principal `joining` (a new id each) or `user` with `joining: true`. When an
  answer admits its request's id, that id becomes a guest with a cookie of 30 days, which counts while the Pi's access
  reports name it (30 seconds more before the first one that does).
- **A person given a role in a Pi** finds it in their list as soon as the Pi's report names them. Pi Roam reads the
  roster (`/v1/organizations/{org}/members`, `/groups`) at its sign-in and once a minute.
- **Invalid messages** from a host are ignored, or end their own channel. Radius ends the whole host instead.
- **The desktop app** asks its default Pi (`radius-pis`, `radius-open`), exchanges the grant without its `path` for a cookie
  (`204`), posts to `/_pi-roam/sign-in/radius/` and loads the page. When its cookie is over, it takes the redirect to
  `/pi/forward` as the Pi lost and starts again. `npm run test:mac` runs the app's own code through this.
- **Credit** goes back in parts of at least 64 KiB of the 256 KiB window.

## Tools for agents

A Pi adds the MCP server `<gateway>/mcp` (Streamable HTTP, its own bearer) while "Add Radius tools to Pi" is on. Tools here
have the names Radius gives them: `context_read`, `members_list`, `pi_servers_list`, and `tools_webSearch_run` where a
search engine is set up. `artifacts_*` publish, list, read, share and delete artifacts; their arguments are the documents
themselves, not uploads, and `artifacts_content_read` is this server's own. Only MCP
2026-07-28 is spoken: it has no sessions, and a Pi keeps a stream open by which it asks for the tools again after each
restart.

Whoever works in a Pi, guests too, works with its owner's tools.

## Backups

`/v1/servers/{device}/sync/sessions` holds a person's sessions, whichever of their Pis asks. `{device}` is the backup
device of the Pi, not its server id, and is kept with each upload. Errors are `{ error: { message, code, details } }`.

| Route | |
|---|---|
| `GET ?cursor=&limit=` | The sessions, at most 100 a page; `cursor` is 0 after the last |
| `GET /{session}`, `DELETE` | Its uploads (404: none); forgets it |
| `PUT /{session}/batches/{after}?to=[&archive=1]` | 201, or 409 `slot_taken` (`to`, `device`) or `not_head` (`head`) |
| `GET /{session}/batches/{after}`, `/snapshots/{to}` | What was uploaded, gzip |
| `GET`, `PUT /{session}/meta` | Its description |

Requests carry `pi-sync-protocol: 1`; another version is refused (409 `protocol_too_old`), since it may have other rules. No
room is 507, which a Pi tries again later.
