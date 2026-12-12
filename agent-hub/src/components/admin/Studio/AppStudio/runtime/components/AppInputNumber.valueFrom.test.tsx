import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import AppForm from './AppForm';
import AppInputNumber from './AppInputNumber';
import { RuntimeProvider, DEFAULT_RUNTIME, buildScope } from '../RuntimeContext';
import userEvent from '@testing-library/user-event';
import { TranslationContext } from '@/hooks/useTranslation';
import { dictionaryTranslation } from '@/test/i18n';

/**
 * valueFrom on a number field (spec: input_number.valueFrom).
 *
 * Text and select could show the value the record already has; a number could
 * not — so a panel for correcting a thickness opened on an empty box next to
 * the thickness it was correcting.
 */

function renderNumber(props = {}, vars = {}, locale = 'en') {
    const node = {
        id: 'cmp_n', type: 'input_number',
        props: { name: 'dikte_mm', label: 'Dikte', ...props },
        style: { span: 12 },
    };
    const formNode = {
        id: 'cmp_form', type: 'form', visible: true,
        props: { name: 'line', submitLabel: 'Save', showReset: false },
        style: { span: 12, gap: 3, padding: 0 },
        children: [node],
    };
    const scope = buildScope({ vars });
    return render(
        <TranslationContext.Provider value={dictionaryTranslation({}, locale)}>
            <RuntimeProvider value={{ ...DEFAULT_RUNTIME, mode: 'run', scope }}>
                <AppForm node={formNode}><AppInputNumber node={node} /></AppForm>
            </RuntimeProvider>
        </TranslationContext.Provider>,
    );
}

describe('AppInputNumber — valueFrom', () => {
    it('opens on the value the record already has', () => {
        const { container } = renderNumber(
            { valueFrom: { kind: 'formula', expr: 'vars.regel.dikte_mm' } },
            { regel: { dikte_mm: 12 } },
        );
        expect((container.querySelector('input') as HTMLInputElement).value).toBe('12');
    });

    it('leaves the field alone when the binding resolves to nothing', () => {
        const { container } = renderNumber(
            { valueFrom: { kind: 'formula', expr: 'vars.regel.dikte_mm' }, defaultValue: 3 },
            { regel: { dikte_mm: null } },
        );
        expect((container.querySelector('input') as HTMLInputElement).value).toBe('3');
    });

    it('stays editable after the push', async () => {
        const user = userEvent.setup();
        const { container } = renderNumber(
            { valueFrom: { kind: 'formula', expr: 'vars.regel.dikte_mm' } },
            { regel: { dikte_mm: 12 } },
        );
        const input = container.querySelector('input');
        await user.clear(input!);
        await user.type(input!, '8');
        expect(input!.value).toBe('8');
    });

    it('in a Dutch session shows and reads a decimal comma', async () => {
        const user = userEvent.setup();
        const { container, queryByRole } = renderNumber(
            { valueFrom: { kind: 'formula', expr: 'vars.regel.dikte_mm' } },
            { regel: { dikte_mm: 12.5 } },
            'nl',
        );
        const input = container.querySelector('input')!;
        expect(input.value).toBe('12,5');
        await user.clear(input);
        await user.type(input, '1.250,75');
        expect(input.value).toBe('1.250,75');
        expect(input.getAttribute('aria-invalid')).toBeNull();
        // A point with other than three digits after it can only be a decimal point.
        await user.clear(input);
        await user.type(input, '12.5');
        expect(input.getAttribute('aria-invalid')).toBeNull();
        expect(input.getAttribute('aria-valuenow')).toBe('12.5');
        await user.clear(input);
        await user.type(input, '1,250.5');
        await user.tab();
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(container.textContent).toContain('Write decimals with “,”, such as 1.234,5.');
        expect(queryByRole('spinbutton')).toBe(input);
    });
});
