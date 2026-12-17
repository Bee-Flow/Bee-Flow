---
title: Nextcloud — Mail
---

# Nextcloud — Mail

Read, draft and send mail through the [Nextcloud Mail app](https://apps.nextcloud.com/apps/mail).

| | |
|---|---|
| Integration ID | `nextcloud-mail` |
| Auth | NC session (via connector) |
| Required NC app | `mail` |
| Required scope | `MAIL` |
| Source | `server/integrations/nextcloudMailTools.js` |

## Tools exposed

| Tool | Purpose |
|------|---------|
| `nextcloud_mail_list_accounts` | List the user's configured mail accounts. |
| `nextcloud_mail_list_mailboxes` | List folders for an account. |
| `nextcloud_mail_search` | Omit the query to refresh recent messages. Free text matches the subject, sender or recipient in the Mail cache. Use `from:`, `to:`, `subject:`, `body:`, `is:unread` or `flags:attachments` to narrow the search. |
| `nextcloud_mail_read` | Fetch a message body. |
| `nextcloud_mail_read_attachment` | Read an attachment. |
| `nextcloud_mail_send` | Send a draft (or a freshly composed message). |
| `nextcloud_mail_set_flags` | Mark a message read/unread, flagged/unflagged, or junk. |
| `nextcloud_mail_save_attachment` | Save an email attachment directly to a folder in Nextcloud Files (no download/re-upload — handled server-side by the Mail app). |
| `nextcloud_mail_move` | Move to another folder. Move to Trash for soft deletion, then move out of Trash to restore. |
| `nextcloud_mail_create_folder`, `nextcloud_mail_folder` | Create, rename, move or delete a folder. Use the full path with the mailbox delimiter. Deleting a folder can remove all its contents. |
| `nextcloud_mail_stats` | Get mailbox totals and count matching cached messages by sender. |
| `nextcloud_mail_bulk`, `nextcloud_mail_undo` | Preview and execute moves or read/star flag changes. Reverse eligible changes. |
| `nextcloud_mail_thread` | Read conversation bodies, up to ten at a time. Continue with `nextOffset`. |
| `nextcloud_mail_draft` | Save an unsent local draft. Updating by draft ID replaces the entire draft, including recipients and attachments. Use for text drafts without attachments. |
| `nextcloud_mail_copy` | Save a complete .eml copy in a Nextcloud Files folder. Mail has no mailbox-to-mailbox copy route. |
| `nextcloud_mail_tag`, `nextcloud_mail_label` | Manage tag definitions and apply or remove a tag by IMAP label. |
| `nextcloud_mail_sieve` | Read or replace the entire active filter script on a Sieve-enabled account. Review and retain the previous script before replacing it. |

## Organising a large mailbox

1. List mailboxes and pick the numeric source and destination IDs. For recent changes refresh the mailbox with an unfiltered search first. Statistics and batches use the Mail cache.
2. Ask for statistics with an optional search query. Bee Flow scans up to 50 pages of 100 messages and returns the top 100 senders per window. Pass `nextCursor` as `cursor` for another window. Ordinary search accepts the same parameter and uses Mail's strict timestamp cursor. Messages sharing the boundary second can be skipped in ordinary search. Batches and statistics overlap that second and reject ambiguous full pages.
3. Preview a batch with `mailboxId`, `action` and an optional `query`. Omitting the query selects the whole window. Use `destMailboxId` for moves or a boolean `value` for `seen` and `flagged`. Review the counts and senders. A batch spans up to ten pages.
4. Repeat the same arguments with `dryRun: false` and the preview's `planId`. A changed selection requires a new preview. Bee Flow issues up to four concurrent writes. After 45 seconds or four failures it stops starting new groups. Check `changed`, `failures` and `skipped` before continuing. On partial failure preview the same window again. After success use the preview's next cursor.
5. For undo supply the original mailbox IDs and `undoToken` on the same server process within 15 minutes. Only the last 128 receipts are retained. Moves require a complete destination scan within 50 pages and a unique new Message-ID and timestamp match. Check `undoCandidates` against `changed`. Missing or ambiguous matches stop undo. A worker restart loses receipts.

The server logs the operation, user, mailbox IDs when supplied, outcome and batch counts. It omits message content, queries, scripts and undo tokens. Global tag management and draft replacement are unavailable under a selected-account scope. Files copies also require access to the destination folder.

## Checking recent mail

List the permitted accounts, then list each requested account's mailboxes. An account with `provisioned: false` can be fully configured by its owner. If `oauthNeedsReauth` is true, the account needs a new sign-in in Nextcloud Mail.

For the latest received message, search each requested inbox with `limit: 1` and no query. Include inboxes with zero unread messages. Compare `dateInt` (Unix seconds) across the returned messages and pass the numeric `id` of the newest one to `nextcloud_mail_read` as `messageId`. The RFC Message-ID header cannot be used to open a message.

An initial sync can populate the mailbox cache without returning messages. Bee Flow then requests the message list. An unfiltered request for up to 20 messages asks for the newest page, including on a newly connected inbox. Larger lists and filtered searches can use the order set in Mail. Use newest first for those digests and check the page limit before assuming a time range is complete.

If the mailbox is busy, the tool retries briefly. A failed or unfinished sync returns an error so that a digest can flag missing coverage.

## Auth details

The user configures their mail accounts inside the Nextcloud Mail app first. Bee Flow uses the connected Nextcloud account to call the Mail REST API at `/index.php/apps/mail/api/...`.

Nextcloud stores the mail account passwords encrypted at rest. Bee Flow uses the Nextcloud connection to act on behalf of the user.

## Endpoints called

```
GET  /index.php/apps/mail/api/accounts
GET  /index.php/apps/mail/api/mailboxes?accountId={accountId}
POST /index.php/apps/mail/api/mailboxes/{mailboxId}/sync
GET  /index.php/apps/mail/api/messages?mailboxId={mailboxId}&filter={filter}&limit={limit}&view=singleton
GET  /index.php/apps/mail/api/messages/{id}/body
GET  /index.php/apps/mail/api/messages/{id}/attachment/{attachmentId}
POST /index.php/apps/mail/api/messages/{id}/attachment/{attachmentId}
POST /index.php/apps/mail/api/outbox
POST /index.php/apps/mail/api/outbox/{id}
PUT  /index.php/apps/mail/api/messages/{id}/flags
POST /index.php/apps/mail/api/messages/{id}/move   (body field destFolderId)
POST /index.php/apps/mail/api/messages/{id}/file
GET  /index.php/apps/mail/api/messages/{id}/thread
GET  /index.php/apps/mail/api/mailboxes/{id}/stats
POST /index.php/apps/mail/api/mailboxes
PATCH, DELETE /index.php/apps/mail/api/mailboxes/{id}
POST /index.php/apps/mail/api/drafts
PUT  /index.php/apps/mail/api/drafts/{id}
POST /index.php/apps/mail/api/tags
PUT  /index.php/apps/mail/api/tags/{id}
DELETE /index.php/apps/mail/api/tags/{accountId}/delete/{id}
PUT, DELETE /index.php/apps/mail/api/messages/{id}/tags/{imapLabel}
GET, PUT /index.php/apps/mail/api/sieve/active/{accountId}
```

## Privacy Shield

Email bodies and attachments pulled via these tools go through the Privacy Shield before reaching the model. With Strict mode, recipient names and addresses are redacted; the assistant still works in placeholder-space and your screen un-redacts.

## Common errors

HTTP errors include the status, provider code when available, request ID when supplied and a short API reason. Authentication failures and server errors omit the response body. Use the request ID to correlate with Nextcloud logs.

| Error | Cause | Fix |
|-------|-------|-----|
| `No mail accounts configured` | User hasn't added any | They open Nextcloud Mail and add one. |
| `IMAP login failed` | Mail-app auth issue, not Bee Flow | Fix in NC Mail. |
| `Attachment too large` | Over the server's fixed 20 MB JSON body limit | Not tunable — fetch the mail without the attachment, or save it to a knowledge base instead. |
