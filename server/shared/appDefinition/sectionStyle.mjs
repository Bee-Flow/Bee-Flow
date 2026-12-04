// @typecheck strict
/**
 * Section style vocabulary: the knobs a section has and the style a new
 * section starts with. Shared by the server catalog
 * (server/appStudio/componentSpecs/screenSpec.js) and the editor (inspector and
 * definitionOps), through the generated agent-hub/src/shared/appDefinition/.
 */

// `height` is deliberately NOT in SECTION_STYLE_DEFAULTS: cleanStyle spreads the
// defaults into every section, so adding it there would rewrite every stored
// definition on the next save. Absent means 'auto', exactly as before.
//
// The knobs after `height` came later (schema 3, each marked in
// server/appStudio/componentSpecs/keys/sectionStyle/): the parts of the "box" and
// "backdrop" knob groups that make sense on a band of the screen. Left out on
// purpose: `opacity` (a faded section reads as disabled, and hiding one is what
// visibleWhen is for). None of them has a default here, so a stored section keeps
// its exact bytes.
export const SECTION_STYLE_KNOBS = [
    'padding', 'gap', 'background', 'height',
    'marginTop', 'marginBottom', 'shadow', 'borderWidth', 'borderSides', 'borderColor', 'backgroundColor',
    'backgroundImage', 'backgroundFit', 'backgroundOverlay',
];
export const SECTION_STYLE_DEFAULTS = { padding: 4, gap: 3, background: 'none' };
