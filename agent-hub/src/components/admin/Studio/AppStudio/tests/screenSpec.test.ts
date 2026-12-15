import { describe, expect, it } from 'vitest';
import { screenFormOf, withScreenForm } from './screenSpec';
import type { ScreenForm } from './screenSpec';

const FORM: ScreenForm = { screenId: 's1', as: 'persona:rep', viewport: 'desktop', journey: [], shows: '', reach: false, baseline: false };

describe('the form of a screen test', () => {
    it('reads a spec into the parts of the form', () => {
        const form = screenFormOf('s1', {
            as: 'persona:rep', viewport: 'mobile', reach: true, baseline: true,
            journey: [{ click: 'btn' }, { fill: 'name', value: 'Ann' }, { waitFor: { node: 'done' } }, { waitFor: { text: 'Saved' } }],
            expect: [{ path: 'dom.text', op: 'contains', value: 'Welcome' }],
        });
        expect(form).toEqual({
            screenId: 's1', as: 'persona:rep', viewport: 'mobile', reach: true, baseline: true, shows: 'Welcome',
            journey: [
                { kind: 'click', node: 'btn', value: '' }, { kind: 'fill', node: 'name', value: 'Ann' },
                { kind: 'waitNode', node: 'done', value: '' }, { kind: 'waitText', node: '', value: 'Saved' },
            ],
        });
    });

    it('writes the form into the spec and keeps what the form does not show', () => {
        const spec = { mock: { act_a: { 'steps[0]': { ok: true } } }, given: { orders: [{ customer: 'X' }] }, expect: [{ path: 'rows.orders.count', op: 'eq', value: 2 }, { path: 'dom.text', op: 'contains', value: 'old' }] };
        const out = withScreenForm(spec, { ...FORM, shows: 'new', journey: [{ kind: 'click', node: 'btn', value: '' }], reach: true });
        expect(out).toEqual({
            spec: {
                mock: spec.mock, given: spec.given, as: 'persona:rep', journey: [{ click: 'btn' }], reach: true,
                expect: [{ path: 'dom.text', op: 'contains', value: 'new' }, { path: 'rows.orders.count', op: 'eq', value: 2 }],
            },
        });
    });

    it('preserves local selection and download assertions when saving a screen test', () => {
        const journey = [{ pickFiles: 'files', files: ['one.txt', 'two.csv'] }, { download: 'queue', name: 'documents.zip' }];
        const spec = { journey, expect: [{ path: 'dom.text', op: 'contains', value: 'two.csv' }] };
        const form = screenFormOf('scr_1', spec);
        expect(withScreenForm(spec, form)).toEqual({ spec });
        form.journey[0].value = ' ';
        expect(withScreenForm(spec, form)).toEqual({ missing: 'journey' });
    });

    it('leaves the default window size and the unchecked comparisons out of the spec', () => {
        const out = withScreenForm({}, { ...FORM, as: '', shows: 'x' });
        expect(out).toEqual({ spec: { journey: [], expect: [{ path: 'dom.text', op: 'contains', value: 'x' }] } });
    });

    it('is not ready without a check or a look to compare with, nor with a step that names nothing', () => {
        expect(withScreenForm({}, FORM)).toEqual({ missing: 'checks' });
        expect(withScreenForm({}, { ...FORM, baseline: true })).toHaveProperty('spec');
        expect(withScreenForm({}, { ...FORM, shows: 'x', journey: [{ kind: 'click', node: '', value: '' }] })).toEqual({ missing: 'journey' });
        expect(withScreenForm({}, { ...FORM, shows: 'x', journey: [{ kind: 'waitText', node: '', value: ' ' }] })).toEqual({ missing: 'journey' });
    });
});
