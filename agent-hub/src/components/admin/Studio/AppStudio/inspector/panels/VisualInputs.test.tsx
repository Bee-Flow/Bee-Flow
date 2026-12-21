import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import type { VisualPatch } from '@shared/appDefinition/visualDesign.mts';
import { VisualInputs } from './VisualInputs';

it('maps a record key, number, boolean and text from an individual part without opening code', async () => {
    const change = vi.fn();
    const decl = { events: { select: { inputShape: { fields: { key: 'string', page: 'number', keep: 'boolean', caption: 'string' } } } } };
    function Editor() {
        const [value, set] = useState<VisualPatch>({ event: 'select' });
        return <VisualInputs value={value} fields={[{ value: 'item.id', label: 'Record ID' }]} decl={decl}
            update={edits => { change(edits.inputs); set({ ...value, ...edits }); }} />;
    }
    const user = userEvent.setup();
    render(<Editor />);
    const bind = (key: string, value: string) => user.selectOptions(screen.getByRole('combobox', { name: 'Send ' + key }), value);
    await bind('key', 'item.id');
    await bind('page', 'fixed');
    await user.type(screen.getByRole('spinbutton', { name: 'Value for page' }), '7');
    await bind('keep', 'fixed');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Value for keep' }), 'true');
    await bind('caption', 'fixed');
    await user.type(screen.getByRole('textbox', { name: 'Value for caption' }), 'Draft');
    expect(change).toHaveBeenLastCalledWith({
        key: { field: 'item.id' }, page: { fixed: 7 }, keep: { fixed: true }, caption: { fixed: 'Draft' },
    });
    await bind('caption', '');
    expect(change).toHaveBeenLastCalledWith({ key: { field: 'item.id' }, page: { fixed: 7 }, keep: { fixed: true } });
});

it('only offers compatible fields and lets the user reconnect a changed binding', () => {
    const decl = { events: { change: { inputShape: { type: 'number' } } } };
    const value = { event: 'change', inputs: { value: { field: 'item.key' } } };
    const fields = [
        { value: 'item.key', label: 'Label', types: ['string'] },
        { value: 'item.total', label: 'Total', types: ['number'] },
    ];
    render(<VisualInputs value={value} fields={fields} decl={decl} update={vi.fn()} />);
    const source = within(screen.getByRole('combobox', { name: 'Send value' }));
    expect(source.queryByRole('option', { name: 'Label' })).toBeNull();
    expect(source.getByRole('option', { name: 'Total' })).toBeInTheDocument();
    expect(source.getByRole('option', { name: 'Choose another field' })).toBeInTheDocument();
});
