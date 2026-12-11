// @typecheck strict
// English GUI defaults — namespace "admin_role_pick": every key whose part before the first "." is "admin_role_pick".
// Merged into GUI_DEFAULTS by ./index.js, which finds this file by itself (no list to edit). The frontend copy
// (agent-hub/src/i18n/en-defaults.js) is GENERATED from these files: after an edit, run `npm run i18n:gen`.
// Dutch: ../nl/admin_role_pick.json. The role pickers of the user and group editors: main role, additional roles, Advanced.
module.exports = {
    "admin_role_pick.advanced": "Advanced",
    "admin_role_pick.advanced_hint": "Server-wide roles and single permissions. Use the roles above to give access in an organisation.",
    "admin_role_pick.also_has": "Also: {roles}",
    "admin_role_pick.created_user_partial": "The user was created, but the additional roles were not saved: {reason}",
    "admin_role_pick.custom_roles": "Custom roles",
    "admin_role_pick.custom_tag": "Custom",
    "admin_role_pick.custom_unnamed": "Custom role",
    "admin_role_pick.extra_hint_group": "Every member gets these on top of the main role. Organisation admin can only be a main role.",
    "admin_role_pick.extra_hint_user": "Extra access on top of the main role. Organisation admin can only be a main role.",
    "admin_role_pick.extra_limit": "At most {count} additional roles.",
    "admin_role_pick.extra_loading": "Loading the roles…",
    "admin_role_pick.extra_none": "There are no other roles to add.",
    "admin_role_pick.extra_roles": "Additional roles",
    "admin_role_pick.main_role": "Main role",
    "admin_role_pick.refused_generic": "The roles could not be saved. Try again.",
    "admin_role_pick.refused_limit": "That is more additional roles than allowed. Remove one first.",
    "admin_role_pick.refused_main_only": "Organisation admin can only be a main role, not an additional one.",
    "admin_role_pick.not_saved_roles": "Nothing was saved: the additional roles were refused: {reason}",
    "admin_role_pick.refused_not_grantable": "You can only give roles whose permissions you hold yourself.",
    "admin_role_pick.refused_unknown": "One of these roles no longer exists. Reload the page and try again.",
    "admin_role_pick.saved_group_partial": "The group was saved, but the additional roles were not: {reason}",
    "admin_role_pick.saved_user_partial": "The user was saved, but the additional roles were not: {reason}",
};
