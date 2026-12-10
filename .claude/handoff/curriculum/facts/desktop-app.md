# Fact sheet — Desktop app (Linux, macOS, Windows)

Read from `desktop/` on `feat/learning-center-2` (2026-12-10). Shell texts from `src/shell/welcome.html`,
`src/shell/settings.html`, tray from `src/main/tray.ts`, links from `src/main/deepLink.ts`.

## What it is
- Electron client. The main window loads the workspace from **your own server** (no bundled copy), so it always
  matches the server's version.

## First run (`welcome.html`)
- *"Connect to your Bee Flow server"*: *"the workspace runs on your own server, and this app connects to it. Enter its address to begin."*
  Field **Server address**, **Connect**, **Recently used**.
  *"Nothing about this computer is sent anywhere until a server is set. Bee Flow talks to the address you enter and nowhere else."*
- Plain http to another machine: the window shows it as *not encrypted*; a redirect from https to http is refused
  (*"Bee Flow will not switch from https to http by itself"*).
- Later: **Settings → General → Server → Change…**.

## Settings → General (`settings.html`)
- **Start Bee Flow when I sign in**; **Start hidden** (*"Opens straight to the tray rather than to a window."*);
  **Closing the window keeps Bee Flow running** (*"Turn this off to quit when the last window closes."*; default on for
  Windows and Linux, off on macOS).
- Tabs: General, Nextcloud, Updates, About.

## Tray menu (`tray.ts`)
- *Bee Flow — {host}*, **Open Bee Flow**, New chat, Quick ask…, **Nextcloud** → **Open sync folder**, **Look for Nextcloud again**,
  **Settings…**, **Quit Bee Flow**.

## Links (`deepLink.ts`)
- `beeflow://` links open chat, knowledge, documents, tasks and automations inside the app (loads the page from your server).
- Always ask first: *"Connect to a different Bee Flow server?"* (*"Only continue if you recognise that address. Connecting sends your sign-in to it."*),
  *"Link a Nextcloud account?"* (*"Only continue if this is your own Nextcloud."*), *"Show this file?"* (only Nextcloud folders or Downloads; never opened or run).

## Nextcloud (`nextcloud/pairing.ts`)
- **Link a Nextcloud account…**: Nextcloud Login Flow v2 in the real browser; the app password goes to the Bee Flow server (which reads
  Nextcloud files with it) and to the OS keyring. Secrets live in the OS keyring, or in memory only when there is none.

## NOT taught (open issue)
- The workspace never subscribes to the desktop bridge (`window.beeflow` is unused in `agent-hub/src`). Tray **New chat**,
  **Quick ask…** and its submit, the menu's focus-search, watched folders, attach-from-Nextcloud, native notifications and the
  badge send commands nobody receives. The lesson leaves them out until the workspace handles them.
