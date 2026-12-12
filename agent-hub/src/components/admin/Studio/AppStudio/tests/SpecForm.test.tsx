// The simple form of a test at the detail panel's width: every row keeps its controls readable. An
// input row puts where and name side by side and the value on a line of its own over the full width;
// a check puts what it reads over the full width and how and the value under it.

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import SpecEditor from './SpecForm';

const spec = {
    scope: { form: { subject: 'Printer broken' } },
    expect: [{ path: 'wouldWrite.count', op: 'eq', value: 2 }, { path: 'steps[9].nothing', op: 'is', value: 1 }],
};

it('an input row gives the value a full line of its own, and where and name share the line above it', () => {
    render(<SpecEditor text={JSON.stringify(spec)} onChange={vi.fn()} />);
    const row = within(screen.getByTestId('spec-inputs')).getByTestId('spec-input-row');
    expect(row.className).toContain('grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]');
    const value = within(row).getByRole('textbox', { name: 'Value' });
    expect(value).toHaveValue('Printer broken');
    expect(value.className).toContain('col-span-3');
    expect(value.className).toContain('w-full');
    expect(within(row).getByRole('textbox', { name: 'Name' }).className).toContain('w-full');
    // The select fills its column instead of being cut to its content.
    expect(within(row).getByRole('combobox', { name: 'Where' }).parentElement?.className).toContain('w-full');
});

it('a check reads what it checks over the full width, and a path typed by hand gets a line of its own', () => {
    render(<SpecEditor text={JSON.stringify(spec)} onChange={vi.fn()} />);
    const [known, other] = within(screen.getByTestId('spec-expect')).getAllByTestId('spec-expect-row');
    expect(within(known).getByRole('combobox', { name: 'What to check' }).parentElement?.className).toContain('col-span-2');
    expect(within(known).getByRole('textbox', { name: 'Value' }).className).toContain('w-full');
    expect(within(other).getByRole('textbox', { name: 'The path to check' }).className).toContain('col-span-3');
});

it('a yes-or-no outcome is chosen in words, never typed as "true"', async () => {
    const onChange = vi.fn();
    render(<SpecEditor text={JSON.stringify({ expect: [{ path: 'ok', op: 'is', value: true }] })} onChange={onChange} />);
    const row = within(screen.getByTestId('spec-expect')).getByTestId('spec-expect-row');
    expect(within(row).queryByRole('textbox', { name: 'Value' })).toBeNull();
    const value = within(row).getByRole('combobox', { name: 'Value' });
    expect(within(value).getByRole('option', { name: 'yes' })).toHaveProperty('selected', true);
    await userEvent.selectOptions(value, 'no');
    expect(JSON.parse(onChange.mock.lastCall?.[0] as string).expect).toEqual([{ path: 'ok', op: 'is', value: false }]);
});

it('the name of a form value is offered from the fields of the form, and a name the form does not have is said', async () => {
    const action = {
        id: 'act_form', name: null, kind: 'sequence', stepCount: 1, stepKinds: ['create_record'], mockable: [], form: 'New ticket',
        formFields: [{ name: 'subject', label: 'Subject' }, { name: 'priority', label: 'Priority' }],
    };
    const onChange = vi.fn();
    const { rerender } = render(<SpecEditor text={JSON.stringify({ scope: { form: { Subject: 'Printer broken' } }, expect: [] })} onChange={onChange} action={action} />);
    const row = screen.getByTestId('spec-input-row');
    const name = within(row).getByRole('combobox', { name: 'Name' });
    const list = document.getElementById(name.getAttribute('list') ?? '');
    expect([...(list?.querySelectorAll('option') ?? [])].map((o) => o.value)).toEqual(['subject', 'priority']);
    expect(within(row).getByTestId('spec-input-unknown')).toHaveTextContent('The form has no field “Subject”, so the run never reads this value. Its fields: Subject (subject), Priority (priority).');
    rerender(<SpecEditor text={JSON.stringify({ scope: { form: { subject: 'Printer broken' } }, expect: [] })} onChange={onChange} action={action} />);
    expect(screen.queryByTestId('spec-input-unknown')).toBeNull();
    // A new value starts as the first field no value fills yet.
    await userEvent.click(screen.getByRole('button', { name: 'Add a value' }));
    expect(JSON.parse(onChange.mock.calls.at(-1)?.[0] as string).scope.form).toEqual({ subject: 'Printer broken', priority: '' });
});
