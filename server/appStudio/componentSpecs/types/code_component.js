// @typecheck strict
/**
 * App Studio catalog: `code_component`, one placed instance of a code component the app declares
 * in `codeComponents` (code/codeComponents.mts). The code runs in the sealed frame of the
 * react_block; the instance holds only the names the code uses and what each stands for here:
 * the prop values (a value or a binding), which action each event runs, which variable each
 * variable name is, which screen each target opens. Code names; the definition decides.
 */

'use strict';

const CONTRACT = [
    'One placed code component, set up for this place. It shows a component declared in codeComponents with its own props, events, variables and targets.',
    'props.component names the component. props.values holds a value per declared prop (a binding for a binding prop, of the declared shape; never a raw table).',
    'props.events maps each declared event to an action id; only an event wired here runs anything. props.queries sets up each declared query (records or measures; placeholders { param } for what the code passes). props.vars maps a declared variable to an app variable, props.targets a target to a screen id.',
    'props.enabled false turns this instance off: it draws nothing.',
    'Write the component with the app_code_* tools. Place it in a signed-in screen with app_add_components { parentId: "<section id>", components: [{ type: "code_component", props: { component: "<Name>" } }] }.',
].join(' ');

module.exports = {
    since: 4,
    mobile: { reason: 'A code component runs in a sealed browser frame; the phone shows a notice or nothing.' },
    parts: ['root', 'notice'],
    label: 'Code component', category: 'Content',
    description: CONTRACT,
    props: {
        component: { type: 'string', since: 4, description: 'The name of a component in codeComponents.' },
        values: { type: 'object', objectShape: 'codeValues', since: 4, description: 'Per declared prop: its value here (a literal, or a binding for a binding prop).' },
        events: { type: 'object', objectShape: 'codeValues', since: 4, description: 'Per declared event: the id of the action it runs here.' },
        queries: { type: 'object', objectShape: 'codeValues', since: 4, description: 'Per declared query: what it reads here, a records or measures binding whose filter values are literals or placeholders { "param": "<name>" } the code fills (never a raw table, never on a public page).' },
        vars: { type: 'object', objectShape: 'codeValues', since: 4, description: 'Per declared variable: the name of the app variable it is here.' },
        targets: { type: 'object', objectShape: 'codeValues', since: 4, description: 'Per declared target: the id of the screen it opens here.' },
        design: { type: 'object', objectShape: 'visualDesign', since: 9, description: 'Overrides for individual visual parts at this placement. Use the visual editor to change these.' },
        enabled: { type: 'boolean', since: 4, description: 'false turns this instance off; it draws nothing.' },
        followFilters: { type: 'boolean', since: 5, description: 'true: the measures queries of this instance follow the filters of the screen (its filter bar, the clicks on its charts) where the measures can. Off by default. A code component never sets a filter of the screen itself.' },
    },
    styleKnobs: ['span', 'height'],
    defaultStyle: { span: 12 },
};
