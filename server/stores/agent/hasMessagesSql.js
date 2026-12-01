// @typecheck strict
'use strict';

/**
 * SQL for "this conversation has at least one stored message" on a
 * `direct_conversations` row. A turn creates its conversation before the
 * answer exists and stores the messages when the turn finishes, so a turn that
 * failed or was left (a privacy question that was never answered, a reload) leaves
 * a row with nothing in it. Lists skip such rows; the conversation is still
 * there for whoever holds its id (a retry in the same session writes to it).
 *
 * Messages sit in `conversation_messages` once a conversation is migrated and in
 * the `messages_json` blob before that. Callers await
 * `conversationMessages.initMessagesTable()` first: on a fresh install the
 * table does not exist before the first conversation.
 */
const DIRECT_HAS_MESSAGES_SQL = `(COALESCE(direct_conversations.messages_json, '[]') NOT IN ('[]', '')
    OR EXISTS (SELECT 1 FROM conversation_messages WHERE conversation_messages.conversation_id = direct_conversations.id))`;

module.exports = { DIRECT_HAS_MESSAGES_SQL };
