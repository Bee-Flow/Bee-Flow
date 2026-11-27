// @typecheck strict
// English GUI defaults — namespace "find": every key whose part before the first "." is "find".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Search everything (redesign increment 4): the six scopes, Ask Bee, the result page
// (agent-hub/src/components/search/, components/shell/SearchOverlay.tsx) and the "Filter"
// field of the lists.
module.exports = {
    'find.placeholder': 'Search chats, meetings, documents, projects and tasks',
    "find.scope.studio": "Studio",
    'find.start_hint': 'Chats, meetings, documents, projects, tasks, agents and assignments: titles and the words inside them.',
    'find.scope.meetings': 'Meetings',
    'find.scope.tasks': 'Tasks',
    'find.group.assignments': 'Assignments',
    'find.scopes_label': 'Show results in',
    'find.scope_count': '{scope} {count}',
    'find.filters_label': 'Where to look',
    'find.where_label': 'Search in',
    'find.in_project': 'In {project}',
    'find.this_project': 'This project',
    'find.everywhere': 'Everywhere',
    'find.team_chat': 'Team chat',
    'find.match.transcript': 'In the transcript',
    'find.match.notes': 'In the notes',
    'find.ask_bee': 'Ask Bee: "{q}"',
    'find.enter_key': 'Enter',
    'find.see_all': 'See all results',
    'find.page.title': 'Search results',
    'find.page.start': 'Type what you are looking for. Bee searches the titles and the words inside your chats, meetings, documents, projects and tasks.',
    'find.page.where': 'Where',
    'find.page.where_any': 'Anywhere',
    'find.page.where_none': 'Not in a project',
    'find.page.when': 'Changed',
    'find.page.when_any': 'Any time',
    'find.page.when_week': 'Past week',
    'find.page.when_month': 'Past month',
    'find.page.when_year': 'Past year',
    'find.filter.placeholder': 'Filter',
    'find.filter.documents': 'Filter documents',
    'find.filter.meetings': 'Filter meetings',
    'find.filter.projects': 'Filter projects',
    'find.filter.chats': 'Filter chats',
    'find.filter.tasks': 'Filter tasks',
    'find.filter.memories': 'Filter memories',
    'find.filter.agents': 'Filter agents',
    'find.filter.notebooks': 'Filter notebooks',
};
