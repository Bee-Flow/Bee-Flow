// @typecheck strict
// English GUI defaults — namespace "automation_webhook_log": every key whose part before the first "." is "automation_webhook_log".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Dutch: ../nl/automation_webhook_log.json. The webhook rows of the automation builder: how a caller proves itself, what a rotation leaves valid, and the delivery log.
module.exports = {
    "automation_webhook_log.auth.badge": "Header token",
    "automation_webhook_log.auth.badge_title": "Callers send a token in the Authorization header instead of signing",
    "automation_webhook_log.auth.header_token": "A token in a header",
    "automation_webhook_log.auth.hmac": "Signing each request (recommended)",
    "automation_webhook_log.auth.label": "Callers prove themselves by",
    "automation_webhook_log.auth.token_once": "You only see the token now. Requests without it in the Authorization header are refused.",
    "automation_webhook_log.auth.warning": "A header token is weaker than signing: anyone who sees the token can send requests, and a captured request can be sent again. Use it only for a system that cannot sign, and send it as Authorization: Bearer, never in the address.",
    "automation_webhook_log.empty": "No deliveries yet.",
    "automation_webhook_log.hash_title": "Start of the SHA-256 of the body",
    "automation_webhook_log.note": "The body of a delivery is never kept here: only its size and a fingerprint.",
    "automation_webhook_log.previous_secret_until": "The previous secret is accepted until {when}.",
    "automation_webhook_log.size": "{bytes} bytes",
    "automation_webhook_log.status.accepted": "Accepted",
    "automation_webhook_log.status.bad_signature": "Signature not accepted",
    "automation_webhook_log.status.automations_off": "Automations are off for this data",
    "automation_webhook_log.status.bad_token": "Token not accepted",
    "automation_webhook_log.status.inactive": "Automation not active",
    "automation_webhook_log.status.replay": "Nonce used before",
    "automation_webhook_log.status.stale_timestamp": "Timestamp outside the window",
    "automation_webhook_log.status.trigger_not_live": "Trigger not published yet",
    "automation_webhook_log.title": "Recent deliveries",
};
