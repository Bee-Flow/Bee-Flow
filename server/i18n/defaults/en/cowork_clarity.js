// @typecheck strict
// English GUI defaults — namespace "cowork_clarity": every key whose part before the first "." is "cowork_clarity".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Dutch: ../nl/cowork_clarity.json. Cowork saying plainly what happens: deleting a task, what Bee is working on and
// why it could not, a task that starts on a new e-mail, the agent a task uses, and the tasks that wait for the member.
module.exports = {
    "cowork_clarity.delete": "Delete",
    "cowork_clarity.task_deleted": "Assignment deleted",
    "cowork_clarity.mail_gap_no_app": "To start on each new e-mail, connect your mailbox first in Settings, Connections. For now, choose when it runs.",
    "cowork_clarity.mail_gap_no_runner": "Starting on each new e-mail needs fixed steps or one of your agents, and neither is available to you. Choose when it runs instead.",
    "cowork_clarity.you_asked": "You asked: {sentence}",
    "cowork_clarity.reading": "Bee is reading your request…",
    "cowork_clarity.edit": "Edit",
    "cowork_clarity.for_example": "For example: {example}",
    "cowork_clarity.agent_label": "Agent",
    "cowork_clarity.no_agent": "No agent: Bee does it itself",
    "cowork_clarity.uses_agent_named": "Uses agent {name}: you named it in your sentence",
    "cowork_clarity.uses_agent": "Uses agent {name}",
    "cowork_clarity.strip_more": "And {count} more under Advanced.",
    "cowork_clarity.more_options": "More options",
    "cowork_clarity.options": "Options",
    "cowork_clarity.moment": "When",
    "cowork_clarity.moment_now": "Now",
    "cowork_clarity.moment_later": "Later",
    "cowork_clarity.moment_repeat": "Repeat",
};
