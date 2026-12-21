// @typecheck strict
const { ATTACHMENTS_PARAMETER } = require('./nextcloudMailActions');
const id = { type: 'integer', minimum: 1 };
const string = { type: 'string' };
const bool = { type: 'boolean' };
/** @param {string[]} values */
const choice = (...values) => ({ type: 'string', enum: values });
const boxes = { mailboxId: id, destMailboxId: id };
/** @param {string} suffix @param {string} description
 * @param {Record<string, { type: string, minimum?: number }>} properties @param {string[]} required */
const tool = (suffix, description, properties, required) => ({
    type: 'function', function: { name: 'nextcloud_mail_' + suffix, description, parameters: { type: 'object', properties, required } },
});

const managementTools = [
    tool('stats', 'Mailbox totals and up to 100 top senders for matching cached mail. Continue with nextCursor for the next window.',
        { mailboxId: id, query: string, cursor: id }, ['mailboxId']),
    tool('bulk', 'Change cached messages matching a search query (omit for all) in one mailbox. Preview first. Review count and senders with the user, then repeat with dryRun=false and returned planId. Move to Trash for soft deletion, move out to restore. For seen/flagged supply value. Continue with nextCursor as cursor only after completing the current window.',
        { ...boxes, action: choice('move', 'seen', 'flagged'), value: bool, query: string, cursor: id, dryRun: bool, planId: string }, ['mailboxId', 'action']),
    tool('undo', 'Reverse a bulk operation using its undoToken and original mailboxId and destMailboxId (moves only). Within 15 minutes. If undo is incomplete, retry using the same token.',
        { ...boxes, undoToken: string }, ['mailboxId', 'undoToken']),
    tool('create_folder', 'Create a Mail folder by full name. Use the account hierarchy delimiter for nested names.',
        { accountId: id, name: string }, ['accountId', 'name']),
    tool('folder', 'Rename or move a Mail folder with its full new name and hierarchy delimiter. Delete only after explicit user confirmation, including contents.',
        { action: choice('rename', 'move', 'delete'), mailboxId: id, name: string, confirm: bool }, ['action', 'mailboxId']),
    tool('thread', 'Read conversation bodies from a message. Continue with nextOffset for long threads.',
        { messageId: id, offset: { type: 'integer', minimum: 0 } }, ['messageId']),
    tool('draft', 'Save an unsent plain text draft. To replace a draft created here supply draftId and all recipients (comma separated), subject and body. Replaces attachments too.',
        { accountId: id, draftId: id, to: string, cc: string, bcc: string, subject: string, body: string }, ['accountId', 'subject', 'body']),
    tool('copy', 'Copy a message as an .eml file to an existing Nextcloud Files folder.',
        { messageId: id, targetPath: string }, ['messageId', 'targetPath']),
    tool('label', 'Add or remove a Mail tag on one message by imapLabel from search or tag creation.',
        { messageId: id, imapLabel: string, action: choice('add', 'remove') }, ['messageId', 'imapLabel', 'action']),
    tool('tag', 'Create or update a Mail tag with displayName and color. For deletion provide accountId, tagId and explicit confirmation.',
        { action: choice('create', 'update', 'delete'), displayName: string, color: string, tagId: id, accountId: id, confirm: bool }, ['action']),
    tool('sieve', 'Read active Sieve script. Only replace after showing the entire proposed script and receiving explicit approval. Supply script and confirm=true to replace.',
        { accountId: id, script: string, confirm: bool }, ['accountId']),
];

