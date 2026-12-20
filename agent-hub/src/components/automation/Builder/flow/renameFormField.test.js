// @vitest-environment node
/**
 * Renaming a form question's binding name.
 *
 * The rename is only safe because it is the SAME edit as the rewrite, so most
 * of what is pinned here is the rewrite's aim: it must catch every spelling a
 * binding can use, and must not catch anything that merely looks like one.
 */

import { evaluate } from '@shared/expr/index.mjs';
import { describe, it, expect } from 'vitest';
import { renameFormField, renameFieldPath, isValidFieldName, fieldNameTaken } from './renameFormField';

const def = () => ({
    trigger: {
        id: 'trg',
        type: 'trigger',
        kind: 'form',
        form: {
            title: 'Contact',
            fields: [
                { name: 'naam', type: 'text', label: 'Jouw naam' },
                { name: 'naam_bedrijf', type: 'text', label: 'Bedrijf' },
            ],
        },
    },
    steps: [
        {
            id: 'ai_1',
            type: 'ai_step',
            inputs: {
                who: { kind: 'ref', path: 'trigger.output.naam' },
                greet: { kind: 'template', value: 'Dag {{trigger.output.naam}}, van {{ trigger.output.naam_bedrijf }}' },
                deep: { nested: [{ kind: 'ref', path: 'trigger.output.naam.text' }] },
            },
        },
        {
            id: 'if_1',
            type: 'condition',
            when: { kind: 'expr', value: 'trigger.output.naam == "trigger.output.naam"' },
        },
    ],
    layers: {
        L1: {
            steps: [
                { id: 'ai_2', type: 'ai_step', inputs: { x: { kind: 'ref', path: 'trigger.output["naam"]' } } },
            ],
        },
    },
});

describe('renameFormField — the declaration and the references move together', () => {
    it('renames the field and every binding that points at it', () => {
        const { definition, rewritten, ok } = renameFormField(def(), { base: 'trigger.output', from: 'naam', to: 'contactpersoon' });
        expect(ok).toBe(true);
        expect(definition.trigger.form.fields[0].name).toBe('contactpersoon');
        expect(definition.steps[0].inputs.who.path).toBe('trigger.output.contactpersoon');
        expect(definition.steps[0].inputs.deep.nested[0].path).toBe('trigger.output.contactpersoon.text');
        expect(definition.layers.L1.steps[0].inputs.x.path).toBe('trigger.output["naam"]');
        expect(rewritten).toBe(4);
    });

    it('preserves the answer and branch for quoted keys without touching literal strings', () => {
        const draft = def();
        const expr = 'trigger.output["naam"] == "Alex" && trigger.output.naam == trigger["output"]["naam"]';
        draft.steps.push({ id: 'check', type: 'condition', expr });
        const out = renameFormField(draft, { base: 'trigger.output', from: 'naam', to: 'contact' });
        const next = out.definition.steps.at(-1).expr;
        expect(evaluate(expr, { trigger: { output: { naam: 'Alex' } } })).toBe(true);
        expect(evaluate(next, { trigger: { output: { contact: 'Alex' } } })).toBe(true);
        expect(next).toContain('trigger.output["contact"]');
    });

    it('repoints a call without rewriting the local parameter or the flowlet output', () => {
        const draft = def();
        draft.layers.L1.trigger = { id: 'li', kind: 'layer_input', params: [{ name: 'naam' }] };
        draft.steps.push({ id: 'call', type: 'call_layer', layerKey: 'L1', inputs: { naam: { kind: 'ref', path: 'trigger.output.naam' } } });
        const before = structuredClone(draft.layers);
        const out = renameFormField(draft, { base: 'trigger.output', from: 'naam', to: 'contact' });
        expect(out.definition.layers).toEqual(before);
        expect(out.definition.steps.at(-1).inputs.naam.path).toBe('trigger.output.contact');
    });

    it('never touches a name that merely starts the same', () => {
        // `naam_bedrijf` is a different question; a substring rewrite would
        // quietly repoint it at a field that does not exist.
        const { definition } = renameFormField(def(), { base: 'trigger.output', from: 'naam', to: 'contactpersoon' });
        expect(definition.trigger.form.fields[1].name).toBe('naam_bedrijf');
        expect(definition.steps[0].inputs.greet.value).toBe('Dag {{trigger.output.contactpersoon}}, van {{ trigger.output.naam_bedrijf }}');
    });

    it('leaves string literals inside an expression alone', () => {
        const { definition } = renameFormField(def(), { base: 'trigger.output', from: 'naam', to: 'contactpersoon' });
        expect(definition.steps[1].when.value).toBe('trigger.output.contactpersoon == "trigger.output.naam"');
    });

    it('does not mutate the definition it was given', () => {
        const original = def();
        renameFormField(original, { base: 'trigger.output', from: 'naam', to: 'contactpersoon' });
        expect(original.trigger.form.fields[0].name).toBe('naam');
        expect(original.steps[0].inputs.who.path).toBe('trigger.output.naam');
    });

    it('only renames the page it was asked about', () => {
        // Two questions on two pages can share a slug; they are different
        // answers and a rename of one must leave the other where it is.
        const two = {
            trigger: { id: 'trg', kind: 'form', form: { fields: [{ name: 'antwoord', type: 'text', label: 'A' }] } },
            steps: [
                { id: 'fp_2', type: 'form_page', form: { fields: [{ name: 'antwoord', type: 'text', label: 'B' }] } },
                { id: 'ai_1', type: 'ai_step', inputs: {
                    a: { kind: 'ref', path: 'trigger.output.antwoord' },
                    b: { kind: 'ref', path: 'steps.fp_2.output.antwoord' },
                } },
            ],
        };
        const { definition, rewritten } = renameFormField(two, { base: 'steps.fp_2.output', from: 'antwoord', to: 'adres' });
        expect(rewritten).toBe(1);
        expect(definition.steps[0].form.fields[0].name).toBe('adres');
        expect(definition.trigger.form.fields[0].name).toBe('antwoord');
        expect(definition.steps[1].inputs.a.path).toBe('trigger.output.antwoord');
        expect(definition.steps[1].inputs.b.path).toBe('steps.fp_2.output.adres');
    });

    it('leaves a literal payload verbatim — it ships as typed', () => {
        const d = { trigger: { kind: 'form', form: { fields: [{ name: 'naam', type: 'text', label: 'N' }] } },
            steps: [{ id: 's', inputs: { note: { kind: 'literal', value: 'zie trigger.output.naam' } } }] };
        const { definition } = renameFormField(d, { base: 'trigger.output', from: 'naam', to: 'x' });
        expect(definition.steps[0].inputs.note.value).toBe('zie trigger.output.naam');
    });

    it('refuses a name the server would reject, and changes nothing', () => {
        for (const bad of ['1naam', '_naam', 'met spatie', 'met-streep', '', 'x'.repeat(61)]) {
            const out = renameFormField(def(), { base: 'trigger.output', from: 'naam', to: bad });
            expect(out.ok).toBe(false);
            expect(out.rewritten).toBe(0);
            expect(out.definition.trigger.form.fields[0].name).toBe('naam');
        }
    });

    it('renaming to the same name is a no-op, not an error', () => {
        const out = renameFormField(def(), { base: 'trigger.output', from: 'naam', to: 'naam' });
        expect(out.ok).toBe(true);
        expect(out.rewritten).toBe(0);
    });
});

