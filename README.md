# OpenRadius

A self-hosted roaming server for [Pi Roam](https://pi.dev/roam): reach your own Pis, machines and dev servers from your
other devices, through a relay you run yourself.

> **Status: early development.** Everything in the list below works in automated tests with real Pis, machines and
> browsers. It has not been in daily use yet. To run it yourself, see [docs/SETUP.md](docs/SETUP.md).

OpenRadius is an independent, unofficial project. It is not affiliated with or endorsed by Earendil Inc., which makes
Pi, Pi Roam and Radius. It implements the parts of Radius's protocol that the open-source Pi clients speak.

## What it does

- **Sign-in** for Pis, machines and people, with passkeys or Google
- **Directory** of your Pis and machines, with their online status
- **Relay** so a Pi opens in a browser, on a phone and in the Pi Roam desktop app
- **Machines** added with one command, without SSH access
- **Dev server links**, private or public
- **Invites** for people with or without an account
- **Tools for agents**: the directory, and web search through a SearXNG of yours
- **Artifacts**: pages that agents publish, for you, for everyone on your server, or for anyone with the link
- **Backups** of your Pis, and a new Pi made from one

What could come next is in the [roadmap](docs/ROADMAP.md).

Not planned: models and inference, billing.

## Try it on your computer

With Node 26.15.1 or later and Chrome:

```sh
npm ci
npm run try
```

It starts the server and a throwaway Pi, and prints what to open. Everything is in temporary folders and goes when you
press Ctrl+C. A Pi that already runs on the computer is not touched.

## Good to know

- Pi Roam connects to another gateway through its `PI_ROAM_RADIUS_GATEWAY` setting. No DNS tricks are needed.
- The server needs a publicly trusted TLS certificate, including a wildcard one. It can still be reachable only on a
  private network, with certificates issued through a DNS challenge.
- Whoever controls this server can reach every Pi connected to it. Treat it like an SSH bastion. See
  [docs/SECURITY.md](docs/SECURITY.md).

## License

[MIT](LICENSE)
