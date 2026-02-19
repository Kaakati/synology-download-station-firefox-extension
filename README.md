# Synology Download Station — Firefox Extension

A Firefox browser extension that sends magnet links and downloads to your **Synology NAS** via the official Download Station API.

---

## Features

- **Auto-capture magnet links** — clicking any `magnet:` link sends it straight to your NAS. No external torrent client needed.
- **Context menu** — right-click any link and choose _"Download with Download Station"_.
- **Popup dashboard** — see connection status, active downloads with live progress and speed, pause/resume tasks, and clear completed items.
- **API auto-discovery** — queries `SYNO.API.Info` to resolve correct endpoints and versions for your DSM firmware (DSM 6, DSM 7+).
- **Session keepalive** — background alarm pings the NAS every 3 minutes to keep the session alive, so the popup always opens instantly.

---

## Installation

### Temporary (any Firefox)

1. Navigate to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select `manifest.json` from this directory.

> Temporary add-ons are removed on browser restart.

### Persistent development

Install [web-ext](https://github.com/mozilla/web-ext) and run from this directory:

```bash
npx web-ext run
```

This auto-reloads on file changes.

### Permanent

Package as a signed `.xpi`, or disable signature enforcement in Firefox Developer Edition / Nightly:

```
about:config → xpinstall.signatures.required = false
```

---

## Configuration

Click the toolbar icon to open the popup, then expand the **Connection** panel:

| Field | Default | Description |
|-------|---------|-------------|
| Protocol | `HTTPS` | `http` or `https` |
| Host | `localhost` | IP or hostname of the Synology NAS |
| Port | `5001` | DSM web port (5001 for HTTPS, 5000 for HTTP) |
| Username | _(empty)_ | DSM account username |
| Password | _(empty)_ | DSM account password |
| Auto-capture magnets | Enabled | Intercept `magnet:` clicks automatically |
| Default destination | _(empty)_ | Server-side download path (optional) |

Settings are stored in `browser.storage.sync` and synced across Firefox profiles. The session token (`_sid`) lives only in `browser.storage.session` and is cleared when the browser closes.

---

## API Compatibility

The extension communicates with Synology's official Download Station Web API:

```
GET  /webapi/query.cgi        → SYNO.API.Info (endpoint discovery)
GET  /webapi/auth.cgi          → SYNO.API.Auth (login / session)
GET  /webapi/.../task.cgi?method=list   → list tasks with transfer details
POST /webapi/.../task.cgi               → create / pause / resume / delete tasks
```

Tested with DSM 7. Should work with DSM 6+ thanks to API discovery fallback.

---

## File Structure

```
├── manifest.json        Extension manifest (Manifest V3, Firefox)
├── background.js        Context menus, session management, API calls, keepalive
├── content.js           Magnet link click interceptor (injected into all pages)
├── popup/
│   ├── popup.html       Toolbar popup markup
│   ├── popup.js         Popup logic (status, task list, settings)
│   └── popup.css        Styles (Tailwind build output + custom)
├── fonts/
│   ├── outfit-latin.woff2
│   └── outfit-latin-ext.woff2
└── icons/
    ├── icon-16.png
    ├── icon-48.png
    └── icon-128.png
```

---

## License

MIT
