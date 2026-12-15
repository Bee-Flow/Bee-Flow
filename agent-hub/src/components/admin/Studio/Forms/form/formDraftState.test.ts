import { describe, expect, it } from 'vitest';
import { cleanForm, compareQuestions, hasEdits, refreshForm, resolveQuestions } from './formDraftState';
import type { FormDraft } from './useFormDetail';

const saved = (form: FormDraft, draftRevision = 'a', automationId = 'one') => ({
    automationId, draftRevision, definition: { trigger: { form } },
});
const seeded = saved({ title: 'Request', description: 'Introduction', fields: [{ name: 'first' }] });

describe('form edits alongside changes to a workflow', () => {
    it('merges different edits, keeps deletions and takes newer step settings', () => {
        const draft = { title: 'Feedback', fields: [{ name: 'first' }] };
        const latest = { ...seeded.definition.trigger.form, style: { color: 'red' } };
        const state = refreshForm({ ...cleanForm(seeded), draft }, saved(latest, 'b'), true);
        expect(compareQuestions(state)?.conflicts).toEqual([]);
        const result = resolveQuestions(state, true);
        expect(result.detail?.draftRevision).toBe('b');
        expect(result.draft).toEqual({ ...draft, style: latest.style });
        expect(hasEdits(result)).toBe(true);
        expect(hasEdits(resolveQuestions(state, false))).toBe(false);
    });

    it('keeps order-sensitive questions together and never overwrites them silently', () => {
        const original = seeded.definition.trigger.form;
        const draft = { ...original, fields: [{ name: 'first', required: true }] };
        const remote = { ...original, fields: [{ name: 'first' }, { name: 'second' }] };
        const state = refreshForm({ ...cleanForm(seeded), draft }, saved(remote, 'b'), true);
        expect(compareQuestions(state)?.conflicts).toEqual(['fields']);
        expect(state.detail).toEqual(seeded);
        expect(resolveQuestions(state, true).draft).toEqual(draft);
        expect(resolveQuestions(state, false).draft).toEqual(remote);
    });

    it('does not carry editor content across permissions changes or different forms', () => {
        const state = { ...cleanForm(seeded), draft: { title: 'Unsaved' } };
        expect(refreshForm(state, { automationId: 'one' }, true).draft).toBeNull();
        expect(refreshForm(state, saved({ title: 'Other' }, 'c', 'two'), true).draft).toEqual({ title: 'Other' });
    });
});
