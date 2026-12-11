import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StepField } from './StepField';
import type { StepFieldProps } from '../StepSettings.types';

/**
 * modelTier on an AI step: the tier box suggests the tier names by their shown name, Investigate
 * ("swarm") only on ai_generate (the one step it runs in), and says what Investigate costs when chosen.
 */

function renderTier(kind: string, value: unknown) {
    const props = {
        fieldKey: 'modelTier', fs: { type: 'tierChoice', maxLen: 60 }, value, onChange: vi.fn(),
        step: { kind }, definition: { schemaVersion: 2, screens: [], actions: {} }, node: null,
        options: {}, references: {} as StepFieldProps['references'], formFields: [], disabled: false,
    } as StepFieldProps;
    const { container } = render(<StepField {...props} />);
    const suggestions = [...container.querySelectorAll('datalist option')].map((o) => [o.getAttribute('value'), o.textContent]);
    return { suggestions };
}

describe('StepField — modelTier', () => {
    it('ai_generate suggests Investigate next to the other tiers, and explains it once chosen', () => {
        const { suggestions } = renderTier('ai_generate', 'swarm');
        expect(suggestions).toContainEqual(['swarm', 'Investigate']);
        expect(suggestions).toContainEqual(['fast', 'Fast']);
        expect(screen.getByText(/Investigate is slower and costs more/)).toBeTruthy();
        expect(screen.getByRole('combobox', { name: 'Model tier' }).getAttribute('list')).toBeTruthy();
    });

    it('ai_extract does not offer Investigate, and another tier carries no Investigate note', () => {
        const { suggestions } = renderTier('ai_extract', 'fast');
        expect(suggestions.map(([v]) => v)).not.toContain('swarm');
        expect(suggestions).toContainEqual(['thinking', 'Think']);
        expect(screen.queryByText(/Investigate is slower/)).toBeNull();
    });
});
