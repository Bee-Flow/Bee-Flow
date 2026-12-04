import { describe, expect, it } from 'vitest';
import type { AppDefinition } from '../inspector/appDefinition';
import { stepPhrase } from './stepPhrases';
import { tEn, tNl } from './stepPhrases.testSupport';

const definition = {
    screens: [{ id: 'scr_thanks', name: 'Thanks', sections: [] }],
} as unknown as AppDefinition;

const ctx = {
    t: tEn,
    definition,
    titleFor: (id?: string | null) => (id === 'auto_1' ? 'Notify the manager' : null),
    tableName: (id?: string | null) => (id === 'tbl_req' ? 'Requests' : null),
};
const say = (step: unknown, c = ctx) => stepPhrase(step, c);

describe('stepPhrase: the step\'s own fields make it specific', () => {
    it('names the table, screen, automation, recipient and text', () => {
        expect(say({ kind: 'create_record', tableId: 'tbl_req' })).toBe('adds a row to Requests');
        expect(say({ kind: 'update_record', tableId: 'tbl_req' })).toBe('changes a row in Requests');
        expect(say({ kind: 'delete_record', tableId: 'tbl_req' })).toBe('deletes a row from Requests');
        expect(say({ kind: 'navigate', screenId: 'scr_thanks' })).toBe('opens the Thanks screen');
        expect(say({ kind: 'run_automation', automationId: 'auto_1' })).toBe('starts the automation “Notify the manager”');
        expect(say({ kind: 'send_email', to: { kind: 'static', value: 'boss@example.com' } })).toBe('emails boss@example.com');
        expect(say({ kind: 'toast', message: 'Saved' })).toBe('shows the message “Saved”');
        expect(say({ kind: 'generate_file', format: 'xlsx' })).toBe('creates a XLSX file');
    });

    it('cuts a long text at 24 characters', () => {
        const long = 'Thank you very much for your request, we will get back to you';
        expect(say({ kind: 'toast', message: long })).toBe('shows the message “Thank you very much for…”');
    });

    it('pluralises a wait through separate wordings', () => {
        expect(say({ kind: 'wait', seconds: 1 })).toBe('waits 1 second');
        expect(say({ kind: 'wait', seconds: 5 })).toBe('waits 5 seconds');
        expect(say({ kind: 'wait', until: { kind: 'formula', expr: 'vars.at' } })).toBe('waits until a set moment');
    });

    it('registry kinds bring their own wording', () => {
        expect(say({ kind: 'await_approval' })).toBe('asks for approval and waits for the decision');
        expect(say({ kind: 'set_ui', state: 'open' })).toBe('opens or closes a dialog');
        expect(say({ kind: 'raise_error', message: { kind: 'static', value: 'No budget' } })).toBe('stops with the error “No budget”');
    });

    it('says one clause for a container, never its content', () => {
        expect(say({ kind: 'condition', expr: 'a', then: [{ kind: 'toast', message: 'x' }] })).toBe('decides between paths');
        expect(say({ kind: 'loop', steps: [{ kind: 'toast' }] })).toBe('repeats steps for each row');
        expect(say({ kind: 'parallel', branches: [] })).toBe('does several things at the same time');
    });
});

describe('stepPhrase: it degrades to generic wording', () => {
    it('never prints a formula, a placeholder, undefined or an object', () => {
        const odd = [
            { kind: 'toast', message: { kind: 'formula', expr: 'form.firstName + form.lastName' } },
            { kind: 'toast', message: 'Hi {{form.name}}' },
            { kind: 'send_email', to: { kind: 'formula', expr: 'form.email' } },
            { kind: 'navigate', screenId: { not: 'a string' } },
            { kind: 'navigate', screenId: 'scr_gone' },
            { kind: 'create_record', tableId: 'tbl_unknown' },
            { kind: 'run_automation', automationId: null },
            { kind: 'wait', seconds: { kind: 'formula', expr: 'vars.n' } },
            { kind: 'set_variable', name: 'a weird name!' },
            { kind: 'open_modal', modalId: 'cmp_gone' },
        ];
        for (const step of odd) {
            const text = say(step);
            expect(text).not.toMatch(/undefined|\[object|form\.|vars\.|\{|\}/);
            expect(text.length).toBeGreaterThan(3);
        }
        expect(say(odd[0])).toBe('shows a message');
        expect(say(odd[2])).toBe('sends an e-mail');
        expect(say(odd[4])).toBe('opens another screen');
        expect(say(odd[6])).toBe('starts an automation');
        expect(say(odd[7])).toBe('waits a moment');
    });

    it('works without the lists a caller may not have', () => {
        expect(say({ kind: 'create_record', tableId: 'tbl_req' }, { t: tEn } as typeof ctx)).toBe('adds a row');
        expect(say({ kind: 'navigate', screenId: 'scr_thanks' }, { t: tEn } as typeof ctx)).toBe('opens another screen');
    });

    it('falls back to the lower-cased label of a kind with no phrase, then to the raw kind', () => {
        expect(say({ kind: 'what_is_this' })).toBe('what_is_this');
        expect(say({})).toBe('does something');
        expect(say(null)).toBe('does something');
    });
});

describe('stepPhrase: Dutch, through the real dictionary', () => {
    const nl = { ...ctx, t: tNl };

    it('reads naturally with the same specifics', () => {
        expect(say({ kind: 'create_record', tableId: 'tbl_req' }, nl)).toBe('voegt een rij toe aan Requests');
        expect(say({ kind: 'navigate', screenId: 'scr_thanks' }, nl)).toBe('opent het scherm Thanks');
        expect(say({ kind: 'wait', seconds: 3 }, nl)).toBe('wacht 3 seconden');
        expect(say({ kind: 'condition' }, nl)).toBe('kiest tussen paden');
    });
});