describe('renameFieldPath — whole segments only', () => {
    it('matches the field at the end, before a dot, and before a bracket', () => {
        expect(renameFieldPath('trigger.output.a', 'trigger.output', 'a', 'b')).toBe('trigger.output.b');
        expect(renameFieldPath('trigger.output.a.text', 'trigger.output', 'a', 'b')).toBe('trigger.output.b.text');
        expect(renameFieldPath('trigger.output.a[0]', 'trigger.output', 'a', 'b')).toBe('trigger.output.b[0]');
        expect(renameFieldPath("trigger.output['a']", 'trigger.output', 'a', 'b')).toBe("trigger.output['b']");
    });

    it('refuses a longer name, a different base, and a non-string', () => {
        expect(renameFieldPath('trigger.output.abc', 'trigger.output', 'a', 'b')).toBe('trigger.output.abc');
        expect(renameFieldPath('steps.x.output.a', 'trigger.output', 'a', 'b')).toBe('steps.x.output.a');
        expect(renameFieldPath('trigger.headers.a', 'trigger.output', 'a', 'b')).toBe('trigger.headers.a');
        expect(renameFieldPath(null, 'trigger.output', 'a', 'b')).toBe(null);
    });
});

describe('the guards around the gesture', () => {
    it('isValidFieldName mirrors the server PARAM_NAME_RE', () => {
        expect(isValidFieldName('naam')).toBe(true);
        expect(isValidFieldName('naam_2')).toBe(true);
        expect(isValidFieldName('_naam')).toBe(false);
        expect(isValidFieldName('2naam')).toBe(false);
    });

    it('a name already used on the page is taken — the server would drop one of them', () => {
        const fields = [{ name: 'a' }, { name: 'b' }];
        expect(fieldNameTaken(fields, 'b', 'a')).toBe(true);
        expect(fieldNameTaken(fields, 'a', 'a')).toBe(false);
        expect(fieldNameTaken(fields, 'c', 'a')).toBe(false);
    });
});

