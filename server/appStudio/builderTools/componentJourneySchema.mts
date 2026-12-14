import { MAX_COMPONENT_STEPS, VIEWPORTS } from '../testJourney.mts';

/** One vocabulary for a trial drawing and for the saved regression test. */
export const componentJourneyFields = {
    viewport: { type: 'string', enum: [...VIEWPORTS] },
    journey: {
        type: 'array', maxItems: MAX_COMPONENT_STEPS,
        description: 'Optional steps in the isolated component. Each is {click:"exact button name"}, {fill:"field label or placeholder",value:"text or option label"} or {waitFor:{text:"expected text"}}. Use unique, accessible names. Only simulated answers are used.',
        items: {
            type: 'object',
            properties: {
                click: { type: 'string', maxLength: 160 },
                fill: { type: 'string', maxLength: 160 },
                value: { type: 'string', maxLength: 500 },
                waitFor: { type: 'object', properties: { node: { type: 'string', maxLength: 160 }, text: { type: 'string', maxLength: 200 } } },
            },
        },
    },
};