const NEXTCLOUD_MAIL_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_list_accounts',
            description: 'List configured Nextcloud Mail accounts. Use each requested account id with list_mailboxes. provisioned only means centrally managed. A manually configured account (provisioned=false) is valid too. Only oauthNeedsReauth=true signals an OAuth sign-in is needed.',
            parameters: { type: 'object', properties: {} }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_list_mailboxes',
            description: 'List mailboxes (folders) on a Nextcloud Mail account: Inbox, Sent, Drafts, Archive, custom labels. Returns each mailbox\'s id, name (e.g. "INBOX"), displayName, unreadMessages, special-use role (inbox, sent, drafts, ...). Mail does not report a message count per mailbox.',
            parameters: {
                type: 'object',
                properties: {
                    accountId: { type: 'integer', description: 'Account id from nextcloud_mail_list_accounts.' }
                },
                required: ['accountId']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_search',
            description: 'Search messages in a mailbox. For the single latest received email, use limit=1 per inbox and omit query (read and unread), then compare dateInt (Unix seconds) across the requested inboxes. Only filter unread if requested. Returns id (use as messageId), messageIdHeader (RFC header only), from, subject, dateInt, preview, hasAttachments, flags.',
            parameters: {
                type: 'object',
                properties: {
                    mailboxId: { type: 'integer', description: 'Mailbox id from nextcloud_mail_list_mailboxes.' },
                    query: { type: 'string', description: 'Empty / omitted returns the most recent messages. Free text matches the subject, sender or recipient. Operators: from:, to:, cc:, subject:, body: (message text, slower), is:unread, is:starred, flags:attachments; quote a phrase: subject:"single sign-on". Searches run in parallel without conflict.' },
                    cursor: { type: 'integer', description: 'Pass nextCursor from the preceding page with the same query.' },
                    cursorAfterId: { type: 'integer', description: 'Pass nextCursorAfterId with cursor and cursorOrder to include any remaining messages at the boundary timestamp.' },
                    cursorOrder: { type: 'string', enum: ['newest', 'oldest'], description: 'Pass cursorOrder from the preceding page.' },
                    limit: { type: 'integer', description: 'Max messages (default 25, max 100).' }
                },
                required: ['mailboxId']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_read',
            description: 'Read a single email by message id. Returns full headers (from, to, cc, subject, date), the plain-text body, and a list of attachments with their attachmentId so you can call nextcloud_mail_read_attachment or nextcloud_mail_save_attachment.',
            parameters: {
                type: 'object',
                properties: {
                    messageId: { type: 'integer', description: 'Message id (from search results).' }
                },
                required: ['messageId']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_read_attachment',
            description: 'Download an attachment and extract its text content (PDF → OCR, DOCX/XLSX → structured text). Use this when you want the AI to read the contents of an attachment but NOT save it to the user\'s files. Use nextcloud_mail_save_attachment instead if the user wants the file persisted in Nextcloud Files.',
            parameters: {
                type: 'object',
                properties: {
                    messageId: { type: 'integer', description: 'Message id.' },
                    attachmentId: { type: 'string', description: 'Attachment id (from nextcloud_mail_read).' },
                    filename: { type: 'string', description: 'Filename for logging / extraction hints.' }
                },
                required: ['messageId', 'attachmentId']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_save_attachment',
            description: 'Save an email attachment directly to a folder in Nextcloud Files (no download/re-upload — handled server-side by the Mail app). Use this when the user asks "save the PDF from this email to /Documents" or similar. The user has approved this — go ahead.',
            parameters: {
                type: 'object',
                properties: {
                    messageId: { type: 'integer', description: 'Message id.' },
                    attachmentId: { type: 'string', description: 'Attachment id (from nextcloud_mail_read). Pass "0" to save all attachments.' },
                    targetPath: { type: 'string', description: 'Destination folder path in Nextcloud Files (e.g. "/Documents/Invoices/2026"). Folder must exist — use nextcloud_create_folder first if needed.' }
                },
                required: ['messageId', 'attachmentId', 'targetPath']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_send',
            description: 'Compose and send an email through Nextcloud Mail. The user has approved this — go ahead. For replies, set replyTo to the original messageId so the new message threads correctly. The mail goes through the outbox: drafted, then sent in one round-trip.',
            parameters: {
                type: 'object',
                properties: {
                    accountId: { type: 'integer', description: 'Sending account id (from list_accounts).' },
                    to: { type: 'string', description: 'Recipient(s), comma-separated.' },
                    cc: { type: 'string', description: 'Optional CC recipients.' },
                    bcc: { type: 'string', description: 'Optional BCC recipients.' },
                    subject: { type: 'string', description: 'Subject line.' },
                    body: { type: 'string', description: 'Plain-text body.' },
                    isHtml: { type: 'boolean', description: 'If true, body is interpreted as HTML.' },
                    replyTo: { type: 'integer', description: 'Optional: the messageId (from nextcloud_mail_search or the mail trigger) being replied to. The reply threads on that message\'s Message-ID header (In-Reply-To / References); a message that cannot be read stops the send.' },
                    attachments: ATTACHMENTS_PARAMETER,
                },
                required: ['accountId', 'to', 'subject', 'body']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_set_flags',
            description: 'Mark a message read/unread, flagged/unflagged, or junk. Always confirm with the user before flagging as junk.',
            parameters: {
                type: 'object',
                properties: {
                    messageId: { type: 'integer', description: 'Message id.' },
                    seen: { type: 'boolean', description: 'true = mark read, false = unread.' },
                    flagged: { type: 'boolean', description: 'true = star the message.' },
                    junk: { type: 'boolean', description: 'true = mark as junk/spam.' }
                },
                required: ['messageId']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_mail_move',
            description: 'Move a message to another mailbox (e.g. archive, custom label). Move to Trash to delete safely, or from Trash to restore.',
            parameters: {
                type: 'object',
                properties: {
                    messageId: { type: 'integer', description: 'Message id.' },
                    destMailboxId: { type: 'integer', description: 'Target mailbox id (from list_mailboxes).' }
                },
                required: ['messageId', 'destMailboxId']
            }
        }
    },
    ...managementTools,
];

module.exports = NEXTCLOUD_MAIL_TOOLS;
