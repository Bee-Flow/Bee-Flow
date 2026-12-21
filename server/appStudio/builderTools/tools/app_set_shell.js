// @typecheck strict
'use strict';

const { menuAppearanceSchema } = require('../menuAppearanceSchema.mts');
const { NAV_STYLES } = require('../../appDesignSpec');

const ITEM_SCHEMA = {
    type: 'object',
    properties: {
        id: { type: 'string', description: 'Existing shortcut id. Keep it when reordering or renaming an item. Omit for new links.' },
        label: { type: 'string', description: 'What the link says (≤40 characters).' },
        icon: { type: ['string', 'null'], description: 'A Lucide icon name, or null.' },
        screenId: { type: 'string', description: 'A screen of this app. Leave out for an address.' },
        url: { type: 'string', description: 'An http or https address, opened in a new tab. Leave out for a screen.' },
    },
    required: ['label'],
};

module.exports = {
    name: 'app_set_shell',
    since: 3,
    description: 'Customise the built-in app menu. Choose its layout (style), appearance (colours, shape, spacing, sidebar, mobile), top bar (header), '
        + 'links of the app\'s own beside its screens (items), a footer line (footerText) and the brand name and logo (brand). '
        + 'For search use appearance.showSearch:true and header:"bar". Patch appearance and brand one setting at a time. Other keys replace the stored value. Null clears. Use app_set_nav_groups for groups and app_update_screen for screen labels, icons and visibility. '
        + 'Read nav.style, nav.appearance, nav.header, nav.items, nav.footerText and nav.brand with app_inspect_catalog first. '
        + 'For existing items give id and label to keep the target. Returns nav without link and logo URLs, plus any repair hints.',
    schema: {
        type: 'object',
        properties: {
            appearance: menuAppearanceSchema(),
            style: { type: ['string', 'null'], enum: [...NAV_STYLES, null], description: 'Use workspace for a grouped sidebar with screen search and shortcuts from items. Null goes back to tabs.' },
            header: { type: ['string', 'null'], enum: ['bar', 'hidden', null], description: 'hidden: no top bar.' },
            items: { type: ['array', 'null'], items: ITEM_SCHEMA, maxItems: 10, description: 'The whole list of links; [] or null removes them.' },
            footerText: { type: ['string', 'null'], description: 'One line under every screen (≤120 characters).' },
            brand: {
                type: ['object', 'null'],
                properties: {
                    name: { type: ['string', 'null'] },
                    logo: { type: ['string', 'null'], description: 'An https URL or asset:<id> of an uploaded image.' },
                    showName: { type: ['boolean', 'null'] },
                },
                description: 'The name and logo of the shell, when they differ from meta.name and design.logoUrl.',
            },
        },
    },
    /**
     * @param {{ def: Record<string, unknown> }} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../appSetShell.mts').apply(draftWrap, args),
    mutating: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_apps_lk18.act_set_shell', en: 'Changed the app shell' },
};
