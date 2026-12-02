// @typecheck strict
'use strict';

/**
 * Which direct conversations a list shows: those with at least one stored
 * message. A turn creates its conversation first and stores the messages when
 * the turn finishes, so a turn that failed, or whose page closed while the
 * privacy question was open, leaves a row with nothing in it. Lists skip such
 * a row; the conversation itself stays readable by id (a retry in the same
 * session writes into it).
 *
 * Messages sit in `conversation_messages` once a conversation is migrated and
 * in the `messages_json` blob before that. `conversation_messages` does not
 * exist on a fresh install until the first conversation, so a caller awaits
 * `conversationMessages.initMessagesTable()` before using the fragment.
 */
const DIRECT_HAS_MESSAGES_SQL = `(COALESCE(direct_conversations.messages_json, '[]') NOT IN ('[]', '')
    OR EXISTS (SELECT 1 FROM conversation_messages WHERE conversation_messages.conversation_id = direct_conversations.id))`;

module.exports = { DIRECT_HAS_MESSAGES_SQL };
