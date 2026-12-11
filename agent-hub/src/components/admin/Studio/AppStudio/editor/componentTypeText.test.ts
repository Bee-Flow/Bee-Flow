import { describe, expect, it } from 'vitest';
import { COMPONENT_TYPE_ENGLISH, componentTypeDescription, componentTypeLabel } from './componentTypeText';
import { types as catalogTypes } from '../runtime/catalogSnapshot.generated.json';

const english = (_key: string | undefined, fallback?: unknown) => String(fallback ?? '');

describe('componentTypeText', () => {
    it('names every component type of the catalog, with the catalog\'s English and a plain line', () => {
        const catalog = catalogTypes as Record<string, { label: string }>;
        expect(Object.keys(COMPONENT_TYPE_ENGLISH).sort()).toEqual(Object.keys(catalog).sort());
        for (const [type, spec] of Object.entries(catalog)) {
            expect(COMPONENT_TYPE_ENGLISH[type], type).toBe(spec.label);
            expect(componentTypeDescription(type, english), type).toMatch(/\.$/);
        }
    });

    it('goes through the translation, and an unknown type keeps a readable name', () => {
        const dutch = (key: string | undefined, fallback?: unknown) => (key === 'studio_editor.components.button.label' ? 'Knop' : String(fallback ?? ''));
        expect(componentTypeLabel('button', dutch)).toBe('Knop');
        expect(componentTypeLabel('not_a_type', english)).toBe('not_a_type');
        expect(componentTypeLabel(null, english)).toBe('Component');
        expect(componentTypeDescription('not_a_type', english)).toBeNull();
    });
});
