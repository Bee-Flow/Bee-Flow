// @typecheck strict
/**
 * The refusal texts several Cowork routes and use cases answer with.
 */

'use strict';

const TRIGGER_TEXT = "trigger is { provider: 'gmail' | 'msgraph', event: 'mail.new', filter?: object }, or null.";
const NEXT_RUN_TEXT = 'nextRunAt is required: an ISO timestamp with a time zone, like 2026-09-23T07:00:00.000Z.';

/** The answer at the most assignments one person has. @param {number} max */
const limitText = (max) => `You have ${max} assignments, the most you can have. Delete one to add another.`;

module.exports = { limitText, TRIGGER_TEXT, NEXT_RUN_TEXT };
