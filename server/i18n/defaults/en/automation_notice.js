// @typecheck strict
// English GUI defaults — namespace "automation_notice": every key whose part before the first "." is "automation_notice".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `npm run i18n:gen`.
// The bell notifications the server writes about an automation or an app (written in the language of the person who gets them).
module.exports = {
    "automation_notice.approval_title": "🛂 Approval needed: {title}",
    "automation_notice.approval_message": "{prompt} — open it to approve or reject.",
    "automation_notice.approval_message_default": "Approval requested — open it to approve or reject.",
    "automation_notice.did_not_finish": "\"{title}\" did not finish",
    "automation_notice.is_done": "\"{title}\" is done",
    "automation_notice.stopped_early": "The automation stopped before it was done.",
    "automation_notice.has_finished": "The automation you asked for has finished.",
    "automation_notice.app_approval_title": "🔔 Approval needed: {name}",
    "automation_notice.partial_title": "\"{title}\" skipped one or more steps",
    "automation_notice.partial_message": "The run reached the end, but some actions did not run. Check the run history.",
};
