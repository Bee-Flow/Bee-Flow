// @typecheck strict
// English GUI defaults: namespace "agents_page": every key whose part before the first "." is "agents_page".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself. The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: run `npm run i18n:gen`.
// Dutch: ../nl/agents_page.json. The Agents page: what an agent and a skill are, and the empty states.
module.exports = {
    "agents_page.explainer": "An agent is a helper for one kind of work, with its own instructions and knowledge. A skill is a reusable set of instructions that agents and chats can use.",
    "agents_page.empty_message": "An agent is a ready-made helper for one kind of work. It answers in your organisation's own words, using the knowledge and tools it was given.",
    "agents_page.empty_example": "Your organisation has not shared any agents with you yet.",
    "agents_page.empty_note": "Ask your administrator to share an agent with you, or to let you build your own. Until then, Bee in the chat can already help with most things.",
    "agents_page.skills_empty": "No skills yet. A skill is a set of instructions Bee can reuse; agents and chats pick them up when they fit.",
};
