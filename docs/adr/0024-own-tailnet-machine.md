# 0024. The team app's own machine on the tailnet

- Status: Accepted
- Date: 2026-12-30
- Supersedes: in [ADR 0023](0023-home-server-hosting.md), the team app's port
  published on `127.0.0.1` with Tailscale Serve on the server in front of it,
  and accepted risks 1 and 5

## Context

ADR 0023 served the team app at the home server's own name on the tailnet:
`studio` published `127.0.0.1:3100`, and the server's Tailscale Serve answered
HTTPS for it. Another project's app is reached at the same name, on port 8080.

Browsers keep cookies per host name, not per port (RFC 6265, section 8.5). If
that other app is ever served over HTTPS under the server's name, every request
to it carries Taban Studio's session cookie. A different port can't fix that; a
different host name can.

Two things were fixed beforehand: nothing here may change the server's own
Tailscale, the other app's Serve setup or port 8080, and no agent has a tailnet
to test against.

## Decision

**A `tailscale` container in the Compose project joins the tailnet as a machine
of its own,** `taban` (`TAILSCALE_HOSTNAME`), tagged `tag:taban`. Tailscale
Serve runs inside it, from `deploy/tailscale/serve.json`: HTTPS on 443 for the
machine's own name, every path passed to `http://studio.taban.internal:3000`,
Funnel off. The team app is at `https://taban.<tailnet>.ts.net`.

**Nothing publishes a port on the server.** `studio` loses its `ports:`, and
leaves `edge` for a new internal network, `front`, that only it and `tailscale`
join. `edge` is now `tailscale`'s alone: its way out to Tailscale and to the
devices it talks to. `server-up`, `server-update` and `server-restore` refuse
a stack whose Compose config publishes anything.

**The container keeps the stack's rules.** The official image, pinned by digest,
runs as uid 10005 with no capability and a read-only root. Userspace networking
needs no tun device; it also means no container has a route into the tailnet.
It keeps its state, the machine's private key and certificate included, in
`/var/lib/taban-studio/tailscale`, a folder `stack.py` makes for that uid: the
image has no folder there, so a named volume would be root's. Its health check
passes only once the machine has a tailnet address.

**It joins once, with a one-off auth key.** The key is made in the admin
console: not reusable, not ephemeral, pre-approved, tagged `tag:taban`, valid
for a day. `stack.py` saves it as a secret file for this container alone, and
`TS_AUTH_ONCE` means it is read only while the machine has never signed in.
After that the state signs it in, through reboots and restores. A tagged
machine's key doesn't expire, so it never drops off the tailnet by surprise.

**The state is not backed up.** It is a credential, and every copy is another
place to take the machine from. A new one is a new key and a minute's work.

**`server-status` checks the machine itself:** that it is signed in, under the
name `STUDIO_ORIGIN` gives, and that its Serve config is exactly the one above.
`make stack-check` can't join a tailnet, so it runs the real container without
a key or a way out, and a front door made only for the check stands in for
Serve. The real path is proven on the server, by the checklist.

## Accepted risks

1. **The team app's name and the server's are the same site.** `ts.net` is on
   the Public Suffix List, so `taban.<tailnet>.ts.net` and
   `<server>.<tailnet>.ts.net` are two hosts under one site, `<tailnet>.ts.net`.
   The session cookies are `__Host-` cookies, so they go only to `taban.…`, and
   no other host can set or replace them. But `SameSite=Lax` doesn't stop the
   other app's pages sending requests here: what stops them writing is the
   `Origin` check (ADR 0020), which refuses every write whose origin isn't
   `STUDIO_ORIGIN` exactly. It must stay.
2. **The `tailscale` container can reach the internet and the home network.** It
   must, to reach Tailscale and the devices that open the team app. It reaches
   nothing else in the stack but the team app.
3. **Its state is the machine.** Whoever copies
   `/var/lib/taban-studio/tailscale` is `taban` on the tailnet until the machine
   is removed in the admin console, because its key doesn't expire. The folder is
   root's and that uid's alone, and the access rule lets `tag:taban` reach
   nothing.
4. **Tailscale's own log upload is on,** as it is on the server: the machine
   sends its connection logs to Tailscale, which its support relies on.
   `--no-logs-no-support` would turn it off.

## Alternatives considered

- **Tailscale Services (`svc:taban`).** It also gives a name of its own, and
  that name would survive a move to another host. But the server would host the
  service, so the server would have to become a tagged machine, and its own
  `tailscale serve` would change. That changes how the other app's access rules
  apply to it, which is exactly what must not change. Worth it only when the tool
  runs on more than one host.
- **A domain of our own, with our own DNS and certificates.** Public DNS records
  and a certificate to renew, for the same result.
- **The server's Serve on another port.** Cookies don't keep ports apart.
- **An OAuth client in place of an auth key.** Its secret never expires and can
  make new keys for the tag, so it would sit on the server for good to be used
  once.
- **The image as root, or with `NET_ADMIN` and a tun device.** Kernel networking
  needs both, and Serve doesn't need it.
- **Backing up the state.** It saves a minute after a disaster, for one more copy
  of the machine's key.

## Consequences

- Taban Studio takes no port on the server, so accepted risk 1 of ADR 0023 is
  gone; and the team app can't reach the internet, so risk 5 is gone too.
- Setting it up needs three things in the admin console: the tag, the access rule
  and a one-off key. A new server needs the old machine removed first, or the new
  one is named `taban-1`, which `server-status` reports.
- The name `taban.<tailnet>.ts.net` is public, in the certificate logs.
- The Tailscale image is one more to keep current, with `make stack-digests`.
- Serve's real path can only be proven on the server: the checklist does it, and
  `server-status` keeps checking it.
