/** Describe the same constrained menu controls used by the inspector. */
import { MENU_CHOICES, MENU_COLORS, MENU_FLAGS, MENU_RANGES } from '../../shared/appDefinition/menuAppearance.mts';

export function menuAppearanceSchema() {
    const properties: Record<string, unknown> = {};
    for (const [key, options] of Object.entries(MENU_CHOICES)) {
        properties[key] = { type: ['string', 'null'], enum: [...options, null] };
    }
    for (const [key, [minimum, maximum]] of Object.entries(MENU_RANGES)) {
        properties[key] = { type: ['integer', 'null'], minimum, maximum };
    }
    for (const key of MENU_FLAGS) properties[key] = { type: ['boolean', 'null'] };
    properties.showSearch = { type: ['boolean', 'null'], description: 'Set true when screen search, a finder or Ctrl+K is requested. Works on every visible menu with header bar. Enabled by default on workspace.' };
    for (const key of MENU_COLORS) properties[key] = { type: ['string', 'null'], description: '#RRGGBB' };
    return {
        type: ['object', 'null'], properties,
        description: 'Patch the built-in menu only. Omitted settings stay. Null clears one setting or all appearance. Sizes in px. '
            + 'sidebarWidth, side, initialState, groupStyle and showDescriptions apply to sidebars. barBackground and barText are for the workspace toolbar. '
            + 'On phones bottom shows frequent screens and puts the rest in the drawer. Custom colours override tone. Leave text colours unset for automatic contrast.',
    };
}
