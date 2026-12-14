# Multi-Machine & TLS Hosting

By default, `freeRP` binds to `127.0.0.1:4317` over plain HTTP for local single-machine use and sets SQLite `WAL` mode (`PRAGMA journal_mode = WAL`, `busy_timeout = 5000`) so concurrent office users do not lock each other out on reads.

Three supported ways to expose `freeRP` across multiple counters, warehouses, or phones over HTTPS:

## 1. Tailscale Serve (Private Office + Phone HTTPS, Zero Firewall Ports)

Run `freeRP` on loopback and let Tailscale terminate TLS for your tailnet:

```powershell
# PowerShell
$env:FREERP_TRUST_PROXY = "1"
$env:FREERP_PUBLIC_ORIGIN = "https://shop-pc.tailnet-name.ts.net"
node server.mjs
```

```bash
tailscale serve https / http://127.0.0.1:4317
```

Only devices authenticated on your Tailscale network can reach the server. Session cookies automatically receive `; Secure` and `Strict-Transport-Security`.

## 2. Caddy Reverse Proxy (Automatic Let's Encrypt HTTPS)

Keep `freeRP` bound to `127.0.0.1:4317` behind Caddy:

```caddyfile
erp.example.com {
    reverse_proxy 127.0.0.1:4317
}
```

Start `freeRP` with proxy trust and your public origin allowlisted:

```bash
FREERP_TRUST_PROXY=1 \
FREERP_PUBLIC_ORIGIN=https://erp.example.com \
node server.mjs
```

`freeRP` validates both `Host` and `Origin` against `FREERP_PUBLIC_ORIGIN`, trusts `X-Forwarded-Proto: https` when `FREERP_TRUST_PROXY=1`, and adds `; Secure` to `Set-Cookie`.

## 3. Direct Node.js TLS on a Local Network

For an isolated shop LAN using internal CA certificates or `mkcert` certificates:

```bash
FREERP_HOST=0.0.0.0 \
FREERP_TLS_CERT=/path/to/server.crt \
FREERP_TLS_KEY=/path/to/server.key \
FREERP_PUBLIC_ORIGIN=https://192.168.1.50:4317 \
node server.mjs
```

## Hosting Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `FREERP_HOST` | `127.0.0.1` | Bind address (`127.0.0.1`, `0.0.0.0`, or specific LAN IP) |
| `PORT` | `4317` | Listening port |
| `FREERP_TLS_CERT` | unset | PEM certificate chain path (pair with `FREERP_TLS_KEY`) |
| `FREERP_TLS_KEY` | unset | PEM private key path (pair with `FREERP_TLS_CERT`) |
| `FREERP_TRUST_PROXY` | `0` | Set `1` only behind TLS reverse proxy forwarding `X-Forwarded-Proto: https` |
| `FREERP_PUBLIC_ORIGIN` | unset | Comma-separated allowed `https://...` host/origin URLs |
| `FREERP_ALLOW_INSECURE_LAN` | `0` | Explicit opt-in if testing plain HTTP on a non-loopback LAN IP |

Binding non-loopback without direct TLS, `FREERP_TRUST_PROXY=1`, or `FREERP_ALLOW_INSECURE_LAN=1` fails immediately at startup.
