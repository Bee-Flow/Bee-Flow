---
title: Folders from OneDrive and Nextcloud
---

# Folders from OneDrive and Nextcloud

Path: **Admin dashboard → Connections → Folders from OneDrive and Nextcloud** (Dutch: *Mappen uit
OneDrive en Nextcloud*). Organisation admins set it for their own organisation.

People see folders from OneDrive and Nextcloud in Bee Flow, live: every listing and every opened
file comes from the drive at that moment, with the person's **own** account. Nobody sees a file
through Bee Flow that they cannot open in OneDrive or Nextcloud themselves.

## Switching it on

Each provider has its own card with one switch, **Folders from OneDrive** or **Folders from
Nextcloud**. Off (the default): nobody sees folders from that provider. On: people see the shared
locations you add, and their own folders if you allow it.

- **People may connect their own folders**: their own OneDrive (and what colleagues share with
  them), or their own files in Nextcloud and what is shared with them. Nextcloud group folders and
  external storage are never "own" folders: they are reachable only as a shared location.
- **Access**: read only. *Read and write* can be chosen and is stored, but changing files from
  Bee Flow comes later; until then every folder opens read-only.

The switch needs the provider itself first: a Nextcloud bound to the organisation (Admin
dashboard → Connections → Nextcloud), or Microsoft 365 set up for OneDrive. The card says so and
keeps its switch off until it is.

## Adding a shared location

A shared location is a folder you choose for everyone or for some groups, such as a Nextcloud
group folder *Finance*. **Add location** opens the folder picker with your own account:

1. Browse one level at a time; the breadcrumb takes you back up.
2. Click a folder to choose it (the arrow, or a double click, opens it to look inside). Group
   folders carry the label *Group folder*; an end-to-end encrypted folder is shown but cannot be
   chosen.
3. The name in Bee Flow follows the folder; change it if you like. Choose the access and who
   sees it (everyone, or chosen groups), then **Add**.

You choose folders with your own account, so only in your own organisation. A platform admin
working on another organisation sees the stored locations but cannot browse there.

Removing a location removes the connections people made to it. **Disconnect everything** switches
the provider off and removes every connection at once; the locations stay in the list.

## What people see

Under **Settings → Connections → Connected folders** a person sees their folders and the shared
locations they may still connect (one click). **Connect a folder** asks where (only the places you
allow; skipped when there is one), shows the picker, and connects the chosen folder with one
button. Folders already connected are marked. A connected folder opens live, one level at a time;
PDF, Word, Excel, PowerPoint, pictures and text open read-only in the viewer.

When something is in the way, the person reads one sentence about it: sign in again (Settings →
Connections), the folder moved or was removed in the drive (disconnect and connect it again), the
drive asked to slow down (with the time), or the folder is encrypted.

## Nextcloud on a private address

The Bee Flow server calls Nextcloud itself, through the Nextcloud connector or the person's own
connection. A Nextcloud (or connector address) on a private or loopback address, such as
`localhost`, `192.168.x.x` or a host name that resolves to one, is refused unless the server
allows it. A person then reads that their administrator must allow it; a platform admin reads the
exact setting and host.

On a self-hosted server, add the host to `NEXTCLOUD_ALLOW_PRIVATE_HOSTS` in the server's `.env`
file (next to its `docker-compose.yml`) and restart the server:

```bash
NEXTCLOUD_ALLOW_PRIVATE_HOSTS=nextcloud.lan
```

A comma-separated list allows exactly those hosts; `1` allows every private address. Cloud
metadata addresses stay refused either way. The same setting applies to every Nextcloud feature
(chat tools, sync, the connector): see [Environment variables](../self-hosting/env.md).

## What is not possible

- **SharePoint sites**: coming later.
- **End-to-end encrypted Nextcloud folders**: Bee Flow cannot read them, so they cannot be
  connected.
- **OneDrive "Shared with me"**: Microsoft is phasing this list out, so it may show nothing. Add a
  folder someone shares as a shared location instead.
- **Changing files from Bee Flow**: comes later.

## Privacy

Bee Flow stores only the connection itself: which folder (an id, and for Nextcloud its path), its
name in Bee Flow and its access. The name and the Nextcloud path are encrypted with the owner's
key when the organisation uses encryption. No file is copied.

The one exception is the preview of a Word, PowerPoint or `.xls` file: the document converter's
PDF of it is kept under the viewer's own storage for `DRIVE_PREVIEW_CACHE_HOURS` hours (default
24, `0` = deleted right after it is shown) and deleted earlier when the folder is disconnected,
its location is removed or **Disconnect everything** is used. The access log records connecting,
changing and disconnecting, with provider ids only, never a folder name or path.
