// @typecheck strict
// English GUI defaults — namespace "automation_agent_calls": every key whose part before the first "." is "automation_agent_calls".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `npm run i18n:gen`.
module.exports = {
    // Automations that an agent starts for a colleague: the chat cards (connect, confirm), the
    // sharing dialog's "Mail and files go out from", the people picker and the builder's live hint.
    'automation_agent_calls.confirm_body': 'Mail and files go out from your own account ({apps}), not from the owner\'s.',
    'automation_agent_calls.confirm_body_none': 'It runs with your own connections, not with the owner\'s.',
    'automation_agent_calls.confirm_button': 'Go ahead',
    'automation_agent_calls.confirm_changed': 'The automation changed in the meantime. Ask again to see what it does now.',
    'automation_agent_calls.confirm_places': 'It also writes to places the owner can read: {places}.',
    'automation_agent_calls.confirm_title': 'This uses your own account',
    'automation_agent_calls.confirmed': 'Done. Ask again and it runs.',
    'automation_agent_calls.connect_body': 'This uses your own {app} account. Connect it once, then ask again.',
    'automation_agent_calls.connect_button': 'Connect {app}',
    'automation_agent_calls.connect_title': 'Connect {app} first',
    'automation_agent_calls.connected': 'Connected. Ask again and it runs.',
    'automation_agent_calls.live_hint': 'The agent still uses the live version (v{version}). Your changes reach colleagues once you make them live.',
    'automation_agent_calls.live_hint_named': '{agents} still uses the live version (v{version}). Your changes reach colleagues once you make them live.',
    'automation_agent_calls.make_owner': 'Make someone else the owner',
    'automation_agent_calls.open_connections': 'Open Connections',
    'automation_agent_calls.popup_blocked': 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.',
    'automation_agent_calls.role_run_hint': 'Start it, for example by asking an agent that uses it',
    'automation_agent_calls.sends_from': 'Mail and files go out from',
    'automation_agent_calls.sends_from_caller': 'The colleague who asks',
    'automation_agent_calls.sends_from_caller_hint': 'Each person\'s own Outlook, Google or Nextcloud. Someone who has not connected it yet is asked to connect first. Scheduled and automatic runs use the owner\'s.',
    'automation_agent_calls.sends_from_me': 'Me',
    'automation_agent_calls.sends_from_owner': '{name} (owner)',
    'automation_agent_calls.sends_from_owner_hint': 'The owner\'s connections, also when a colleague or an agent starts it. Someone who can edit can add steps that read and send with them.',
    'automation_agent_calls.summary_caller': 'Mail and files go out from the account of the colleague who asks.',
    'automation_agent_calls.summary_owner': 'Mail and files go out from the owner\'s account, whoever starts it.',
    'automation_agent_calls.try_again': 'That did not work. Try again.',
    'automation_agent_calls.type_for_more': 'Type more of a name to see the others',
    'automation_agent_calls.type_to_find': 'Type a name to find someone',
    'automation_agent_calls.via_agent': 'Everyone who can use {agents} can also start it by asking the agent.',
};
