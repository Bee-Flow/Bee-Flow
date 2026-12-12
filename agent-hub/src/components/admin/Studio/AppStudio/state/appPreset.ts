import type { AppDefinition } from '../inspector/appDefinition';
import type { APP_DESIGN_PRESETS } from '../runtime/appDesignPresets';
import { updateDesign, updateNav, updateTheme } from './definitionOps';

type Preset = (typeof APP_DESIGN_PRESETS)[number];

/** Apply the actual values together so a later catalog change cannot restyle an existing app. */
export function applyAppPreset(definition: AppDefinition, preset: Preset): AppDefinition {
    const logoUrl = definition.design?.logoUrl;
    const design = logoUrl ? { ...preset.design, logoUrl } : preset.design;
    const themed = updateTheme(definition, preset.theme);
    return updateNav(updateDesign(themed, design), { style: preset.navStyle });
}
