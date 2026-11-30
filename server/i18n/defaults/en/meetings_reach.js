// @typecheck strict
// English GUI defaults — namespace "meetings_reach": every key whose part before the first "." is "meetings_reach".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `npm run i18n:gen`.
// Dutch: ../nl/meetings_reach.json. What the Meetings redesign had lost a way to reach: both calendar providers,
// the Upcoming count, the total of meetings, playing a timestamp from the notes.
module.exports = {
    "meetings_reach.connect_either": "Get notes of your Teams or Google Meet meetings automatically.",
    "meetings_reach.connect_microsoft": "Connect Microsoft calendar",
    "meetings_reach.connect_google": "Connect Google calendar",
    "meetings_reach.total_one": "1 meeting",
    "meetings_reach.total_other": "{count} meetings",
    "meetings_reach.total_filtered": "{shown} of {total} meetings",
};
