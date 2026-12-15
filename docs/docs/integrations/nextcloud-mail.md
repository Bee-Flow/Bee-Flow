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
| `nextcloud_mail_move` | Move to another folder. |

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
POST /index.php/apps/mail/api/messages/{id}/move
```

## Privacy Shield

Email bodies and attachments pulled via these tools go through the Privacy Shield before reaching the model. With Strict mode, recipient names and addresses are redacted; the assistant still works in placeholder-space and your screen un-redacts.

## Common errors

| Error | Cause | Fix |
|-------|-------|-----|
| `No mail accounts configured` | User hasn't added any | They open Nextcloud Mail and add one. |
| `IMAP login failed` | Mail-app auth issue, not Bee Flow | Fix in NC Mail. |
| `Attachment too large` | Over the server's fixed 20 MB JSON body limit | Not tunable — fetch the mail without the attachment, or save it to a knowledge base instead. |
