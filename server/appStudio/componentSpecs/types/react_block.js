// @typecheck strict
/**
 * App Studio catalog: `react_block`, a React component (one TSX file) the builder writes, drawn
 * in a sealed frame.
 *
 * The web runtime draws it in `<iframe sandbox="allow-scripts">` (no same-origin, no popups, no
 * navigation of the page, no forms) whose document carries a policy that loads nothing and
 * connects nowhere (agent-hub …/runtime/components/reactBlock/). App data enters only as the
 * block's declared inputs, posted into the frame; only declared events come out. Everything is
 * in one prop, `block`, cleaned by customBlock/reactBlockShape.mts; app_edit_react_block writes
 * it and compiles the source (shared/cmsReact/compile.mjs).
 */

'use strict';

// The variables and helper classes below are those of shared/blockTemplate/frame.mjs
// (FRAME_THEME_KEYS, FRAME_HELPER_CLASSES), typed out because a spec stays plain data the web and
// phone tests can require; builderPrompt/freeformTopic.test.js pins the two lists to the constants.
const VARIABLES = '--bf-primary, --bf-primary-contrast, --bf-primary-soft, --bf-accent, --bf-background, --bf-surface, --bf-text, --bf-text-muted, --bf-border, --bf-success, --bf-warning, --bf-danger, --bf-shadow, --bf-shadow-lg, --bf-radius, --bf-space, --bf-font, --bf-font-heading';
const HELPERS = '.bf-btn, .bf-btn--primary, .bf-btn--ghost, .bf-input, .bf-card, .bf-pill, .bf-muted, .bf-sr';

const CONTRACT = [
    'Free-form UI you write in React (TSX), drawn in a sealed frame.',
    'Use it where the catalogue would make a part generic: a hero or landing band, a bespoke header over a dashboard, custom cards, a custom list or a visual, a whole custom screen. The user never sees the code.',
    'Keep on catalogue components: forms with several fields (validation, required fields, field rules), tables people sort and filter, anything with per-field permissions, and whatever the user should adjust in the inspector. Small controls inside a block are fine (a search box, "Mark done", a rating, a quick add): they emit to an action.',
    'Everything is in props.block: { source, css, inputs, events }. Write it with app_edit_react_block, which compiles the source on every save and answers with compiled, compileError and diagnostics: save again until compiled is true.',
    'source: ONE file with a default export. It may import only react, react/jsx-runtime, react-dom and react-dom/client. Hooks work as usual.',
    'Data comes in ONLY through inputs: block.inputs is { name: <binding> } (records, record, aggregate, dataset, connector, formula, static, actionResult), resolved by the app for the current viewer under their access, at most 20; each arrives as a prop of that name. Pass variables or currentUser as formula inputs. Not named emit, children, key or ref.',
    'Writes, navigation, variables and toasts go ONLY out through emit(name, value): block.events is { name: "<actionId>" }, at most 10, and the action reads value (plain JSON, at most 16 KB), e.g. value.id in an update_record recordId or a navigate param. emit returns a promise of { ok } that never rejects: ok is false when the action failed, was refused or declined, is not wired, or runs in the editor; await it for a pending label and an error line. An event not in block.events is ignored; in the editor and in a screenshot no action runs.',
    'The frame is sealed: no fetch or any network, no storage or cookies, no popups, no navigation, no external script, stylesheet, image or font. Draw pictures as inline svg or data: images. The app\'s body and heading fonts are loaded into the frame for you.',
    `css: a stylesheet for this block alone, at most 20,000 characters; @media, @supports and @container only (no @keyframes or @font-face); url() only with data:image/…. The app look arrives as variables that already follow light and dark: ${VARIABLES}. Never hard-code a ground or text colour.`,
    `Helper classes, already styled from those variables and weightless, so your own css overrides them: ${HELPERS} (buttons, a text input, a card, a status pill, muted text, text for screen readers only).`,
    'Height follows the content. Never use vh inside the block (there it means the frame itself): for a fixed or full-height box set the node\'s height knob (heightMode "vh"). Edge to edge: span 12 in a section with padding 0, on a screen with maxWidth "full".',
    'Never put one inside a list, kanban or repeater template (a frame per row): draw the whole list in one block. About three per screen at most.',
    'On a public screen every wired event can be run by anonymous visitors: wire only actions that are safe there. The phone app does not draw react blocks: for an app meant for phones, say so or use catalogue components.',
    `Worked example (an open-orders band with search, cards, "Mark done" and "Details"): app_inspect_catalog {components:["topic:freeform"]}.`,
].join(' ');

module.exports = {
    since: 3,
    mobile: { reason: 'A React block runs in a sealed browser frame; the phone has none.' },
    parts: ['root', 'notice'],
    label: 'React block', category: 'Content',
    description: CONTRACT,
    props: {
        block: {
            type: 'object',
            objectShape: 'reactBlock',
            since: 3,
            description: 'The React block itself: { source, css, inputs, events }. '
                + 'source is one TSX file with a default export, css its stylesheet, inputs { name: binding } the props it receives, '
                + 'events { name: actionId } the actions emit(name, value) runs. Edit it with app_edit_react_block.',
        },
    },
    styleKnobs: ['span', 'height'],
    defaultStyle: { span: 12 },
};
