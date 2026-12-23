<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
    <img src="docs/assets/logo-light.svg" alt="OpenRadius" width="380">
  </picture>
</p>

<p align="center">
  <b>Reach your Pis from anywhere, through a server of your own.</b><br>
  A self-hosted relay for <a href="https://pi.dev/roam">Pi Roam</a>: your agents, machines and dev servers, in any browser and
  on your phone.
</p>

<p align="center">
  <a href="https://github.com/dontpanicv/openradius/actions/workflows/check.yml"><img src="https://github.com/dontpanicv/openradius/actions/workflows/check.yml/badge.svg" alt="Checks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-12343b" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2026.15-12343b" alt="Node 26.15 or later">
</p>

<p align="center">
  <a href="#try-it-in-a-minute">Try it</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="docs/SETUP.md">Set it up</a> ·
  <a href="docs/SECURITY.md">Security</a> ·
  <a href="docs/ROADMAP.md">Roadmap</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/app-dark.png">
  <img src="docs/assets/app-light.png" alt="Left: the list of Pis and machines on a phone. Right: a session of the Pi “studio”, opened in a browser.">
</picture>

## What it is

Pi Roam runs agents on your own computer. To reach that computer from somewhere else, it signs in to a gateway that both
sides can talk to. OpenRadius is such a gateway that you run yourself, on a small server or an old laptop in a cupboard.

Pi Roam needs no changes: two settings point a Pi at your server.

> [!NOTE]
> OpenRadius is an independent, unofficial project. It is not affiliated with or endorsed by Earendil Inc., which makes Pi,
> Pi Roam and Radius. It speaks the parts of Radius's protocol that the open-source Pi clients use.

## What you get

| | |
|---|---|
| **Your Pis, everywhere** | Open any of them in a browser, on a phone or in the Pi Roam app for Mac, live and as if you sat in front of it |
| **Machines** | Add a computer for your agents to work on with one command. No SSH, no open ports |
| **Dev server links** | Open what an agent is building, with hot reload. Private by default, public if you say so |
| **Sharing** | Invite someone into one Pi by a link, with or without an account, and take it back at once |
| **Tools for agents** | They see which Pis and machines are online, and search the web through a [SearXNG](https://docs.searxng.org) of yours |
| **Artifacts** | Agents publish pages: for you, for everyone on your server, or for anyone with the link |
| **Backups** | Your Pis keep their sessions here, and a new Pi can be made from them |
| **Sign-in** | Passkeys or Google, for the people you choose |

Not in it, on purpose: models and inference, billing, and hosting for strangers. Your Pis keep using their own model
providers.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/how-it-works-dark.svg">
  <img src="docs/assets/how-it-works-light.svg" alt="Browsers, phones and the Mac app reach OpenRadius over https. Pis, machines and dev servers connect to it outwards.">
</picture>

**Your Pi calls out.** It signs in once and keeps a WebSocket to your server open. Nothing listens for the outside on the
computer it runs on, so home routers and firewalls need no changes.

**Every Pi gets an address of its own**, such as `https://<random>.example.com`. When you open one, your browser's request
takes this way:

```mermaid
sequenceDiagram
    participant You as Your browser
    participant OR as OpenRadius
    participant Pi as Your Pi
    Pi->>OR: connects, and stays connected
    You->>OR: signs in, opens the Pi
    OR->>OR: may this person open it?
    OR->>Pi: the request, and who it is from
    Pi-->>OR: the answer, as it is made
    OR-->>You: passed on, piece by piece
    Note over You,Pi: Live parts go the same way, over WebSockets
```

**The Pi decides what someone may do; OpenRadius says truthfully who is asking.** It strips whatever a visitor claims about
themselves. When access is taken away, open pages and connections end with it.

**Nothing that passes through is stored or logged**, unless you turn on backups. A slow phone slows only its own download: data moves on only as fast as
the other side takes it.

**Pages can't reach into each other.** Each Pi, dev server and artifact has its own origin with its own cookies, and requests
between them are refused. Artifacts, which agents wrote, run in a sandbox.

## Is it safe?

Whoever controls the server can reach every Pi connected to it, and what passes is not encrypted end to end: the clients have
no such mode. Treat it like an SSH bastion.

[docs/SECURITY.md](docs/SECURITY.md) says who can do what, what is defended and how, and what isn't.

## Try it in a minute

With Node 26.15.1 or later and Chrome:

```sh
git clone https://github.com/dontpanicv/openradius
cd openradius
npm ci
npm run try
```

It starts a server and a throwaway Pi, and prints what to open. All of it is in temporary folders and gone when you press
Ctrl+C. A Pi that already runs on your computer is not touched.

## Run it for real

You need a computer that is always on, a domain, and a way in from outside: a TLS proxy such as Caddy, a Cloudflare tunnel, or
a private network. In short:

```sh
cp .env.example .env    # your three names go here
npm run build
npm start
npm run link            # prints the link that makes your account
```

Then tell each Pi about it, and sign in to Radius there as usual:

```sh
export PI_ROAM_RADIUS_GATEWAY=https://radius.example.com
export PI_ROAM_RADIUS_SHELL=https://app.example.com
```

**[The setup guide](docs/SETUP.md)** has the whole way: names and certificates, services for macOS and Linux, Google sign-in,
backups, updates and what to check when something doesn't work.

## Where it stands

Young, and in use since December 2026. Every feature is tested against the real thing: released Pi Roam servers, `pi-env`
machines, Chromium and WebKit, on every push. Once a week the newest Pi Roam runs against it, and an
[issue](https://github.com/dontpanicv/openradius/issues) opens itself when something breaks.

Pi Roam changes often, and its protocol isn't documented for others. Expect that an update of it may need one here.

## Under the hood

One Node process and one SQLite file, written in TypeScript: [Effect](https://effect.website) for the services,
[Drizzle](https://orm.drizzle.team) for the data, [Better Auth](https://better-auth.com) for people, and React with Pi Roam's
own design system for the web app.

The code is cut into domains that meet only at their front doors, and a linter holds them to it:

| `src/domains/` | |
|---|---|
| `accounts`, `tokens`, `connecting` | People, and how Pis and machines sign in |
| `directory`, `roster` | Which Pis and machines there are, and who is who |
| `relay` | The connections to them, and the bytes that pass |
| `viewing` | Who may open what: views, guests, invites |
| `artifacts`, `backups`, `search` | What agents publish, what Pis keep here, web search |

| Read | For |
|---|---|
| [SETUP.md](docs/SETUP.md) | Running it |
| [SECURITY.md](docs/SECURITY.md) | The threat model |
| [PROTOCOL.md](docs/PROTOCOL.md) | What the clients call, as found out from their code |
| [PLAN.md](docs/PLAN.md) | The design, and the reasons for it |
| [ROADMAP.md](docs/ROADMAP.md) | What was decided, and what could come next |

## Contributing

Bug reports are welcome, above all with the version of Pi Roam and what you saw. For a larger change, please open an issue
first. [AGENTS.md](AGENTS.md) has the rules of the code, for people and agents alike.

```sh
npm run check       # format, types, domain borders, design rules, secrets
npm test            # the server against scripted clients
npm run test:e2e    # against real Pis, machines and browsers
npm run brand       # draws the logo and icons again
```

Found a security problem? Please [report it privately](docs/SECURITY.md#reporting-a-problem).

## License

[MIT](LICENSE). The name in the logo is set in Niphra Sans (OFL).
