import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { tEn, tNl } from '../flow/stepPhrases.testSupport';
import type { AppDefinition } from './appDefinition';
import { buildAutomaticChangePrompt, buildChangePrompt, describeEffect, describeEffectLine, eventPhrase } from './describeEffect';

const require = createRequire(import.meta.url);
const requestForm = require('../../../../../../../server/appStudio/templates/appRequestForm.js').definition as AppDefinition;
const approval = require('../../../../../../../server/appStudio/templates/appRequestApproval.js').definition as AppDefinition;

const titleFor = (id?: string | null) => (id === 'auto_mail' ? 'Notify the manager' : null);
const tableName = (id?: string | null) => ({ tbl_rarq: 'Requests' } as Record<string, string>)[id ?? ''] ?? null;
const en = { t: tEn, titleFor, tableName };
const nl = { t: tNl, titleFor, tableName };

const toast = (message: string) => ({ kind: 'toast', message });
const defWith = (actions: Record<string, unknown>): AppDefinition => ({
    screens: [{ id: 'scr_thanks', name: 'Thanks', sections: [] }],
    actions,
} as unknown as AppDefinition);

describe('describeEffect: the states', () => {
    it('an empty slot says nothing happens yet', () => {
        expect(describeEffect(null, requestForm, en)).toEqual({ text: 'Nothing happens yet', state: 'empty' });
        expect(describeEffect([], requestForm, en).state).toBe('empty');
        expect(describeEffect('act_x', defWith({ act_x: { kind: 'sequence', steps: [] } }), en).state).toBe('empty');
    });

    it('a missing action is said so', () => {
        expect(describeEffect('act_gone', requestForm, en)).toEqual({ text: 'Points at an action that no longer exists', state: 'missing' });
    });

    it('a bare action is one thing', () => {
        const def = defWith({ act_n: { kind: 'navigate', screenId: 'scr_thanks' } });
        expect(describeEffect('act_n', def, en)).toEqual({ text: 'Opens the Thanks screen.', state: 'single' });
    });

    it('a one-step sequence is one thing too', () => {
        expect(describeEffect('a', defWith({ a: { kind: 'sequence', steps: [toast('Saved')] } }), en))
            .toEqual({ text: 'Shows the message “Saved”.', state: 'single' });
    });

    it('a flow reads as one sentence, in order', () => {
        const result = describeEffect('act_rasubmit', approval, en);
        expect(result.state).toBe('flow');
        expect(result.text).toBe('Adds a row to Requests and opens the Thank you screen.');
    });

    it('a bare action carries the message and screen of its onSuccess', () => {
        expect(describeEffect('act_reqsubmit', requestForm, en).text)
            .toBe('Starts an automation, shows the message “Request sent.” and opens the Thanks screen.');
    });
});

describe('describeEffect: long flows', () => {
    const steps = [toast('a'), toast('b'), { kind: 'wait', seconds: 2 }, { kind: 'navigate', screenId: 'scr_thanks' }, toast('e'), toast('f'), toast('g')];

    it('names four clauses, the most meaningful ones first, and counts the rest with a tail of its own', () => {
        // The wait is the least telling step, so it is one of the three left out.
        expect(describeEffect('a', defWith({ a: { kind: 'sequence', steps } }), en).text)
            .toBe('Shows the message “a”, shows the message “b”, opens the Thanks screen, shows the message “e”, and 3 more steps.');
        expect(describeEffect('a', defWith({ a: { kind: 'sequence', steps } }), nl).text)
            .toBe('Toont het bericht “a”, toont het bericht “b”, opent het scherm Thanks, toont het bericht “e” en nog 3 stappen.');
    });

    it('leaves bookkeeping out when anything else speaks, and does not count it as "more steps"', () => {
        const bookkeeping = [{ kind: 'set_variable', name: 'runStatus' }, { kind: 'set_variable', name: 'request' }, { kind: 'refresh', tableId: 'tbl_rarq' }];
        const mixed = [...bookkeeping, { kind: 'update_record', tableId: 'tbl_rarq' }, { kind: 'await_approval' }, ...bookkeeping, toast('Done')];
        expect(describeEffect('a', defWith({ a: { kind: 'sequence', steps: mixed } }), en).text)
            .toBe('Changes a row in Requests, asks for approval and waits for the decision and shows the message “Done”.');
    });

    it('lets bookkeeping speak when nothing else would', () => {
        expect(describeEffect('a', defWith({ a: { kind: 'sequence', steps: [{ kind: 'set_variable', name: 'runStatus' }, { kind: 'refresh' }] } }), en).text)
            .toBe('Remembers runStatus and refreshes the data.');
    });

    it('says "step" for exactly one more', () => {
        expect(describeEffect('a', defWith({ a: { kind: 'sequence', steps: steps.slice(0, 5) } }), en).text).toMatch(/ and 1 more step\.$/);
    });

    it('counts nested steps in the tail and describes a container as one clause', () => {
        const nested = [toast('1'), toast('2'), toast('3'), toast('4'), { kind: 'loop', steps: [toast('x'), toast('y')] }];
        const text = describeEffect('a', defWith({ a: { kind: 'sequence', steps: nested } }), en).text;
        expect(text).toMatch(/ and 3 more steps\.$/);
        const one = [toast('1'), { kind: 'condition', then: [toast('x')], else: [toast('y')] }];
        expect(describeEffect('a', defWith({ a: { kind: 'sequence', steps: one } }), en).text).toBe('Shows the message “1” and decides between paths.');
    });
});

