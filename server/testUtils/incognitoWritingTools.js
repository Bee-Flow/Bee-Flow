// @typecheck strict
/**
 * One tool of each family that keeps something inside the product (core/conversation/incognito.mts
 * INCOGNITO_WITHHELD_TOOLS), for the turn tests of the direct and the agent chat: an incognito turn is offered none
 * of them, any other turn all of them. set_reminder and set_ai_task are built in: both chats add them themselves.
 */
'use strict';

const WRITING_TOOL_SAMPLE = Object.freeze([
    'create_document', 'template_fill_start', 'webpage_file_write', 'create_webpage', 'webpage_db_exec',
    'knowledge_base_ingest', 'regex_add_rules', 'publish_session_skill_to_library', 'office_edit',
]);

const BUILT_IN_WRITERS = Object.freeze(['set_reminder', 'set_ai_task']);

/**
 * The sample tools (and the built-in ones) this list of offered names has, by name.
 * @param {readonly unknown[]} offered
 */
const writersIn = (offered) => [...WRITING_TOOL_SAMPLE, ...BUILT_IN_WRITERS].filter((name) => offered.includes(name));

module.exports = { WRITING_TOOL_SAMPLE, BUILT_IN_WRITERS, writersIn };
