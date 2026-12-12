import { describe, it, expect } from 'vitest';
import type { AppDefinition } from '../inspector/appDefinition';
import type { TranslateFn } from '@/hooks/useTranslation';
import { addTarget } from './useAddByClick';
import { buildNode } from './dnd';

const definition = {
    screens: [{
        id: 'scr_1',
        sections: [{
            id: 'sec_1',
            children: [
                {
                    id: 'cmp_form', type: 'form', props: {}, style: {},
                    children: [
                        { id: 'cmp_name', type: 'input_text', props: {}, style: {} },
                        { id: 'cmp_send', type: 'button', props: { role: 'submit' }, style: {} },
                    ],
                },
                { id: 'cmp_note', type: 'text', props: {}, style: {} },
            ],
        }],
    }],
} as unknown as AppDefinition;

describe('click-to-add target', () => {
    it('puts a field added while a form is selected inside that form, before its submit button', () => {
        expect(addTarget(definition, 'scr_1', 'cmp_form', 'input_checkbox')).toEqual({ parentId: 'cmp_form', index: 1 });
    });

    it('keeps a field added after a submit button inside the form above that button', () => {
        expect(addTarget(definition, 'scr_1', 'cmp_send', 'input_checkbox')).toEqual({ parentId: 'cmp_form', index: 1 });
    });

    it('puts what is not a field next to the selected form, as before', () => {
        expect(addTarget(definition, 'scr_1', 'cmp_form', 'text')).toEqual({ parentId: 'sec_1', index: 1 });
    });

    it('adds a field at the end of a form whose children hold no submit button', () => {
        const plain = structuredClone(definition) as unknown as { screens: { sections: { children: { children: unknown[] }[] }[] }[] };
        plain.screens[0].sections[0].children[0].children.pop();
        expect(addTarget(plain as unknown as AppDefinition, 'scr_1', 'cmp_form', 'input_checkbox')).toEqual({ parentId: 'cmp_form', index: 1 });
    });
});

describe('starting texts of a new node', () => {
    const dutch = ((key: string, english: string) => ({
        'studio_canvas.default.button_label': 'Knop',
        'studio_canvas.default.checkbox_name': 'akkoord',
        'studio_canvas.default.checkbox_label': 'Ja',
    } as Record<string, string>)[key] ?? english) as unknown as TranslateFn;

    it('are said in the person\'s language', () => {
        expect(buildNode('button', undefined, dutch)?.props).toMatchObject({ label: 'Knop' });
        expect(buildNode('input_checkbox', undefined, dutch)?.props).toMatchObject({ name: 'akkoord', label: 'Ja' });
    });

    it('stay the catalog\'s without a translator', () => {
        expect(buildNode('input_checkbox')?.props).toMatchObject({ name: 'agree', label: 'Yes' });
    });
});
