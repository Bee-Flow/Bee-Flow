// The words a person knows an action by in the Tests view: its name, else what it does, never its id;
// two that read the same get a number. Also what a test is about and the error of a save said by key.

import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/client';
import type { TranslateFn } from '@/hooks/useTranslation';
import { tParams } from '@/test/i18n';
import { actionWordsOf, testAbout, testErrorText } from './actionWords';
import type { ActionInfo } from './testsApi';

/** English from the fallbacks, with the values filled. */
const t = tParams as TranslateFn;

const action = (over: Partial<ActionInfo>): ActionInfo => ({ id: 'a1', name: null, kind: 'sequence', stepCount: 1, stepKinds: ['create_record'], mockable: [], ...over });

describe('actionWordsOf', () => {
    it('a named action by its name; an unnamed one by what it does, never by its id', () => {
        const words = actionWordsOf([action({ id: 'act_named', name: ' Intake ' }), action({ id: 'act_plain' })], t);
        expect(words.act_named).toBe('Intake');
        expect(words.act_plain).not.toContain('act_plain');
        expect(words.act_plain).toMatch(/flow/i);
    });

    it('an unnamed action is called after what runs it: its button, or the screen of its form', () => {
        const words = actionWordsOf([
            action({ id: 'a_btn', stepCount: 3, button: 'Quick ticket' }),
            action({ id: 'a_form', stepCount: 3, form: 'New ticket' }),
            action({ id: 'a_named', name: 'Intake', button: 'Go' }),
        ], t);
        expect(words.a_btn).toBe('The button “Quick ticket”');
        expect(words.a_form).toBe('The form on “New ticket”');
        expect(words.a_named).toBe('Intake');
    });

    it('numbers two actions that read the same', () => {
        const words = actionWordsOf([action({ id: 'a1' }), action({ id: 'a2' })], t);
        expect(words.a2).toBe(`${words.a1} (2)`);
    });

    it('an action of a kind without a word reads as an action without a name', () => {
        expect(actionWordsOf([action({ id: 'zz', kind: 'later_kind', stepCount: 0, stepKinds: [] })], t).zz).toBe('An action without a name');
    });
});

describe('testAbout', () => {
    it('the action words first, else the label said from its key', () => {
        const words = { a1: 'Intake' };
        expect(testAbout({ target: { actionId: 'a1' }, label: 'x', labelKey: 'k', labelValues: {} }, words, t)).toBe('Intake');
        expect(testAbout({ target: {}, label: 'Plain English', labelKey: 'studio_tests.label_unknown_kind', labelValues: {} }, words, t)).toBe('Plain English');
    });
});

describe('testErrorText', () => {
    it('says the error from the key the server sent, else its message, else the fallback', () => {
        const keyed = new ApiError('server English', { status: 400, body: { error: 'server English', details: { key: 'studio_tests.err_x', values: { key: 'scopes' } } } });
        expect(testErrorText(keyed, ((k: string) => (k === 'studio_tests.err_x' ? 'said by key' : k)) as TranslateFn, 'fallback')).toBe('said by key');
        expect(testErrorText(new Error('plain'), t, 'fallback')).toBe('plain');
        expect(testErrorText(null, t, 'fallback')).toBe('fallback');
    });
});
