'use strict';
// @typecheck strict

module.exports = {
    since: 9,
    shape: '{ tone?, density?, colours, typography, sidebarWidth?, groupStyle?, mobile?, … }',
    description: 'Customise the built-in menu separately from the page. Patch individual settings via app_set_shell { appearance: { tone: "dark", side: "left", sidebarWidth: 268, activeStyle: "fill", mobile: "bottom", showSearch: true } }. '
        + 'Use #RRGGBB colours. Set one option to null to restore its default. Set appearance to null to reset the look while keeping screens, groups, branding and links. '
        + 'Use app_set_nav_groups for the group order and app_update_screen for the icon, menu label, description or visibility.',
};
