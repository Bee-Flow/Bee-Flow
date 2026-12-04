import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Checkbox, SearchField, Select, Switch, TextField } from './fields';

describe('the kit form controls', () => {
    it('TextField is an input that takes what is typed', async () => {
        const onChange = vi.fn();
        render(<TextField aria-label="Name" onChange={onChange} />);
        await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Jan');
        expect(onChange).toHaveBeenCalledTimes(3);
    });

    it('Select stays a native select: options are chosen the browser way', async () => {
        function Harness() {
            const [value, setValue] = useState('a');
            return <Select aria-label="Sort" value={value} onChange={(e) => setValue(e.target.value)}><option value="a">A</option><option value="b">B</option></Select>;
        }
        render(<Harness />);
        const select = screen.getByRole('combobox', { name: 'Sort' });
        await userEvent.selectOptions(select, 'b');
        expect(select).toHaveValue('b');
    });

    it('SearchField is named by its label, shows it as the placeholder and reports the text', async () => {
        const onChange = vi.fn();
        render(<SearchField value="" onChange={onChange} label="Filter documents" />);
        const box = screen.getByRole('searchbox', { name: 'Filter documents' });
        expect(box).toHaveAttribute('placeholder', 'Filter documents');
        await userEvent.type(box, 'q');
        expect(onChange).toHaveBeenCalledWith('q');
    });

    it('Switch is a switch: it says its state and flips it, by pointer and by keyboard', async () => {
        const user = userEvent.setup();
        function Harness() {
            const [on, setOn] = useState(false);
            return <Switch checked={on} onChange={setOn} label="Web search" />;
        }
        render(<Harness />);
        const sw = screen.getByRole('switch', { name: 'Web search' });
        expect(sw).toHaveAttribute('aria-checked', 'false');
        await user.click(sw);
        expect(sw).toHaveAttribute('aria-checked', 'true');
        sw.focus();
        await user.keyboard(' ');
        expect(sw).toHaveAttribute('aria-checked', 'false');
    });

    it('Switch takes an id, so a label elsewhere names it and a click on the label moves it once', async () => {
        const onChange = vi.fn();
        render(<><label htmlFor="sw-web">Web search</label><Switch id="sw-web" checked={false} onChange={onChange} /></>);
        const sw = screen.getByRole('switch', { name: 'Web search' });
        expect(sw).toHaveAttribute('id', 'sw-web');
        await userEvent.click(screen.getByText('Web search'));
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith(true);
    });

    it('Switch that is disabled does nothing', async () => {
        const onChange = vi.fn();
        render(<Switch checked={false} onChange={onChange} label="Off" disabled />);
        await userEvent.click(screen.getByRole('switch'));
        expect(onChange).not.toHaveBeenCalled();
    });

    it('Checkbox is a real checkbox', async () => {
        const onChange = vi.fn();
        render(<Checkbox aria-label="Select Notulen" onChange={onChange} />);
        const box = screen.getByRole('checkbox', { name: 'Select Notulen' });
        await userEvent.click(box);
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(box).toBeChecked();
    });
});