describe('renameFormField — conditions on the same page', () => {
    const pageDef = () => ({
        trigger: {
            id: 'trg',
            type: 'trigger',
            kind: 'form',
            form: {
                title: 'Request',
                fields: [
                    { name: 'contact', type: 'radio', label: 'Contact', options: ['email', 'phone'] },
                    { name: 'contact_note', type: 'text', label: 'Note' },
                    { name: 'address', type: 'email', label: 'E-mail', showIf: 'form.contact == "email" && !isEmpty(form.contact_note)' },
                    { name: 'phone', type: 'text', label: 'Phone', showIf: 'form.contact == "phone" || form.contact == "form.contact"' },
                ],
            },
        },
        steps: [],
    });

    it('rewrites form.<name> in the showIf of the other questions, whole segments and literals aside', () => {
        const out = renameFormField(pageDef(), { base: 'trigger.output', from: 'contact', to: 'channel' });
        expect(out.ok).toBe(true);
        const [channel, note, address, phone] = out.definition.trigger.form.fields;
        expect(channel.name).toBe('channel');
        expect(note.name).toBe('contact_note');
        expect(address.showIf).toBe('form.channel == "email" && !isEmpty(form.contact_note)');
        expect(phone.showIf).toBe('form.channel == "phone" || form.channel == "form.contact"');
        expect(out.rewritten).toBe(2);
    });

    it('leaves another page alone', () => {
        const d = {
            ...pageDef(),
            steps: [{ id: 'fp1', type: 'form_page', form: { fields: [{ name: 'a', type: 'text' }, { name: 'b', type: 'text', showIf: 'form.contact == "x"' }] } }],
        };
        const out = renameFormField(d, { base: 'trigger.output', from: 'contact', to: 'channel' });
        expect(out.definition.steps[0].form.fields[1].showIf).toBe('form.contact == "x"');
    });

    it('works on a later page too, and does not mutate its argument', () => {
        const d = { trigger: { id: 'trg', type: 'trigger' }, steps: [{ id: 'fp1', type: 'form_page', form: { fields: [{ name: 'kind', type: 'radio' }, { name: 'why', type: 'text', showIf: 'form.kind == "x"' }] } }] };
        const before = JSON.stringify(d);
        const out = renameFormField(d, { base: 'steps.fp1.output', from: 'kind', to: 'category' });
        expect(out.definition.steps[0].form.fields.map((f) => f.showIf ?? f.name)).toEqual(['category', 'form.category == "x"']);
        expect(JSON.stringify(d)).toBe(before);
    });
});

describe('renameFormField — references without a binding wrapper', () => {
    const plain = {
        trigger: { id: 'trg', type: 'trigger', kind: 'form', form: { fields: [{ name: 'naam' }, { name: 'naam_bedrijf' }] } },
        steps: [
            { id: 'c1', type: 'condition', expr: 'trigger.output.naam == "trigger.output.naam" && trigger.output.naam_bedrijf != ""' },
            { id: 'sw', type: 'switch', cases: [{ name: 'a', expr: 'contains(trigger.output.naam, "x")' }] },
            { id: 'lp', type: 'loop', overRef: 'trigger.output.naam', body: [{ id: 'b', type: 'ai_step', prompt: 'Greet {{ trigger.output.naam }} of {{trigger.output.naam_bedrijf}}' }] },
            { id: 'ex', type: 'data_extraction', sourceRef: 'trigger.output.naam.text', arrayRef: 'trigger.output.naam_bedrijf' },
            { id: 'n1', type: 'notification', title: 'About trigger.output.naam', body: 'Dag {{trigger.output.naam}}', pinnedOutput: { body: 'Dag {{trigger.output.naam}}', ref: 'trigger.output.naam' } },
        ],
    };

    it('rewrites expressions, whole reference paths and {{…}} placeholders, and nothing else', () => {
        const out = renameFormField(plain, { base: 'trigger.output', from: 'naam', to: 'contact' });
        const [c1, sw, lp, ex, n1] = out.definition.steps;
        expect(c1.expr).toBe('trigger.output.contact == "trigger.output.naam" && trigger.output.naam_bedrijf != ""');
        expect(sw.cases[0].expr).toBe('contains(trigger.output.contact, "x")');
        expect(lp.overRef).toBe('trigger.output.contact');
        expect(lp.body[0].prompt).toBe('Greet {{ trigger.output.contact }} of {{trigger.output.naam_bedrijf}}');
        expect(ex).toMatchObject({ sourceRef: 'trigger.output.contact.text', arrayRef: 'trigger.output.naam_bedrijf' });
        // Prose that names the path is not a reference; a pinned output is data from a run.
        expect(n1.title).toBe('About trigger.output.naam');
        expect(n1.body).toBe('Dag {{trigger.output.contact}}');
        expect(n1.pinnedOutput).toEqual(plain.steps[4].pinnedOutput);
        expect(out.rewritten).toBe(6);
    });
});
