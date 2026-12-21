// @typecheck strict
'use strict';

/** Keep the menu-facing fields aligned between new and existing screens. */
const { SCREEN_SPEC } = require('../componentSpecs');
const { dashboard } = require('./dashboardSchema.mts');

const menuLabel = { type: 'string', description: 'Short navigation label (up to 40 characters). Empty restores the screen name.' };

const screenSchemas = [
    {
        type: 'function',
        function: {
            name: 'app_add_screen',
            description: 'Add a new screen (a page). Returns { screenId, sectionId } for app_add_components. With dashboard the section is already built and ids maps each component to its editable id. Navigation is automatic: every screen with showInNav appears in the app\'s nav.',
            parameters: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Screen name (labels the nav entry).' },
                    dashboard,
                    icon: { type: 'string', description: 'Lucide icon name for the nav entry.' },
                    description: { type: 'string', description: 'One line (≤120 chars) saying what the screen is for — shown in the mega menu, the mobile drawer and the collapsed sidebar. Write it for every screen.' },
                    menuLabel,
                    showInNav: { type: 'boolean', description: 'Show in the app navigation (default true). Use false for detail/thanks screens reached via actions.' },
                    maxWidth: { type: 'string', enum: [...SCREEN_SPEC.maxWidth.values], description: `Content width (default ${SCREEN_SPEC.maxWidth.default}).` },
                    refreshInterval: { type: 'number', enum: [...SCREEN_SPEC.refreshInterval.values], description: "Seconds between background refreshes of this screen's data; 0 = off. Use 30 for an inbox-style screen." },
                    visibleToRoles: { type: 'array', items: { type: 'string' }, description: 'Role keys (from app_set_roles) that may open this screen. Omit or leave empty for everyone. Gates the whole screen including its nav entry — the coarse control that belongs on an admin-only page.' },
                },
                required: ['name'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'app_update_screen',
            description: 'Change a screen\'s settings in place (name, icon, nav visibility, width) and/or make it the home screen.',
            parameters: {
                type: 'object',
                properties: {
                    screenId: { type: 'string', description: 'The screen id (scr_…).' },
                    name: { type: 'string' },
                    icon: { type: 'string' },
                    description: { type: 'string', description: 'One line (≤120 chars) saying what the screen is for. Pass an empty string to remove it.' },
                    menuLabel,
                    showInNav: { type: 'boolean' },
                    maxWidth: { type: 'string', enum: [...SCREEN_SPEC.maxWidth.values] },
                    refreshInterval: { type: 'number', enum: [...SCREEN_SPEC.refreshInterval.values] },
                    visibleToRoles: { type: 'array', items: { type: 'string' }, description: 'Role keys that may open this screen (pass an empty array to clear the restriction).' },
                    makeHome: { type: 'boolean', description: 'Set this screen as the app\'s home screen (homeScreenId).' },
                },
                required: ['screenId'],
            },
        },
    },
];

module.exports = { screenSchemas };