describe('describeEffect: several actions in one slot', () => {
    const def = defWith({
        a: { kind: 'sequence', steps: [toast('one'), toast('two')] },
        b: { kind: 'navigate', screenId: 'scr_thanks' },
        c: { kind: 'sequence', steps: [toast('3'), toast('4'), toast('5')] },
    });

    it('runs them in order within the one clause budget', () => {
        expect(describeEffect(['a', 'b'], def, en)).toEqual({
            text: 'Shows the message “one”, shows the message “two” and opens the Thanks screen.',
            state: 'flow',
        });
        expect(describeEffect(['a', 'c'], def, en).text).toMatch(/ and 1 more step\.$/);
    });

    it('keeps a broken id visible next to a working one', () => {
        expect(describeEffect(['b', 'gone'], def, en).text).toBe('Opens the Thanks screen and points at an action that no longer exists.');
    });
});

describe('describeEffect: Dutch through the real dictionary', () => {
    it('joins with "en" and counts in Dutch', () => {
        expect(describeEffect('act_rasubmit', approval, nl).text).toBe('Voegt een rij toe aan Requests en opent het scherm Thank you.');
        const steps = [toast('a'), toast('b'), toast('c'), toast('d'), toast('e'), toast('f')];
        expect(describeEffect('a', defWith({ a: { kind: 'sequence', steps } }), nl).text)
            .toBe('Toont het bericht “a”, toont het bericht “b”, toont het bericht “c”, toont het bericht “d” en nog 2 stappen.');
    });

    it('has Dutch for the states', () => {
        expect(describeEffect(null, requestForm, nl).text).toBe('Er gebeurt nog niets');
        expect(describeEffect('x', requestForm, nl).text).toBe('Verwijst naar een actie die niet meer bestaat');
    });
});

describe('the line and the prompts', () => {
    const def = defWith({ act_n: { kind: 'navigate', screenId: 'scr_thanks' } });

    it('combines the event and the sentence', () => {
        expect(describeEffectLine('onClick', 'act_n', def, en).text).toBe('When clicked: Opens the Thanks screen.');
    });

    it('has a lower-case event phrase for mid-sentence use', () => {
        expect(eventPhrase(tEn, 'onClick')).toBe('when it is clicked');
        expect(eventPhrase(tNl, 'onRowClick')).toBe('wanneer op een rij wordt geklikt');
        expect(eventPhrase(tEn, 'onMystery')).toBe('onmystery');
    });

    it('builds the wired, unwired and automatic prompts', () => {
        const target = { type: 'button', label: 'Send request', nodeId: 'cmp_b', event: 'onClick' };
        expect(buildChangePrompt(tEn, target, { sentence: 'Opens the Thanks screen.', actionId: 'act_n' }))
            .toBe('On the button “Send request” (id cmp_b), change what happens when it is clicked (now: “Opens the Thanks screen.”, action act_n). I want it to ');
        expect(buildChangePrompt(tEn, target, null)).toBe('On the button “Send request” (id cmp_b), set what happens when it is clicked. I want it to ');
        expect(buildAutomaticChangePrompt(tEn, { sentence: 'Sends a mail.', actionId: 'act_m' }))
            .toBe('Change the automatic behaviour “Sends a mail.” (action act_m). I want it to ');
        expect(buildChangePrompt(tNl, target, null)).toContain('wanneer erop wordt geklikt');
    });
});
