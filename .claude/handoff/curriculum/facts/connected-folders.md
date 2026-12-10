# Fact sheet — Folders from OneDrive and Nextcloud (audience: everyday users, builders)

Read from the working tree on `feat/learning-center-2` (2026-12-10). Strings from
`server/i18n/defaults/en/documents_drives.js`, `knowledge.js`, `documents_overview.js`, `admin_nav.js`.

Two separate features bring a cloud folder into Bee Flow. Do not mix them up.

## 1. Connected folders (live view, own rights)

Client: `agent-hub/src/components/driveFolders/`, `pages/documents/overview/useLocations.tsx`,
`DriveFileView.tsx`. Server: `/api/drive-connections` (`routes/driveConnections.mts`),
`/api/org/drive-policy` (org admins). No licence gate (built-in integrations are Community).

- **Admin first**: Admin → Organisation → **Folders from OneDrive and Nextcloud**
  (*"Which folders from OneDrive and Nextcloud people may see in Bee Flow."*). Per provider a switch
  **Folders from {provider}**; **Shared locations** (**Add location**, *For everyone* / *For {groups}*,
  **Access**: *Read only* / *Read and write*); **People may connect their own folders**;
  **Disconnect everything**. *"End-to-end encrypted Nextcloud folders: Bee Flow cannot read them, so they cannot be connected."*
  *"SharePoint sites: coming later."*
- Rule: *"Bee Flow looks with each person's own rights: nobody sees a file through Bee Flow that they cannot open in OneDrive or Nextcloud."*
- **Member**: Settings → Connections → **Connected folders** (*"Folders from OneDrive and Nextcloud that you see in Bee Flow. They stay in OneDrive or Nextcloud; Bee Flow shows them with your own access."*),
  and in Documents in the places column as **Locations**. Empty: *"No connected folders yet."*;
  off: *"Your administrator has not switched on folders from OneDrive or Nextcloud."*
- **Connect a folder** → *Where is the folder?* (**My {provider}**, **Shared with me in OneDrive**,
  **Shared location in {provider}**, *"Only folders your administrator allows."*) → pick →
  *What Bee may do in this folder* (*"With read and write, Bee saves the changes you ask for back to the file in {provider}. With read only, they stay as versions in Bee Flow."*)
  → **Name in Bee Flow** → **Connect** → *"Connected: {label}"*. **Shared locations you may use** → **Connect {label}**.
- Folder states: *Available*, *Locked until you unlock your encryption*, *Switched off by your administrator*,
  *Own folders no longer allowed by your administrator*, *Removed by your administrator*,
  *No longer shared with you*, *Sign in again under Connections*.
- **Disconnect**: *"You no longer see this folder in Bee Flow. Nothing changes in {provider}: the folder and its files stay where they are."*
- Live folder view: *"PDF, Word, Excel, PowerPoint, pictures and text files open here to read. Anything else, or a file this server cannot show, you open in {provider} or download."*
- A file opens on the right; toolbar line: provider · folder · *"Read only: changes stay in Bee Flow"* /
  *"Changes are saved to {provider}"* / *"Bee Flow has a newer version than {provider}"*. **Edit**
  (Word, Excel, PowerPoint, PDF only) takes the file into Bee Flow as a working copy and opens the regular
  chat with it beside it (`documents_overview.edit_hint_ask`: *"Let Bee change something or ask a question about it."*).
  **Open in {provider}**, **Download**.

## 2. Cloud folder as a knowledge-base source

Client: `components/admin/Studio/KnowledgeStudio/CloudFolderForm.tsx`, `sourceKinds.ts`.
Server: `server/core/kb/sources/cloudFolder.mts`.

- Studio → Knowledge → a knowledge base → **Add a source** → **Cloud folder** (first of the kinds).
  Adding a source needs the *manage knowledge* permission (*"You need \"manage knowledge\" to add a source."*).
- **Which cloud?** Nextcloud, OneDrive, Google Drive. A cloud not connected is shown greyed with where
  to connect it (*"That cloud is not connected for your account. Connect it under Settings → Connections first."*).
- **Include subfolders** (on by default; a tree deeper than 10 levels is not walked below that).
- **Keep it up to date**: *Only when I ask* (default), *On a schedule*, *When it changes* (polled; default
  every 300 s, `KB_CLOUD_CHANGE_POLL_SECONDS`).
- **Add this folder**. Consequence sentence: *"Everyone who can see this knowledge base can search what is in this folder, whether or not they can open it in the cloud themselves."*
- Reads run **as the person who added the folder**. Caps (configurable, 0 = no limit): 2000 files per folder,
  50 MB per file. A renamed or moved file keeps its document (identity = the storage's file id).
- Originals: **Open in {cloud}** on a document.

## 3. Stale note

`facts/knowledge.md` still lists a Nextcloud folder source as "not creatable yet"; the `cloud_folder` kind
is creatable now.
