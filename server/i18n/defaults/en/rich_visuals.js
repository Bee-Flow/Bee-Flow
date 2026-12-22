// @typecheck strict
// English GUI defaults — namespace "rich_visuals": every key whose part before the first "." is "rich_visuals".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
module.exports = {
    "rich_visuals.admin.title": "Rich visuals in chat",
    "rich_visuals.admin.intro": "Whether the AI and MCP apps may show visuals of their own in conversations.",
    "rich_visuals.admin.toggle": "Allow rich visuals in chat",
    "rich_visuals.admin.toggle_desc": "The AI may draw a visual of its own (a designed overview, a diagram, a chart) and MCP servers may show their own app next to their answer. Both run in a closed frame that cannot reach the internet or the rest of Bee Flow.",
    "rich_visuals.admin.rule_models": "Only models above the fast tier draw visuals; smaller models keep the standard cards.",
    "rich_visuals.admin.rule_actions": "A button in a visual sends a message in the person's name only when they click it; an app has to ask before it sends anything.",
    "rich_visuals.admin.save_failed": "Could not save this setting. Try again.",
    "rich_visuals.admin.forbidden": "Only an admin of this organisation can change this.",
    "rich_visuals.admin.load_failed": "Could not load this setting.",
    "rich_visuals.frame.ai_label": "Visual by the AI",
    "rich_visuals.frame.untitled": "Visual",
    "rich_visuals.frame.app_label": "App from {server}",
    "rich_visuals.frame.link_title": "The app wants to open this link",
    "rich_visuals.frame.link_open": "Open link",
    "rich_visuals.frame.network_blocked": "This app asks for network access ({domains}); it is not available here.",
    "rich_visuals.frame.sandbox_unavailable": "The secure frame could not load. The chat answer is still available.",
    "rich_visuals.frame.message_title": "The app wants to send this message for you",
    "rich_visuals.frame.message_send": "Send",
    "rich_visuals.frame.message_cancel": "Cancel",
};
