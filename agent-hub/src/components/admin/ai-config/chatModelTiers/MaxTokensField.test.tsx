import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';

/**
 * The output-token cap of a tier:
 *   1. an empty field is stored as 0, the model's maximum (it used to snap back
 *      to the default, so "maximum" could not be chosen);
 *   2. a typed number is stored as typed;
 *   3. the selected model's ceiling is shown and bounds the input.
 */

import MaxTokensField, { modelMaxOutput, parseMaxTokens } from './MaxTokensField';

afterEach(cleanup);

function Harness({ initial, modelMax, onChange }: { initial: number | undefined; modelMax: number | null; onChange: (n: number) => void }) {
    const [value, setValue] = useState<number | undefined>(initial);
    return <MaxTokensField value={value} defaultValue={32768} modelMax={modelMax} onChange={n => { setValue(n); onChange(n); }} />;
}

describe('MaxTokensField', () => {
    it('stores an emptied field as 0, the model maximum', async () => {
        const onChange = vi.fn();
        render(<Harness initial={8192} modelMax={128000} onChange={onChange} />);
        const input = screen.getByRole('spinbutton');
        await userEvent.clear(input);
        expect(onChange).toHaveBeenLastCalledWith(0);
        expect(input).toHaveValue(null);
        expect(input).toHaveAttribute('placeholder', 'Model maximum');
    });

    it('stores a typed number as typed', async () => {
        const onChange = vi.fn();
        render(<Harness initial={0} modelMax={null} onChange={onChange} />);
        await userEvent.type(screen.getByRole('spinbutton'), '20000');
        expect(onChange).toHaveBeenLastCalledWith(20000);
    });

    it('shows the model ceiling and bounds the input with it', () => {
        render(<Harness initial={undefined} modelMax={64000} onChange={vi.fn()} />);
        expect(screen.getByRole('spinbutton')).toHaveAttribute('max', '64000');
        expect(screen.getByRole('spinbutton')).toHaveValue(32768);
        expect(screen.getByText(/64,000 for this model/)).toBeInTheDocument();
    });
});

describe('helpers', () => {
    it('reads the ceiling the server stamped on the model', () => {
        expect(modelMaxOutput([{ id: 'a', maxOutput: 64000 }, { id: 'b' }], 'a')).toBe(64000);
        expect(modelMaxOutput([{ id: 'b' }], 'b')).toBeNull();
        expect(modelMaxOutput([], undefined)).toBeNull();
    });

    it('parses empty as the maximum and ignores garbage', () => {
        expect(parseMaxTokens('')).toBe(0);
        expect(parseMaxTokens('4096')).toBe(4096);
        expect(parseMaxTokens('-5')).toBeNull();
    });
});
