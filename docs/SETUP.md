# Setting up OpenRadius

For one person or a household, on a computer that is always on.

## What you need

- A computer with [Node](https://nodejs.org) 26.15.1 or later, on Linux or macOS.
- A domain of your own, with DNS at a provider that Caddy or your proxy has a module for.
- Your devices must reach that computer: over your home network, a private network (VPN), or the internet. A private
  network is enough. Public dev server links and invites then work only for people on it.

Whoever controls this server can open every Pi connected to it. Read [SECURITY.md](SECURITY.md) first.

## 1. Names

Three names point to the computer:

| Name | For |
|---|---|
| `radius.example.com` | Pis and machines |
| `app.example.com` | You, in a browser |
| `*.tun.example.com` | One address for each Pi, and for each dev server link |

They may also lie side by side: `app.example.com`, `radius.example.com` and `*.example.com`. One certificate for
`*.example.com` covers that. A wildcard in DNS doesn't touch names that have a record of their own.

All three must be under the same domain, or Safari doesn't sign you in to a Pi's page. They must be names of your own:
not under a domain whose other names belong to strangers, such as `duckdns.org`.

## 2. The server

```sh
git clone https://github.com/dontpanicv/openradius /opt/openradius
cd /opt/openradius
npm ci
npm run build
cp .env.example .env   # then put your names in it
npm start
```

It listens on `127.0.0.1:8787` and keeps its database in `data/`.

To keep it running, use one of these. Each says at its top where it goes:

- Linux: [`deploy/openradius.service`](../deploy/openradius.service)
- macOS: [`deploy/com.example.openradius.plist`](../deploy/com.example.openradius.plist)

## 3. The proxy

[`deploy/Caddyfile`](../deploy/Caddyfile) is all Caddy needs. The wildcard certificate comes by a DNS challenge, so Caddy
must include your DNS provider's module, and the computer doesn't have to be reachable from the internet.

With another proxy:

- Pass the `Host` header on unchanged, and WebSockets.
- Append the visitor's address to `X-Forwarded-For`. Attempts at codes and links are limited by address.
- Don't buffer answers, and allow idle connections for at least two minutes.
- Run it on the same computer as OpenRadius. Only a proxy there is believed about the visitor's address.
- Leave access logs off, or leave paths and queries out: some addresses hold secrets.

### Through a Cloudflare tunnel

A tunnel makes the server reachable from the internet without an open port, instead of a proxy of your own. Use names side by
side (step 1): Cloudflare's free certificate covers one level. Give the three names one ingress rule each, all to
`http://127.0.0.1:8787`, with proxied `CNAME` records to the tunnel.

- Cloudflare ends the encryption, so it could read everything that passes, as whoever runs your proxy can.
- One request carries up to 100 MB on the free plan. A larger upload, or part of a Pi's backup, is refused.
- Turn off features of the zone that change pages, such as Email Address Obfuscation and Rocket Loader.
- OpenRadius forbids Cloudflare's cache to keep anything it answers.

## 4. Your account

### With Google

Put a Google client and the addresses of those who may have an account in `.env`:

```sh
OPENRADIUS_GOOGLE_CLIENT_ID=….apps.googleusercontent.com
OPENRADIUS_GOOGLE_CLIENT_SECRET=…
OPENRADIUS_GOOGLE_EMAILS=you@example.com,partner@example.com
```

The client is a web application in the [Google Cloud console](https://console.cloud.google.com/auth/clients), with the
redirect address `https://app.example.com/api/auth/callback/google`.

The first address is the owner's. Nobody else gets an account, not by a link either. An address you take off the list can't
sign in with Google again; to end what it has open, remove the person under **People** too. Set this up before you make an
account by link: Google doesn't take that one over.

Invite links of a Pi still let people into that Pi without an account.

### With a passkey

```sh
npm run link
```

Open the link it prints and add a passkey. The same command signs you in on another device, or when you lost your
passkeys. Add people under **People**.

## 5. Your Pis

Each Pi has to be told about this server, by two variables in the environment it starts in:

```sh
export PI_ROAM_RADIUS_GATEWAY=https://radius.example.com
export PI_ROAM_RADIUS_SHELL=https://app.example.com
```

- **The Mac app** starts its Pi with what your login shell sets: put them in `~/.zprofile`, then quit and open the app.
  The Pi has to start anew, too. The app itself takes the address from its Pi.
- **A Pi you start yourself**: set them where you start it, for example in its service file.

Then sign in to Radius in the Pi, as usual: it goes to your server. A Pi that was signed in to another Radius signs in
again.

Machines are added in the web app or in a Pi, with the command it shows.

## Web search for agents (optional)

Agents get a search tool when this server has a [SearXNG](https://docs.searxng.org) to ask. Run one, for example with
Docker, on an address only this computer reaches. In its `settings.yml`, allow the format this server reads:

```yaml
search:
  formats: [html, json]
```

Then set `OPENRADIUS_SEARXNG=http://127.0.0.1:8888` in `.env` and restart. What agents search for goes from your address to
the search engines SearXNG asks.

## Backing up your Pis (optional)

Your Pis can back up their sessions here, and a new Pi can be made from that. Pi Roam 1.11 doesn't offer it in its settings
yet, but takes it from the Pi's `pi.json` (`pi-roam paths` says where it is):

```json
{
  "kinds": {
    "pi.backup.backup": {
      "value": {
        "enabled": true,
        "target": { "type": "radius", "settings": { "organization": "org_…" } }
      }
    }
  }
}
```

Your organization is the part after `/pi/` in the address of an open Pi. Restart the Pi, and look for **Backups** in the
web app. **Save the Pi's recovery key**, which it shows in its settings: without it, a new Pi has to sign in to every service
again.

To make a new Pi from it, on the new computer, with the two variables from step 5 set:

```sh
pi-roam restore --radius
```

A backup on the computer the Pi runs on is lost with it. `OPENRADIUS_BACKUPS` in `.env` names another folder, on another disk
for example.

## Backup and restore of this server

```sh
npm run backup -- /somewhere/safe/openradius-$(date +%F).sqlite
```

It is safe while the server runs. The copy holds sign-ins, so keep it as safe as the server. It doesn't hold your
Pis' backups, which are files in `data/backups`: copy that folder too. Back up `.env` as well.

To restore: stop the server, delete the `openradius.sqlite*` files in `data/`, copy the backup there as `openradius.sqlite`, and start the
server. Then:

- People, passkeys, names and invited guests are back as they were at the backup.
- **Pis and machines sign in again** if the backup is older than about an hour, since their sign-ins change that often.
- **Anything you removed after the backup is back.** Check the list of people, Pis and machines.

## Updating

```sh
npm run backup -- /somewhere/safe/before-update.sqlite
git pull
npm ci
npm run build
```

Then restart the service. The database is brought up to date at the start. An older version can't be counted on to read a
newer database: to go back, restore the backup with the older version.

Pi Roam updates often. The newest one is tested against this server every week, and an
[issue](https://github.com/dontpanicv/openradius/issues) is opened when something fails.

## When something doesn't work

| What you see | What to check |
|---|---|
| The Pi says it can't reach Radius | Open `https://radius.example.com/v1/oauth` from the Pi's computer. It should answer with JSON, without a certificate warning. |
| A Pi's page stays empty in Safari | The three names must share a domain (step 1). |
| A Pi is listed but offline | Is it running? It reconnects by itself within a minute. |
| Everyone is refused after a few attempts | The proxy doesn't pass `X-Forwarded-For`, so all visitors count as one. |
