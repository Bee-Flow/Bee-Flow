// @typecheck strict
// English GUI defaults — namespace "admin_access": every key whose part before the first "." is "admin_access".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// Admin › Access in plain words: who gets what, why a row is locked, whom an allowed capability
// reaches, and "Only this group" (agent-hub/src/components/admin/org/ and org/access/).
module.exports = {
    'admin_access.all_members_hint': 'Everything switched on here is on for every member. To give something to only some people, open their group and choose Only this group.',
    'admin_access.allowed_nobody': 'Allowed. Nobody has it yet: give it to All members or a group under Who gets it.',
    'admin_access.everyone_has_it': 'Everyone already has this.',
    'admin_access.give_out': 'Give it out',
    'admin_access.intro': "Switch a feature or integration on for All members to give it to everyone, or on a group to give it only to that group's members. A member gets what All members has plus what each of their groups has. Locked items are not available to your organisation; the line under each says why.",
    'admin_access.locked_plan': 'Not in your subscription plan',
    'admin_access.locked_server': 'Not available to this organisation: not in the licence, or switched off by the server administrator',
    'admin_access.only_confirm_body': 'Members who are not in {group} lose {name}. You can switch it back on for All members at any time.',
    'admin_access.only_confirm_title': 'Give {name} only to {group}?',
    'admin_access.only_this_group': 'Only this group',
    'admin_access.plan_includes': 'Included for everyone in your plan',
    'admin_access.reach_everyone': 'On for everyone',
    'admin_access.reach_groups': 'On for {count} groups',
    'admin_access.reach_nobody': 'Allowed, given to nobody yet',
    'admin_access.reach_one_group': 'On for 1 group',
    'admin_access.restrict': 'Restrict…',
    'admin_access.single_org_unrestricted': 'This organisation may use everything the licence includes.',
    'admin_access.tab_available': 'What the organisation may use',
    'admin_access.tab_grants': 'Who gets it',
};
