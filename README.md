# OpenRadius

A self-hosted roaming server for [Pi Roam](https://pi.dev/roam): reach your own Pis, machines and dev servers from your
other devices, through a relay you run yourself.

> **Status: early development. Nothing works yet.** See [docs/PLAN.md](docs/PLAN.md).

OpenRadius is an independent, unofficial project. It is not affiliated with or endorsed by Earendil Inc., which makes
Pi, Pi Roam and Radius. It implements the parts of Radius's protocol that the open-source Pi clients speak.

## What it will do

- **Sign-in** for Pis, machines and people
- **Directory** of your Pis and machines, with their online status
- **Relay** so a Pi opens in a browser, on a phone and in the Pi Roam desktop app
- **Machines** added with one command, without SSH access
- **Dev server links**, private or public
- **Invites** for people with or without an account

Later, maybe: MCP tools, web search, artifacts and backup ([roadmap](docs/ROADMAP.md)).

Not planned: models and inference, billing.

## Good to know

- Pi Roam connects to another gateway through its `PI_ROAM_RADIUS_GATEWAY` setting. No DNS tricks are needed.
- The server needs a publicly trusted TLS certificate, including a wildcard one. It can still be reachable only on a
  private network, with certificates issued through a DNS challenge.
- Whoever controls this server can reach every Pi connected to it. Treat it like an SSH bastion.

## License

[MIT](LICENSE)
