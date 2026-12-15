import { render, screen, fireEvent, cleanup, Matcher } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useState } from 'react';
import { typeInEditor } from '@/test/refEditor';
import ToolInputForm from './ToolInputForm';
import { VariablePickerProvider } from './VariablePickerContext';
import userEvent from '@testing-library/user-event';

/**
 * Set/layer_output field-NAME editing — node-audit B12 + user report.
 *
 * The old name input renamed the map key on every keystroke (row remount →
 * focus loss per character) and accepted native text drops, which landed the
 * FULL binding path as the field name — dots make the resulting output key
 * unbindable downstream, and the value stayed bound to the wrong thing.
 */
function renderSetFields(fields: Record<string,unknown>|undefined, onChange = vi.fn()) {
    const utils = render(
        <VariablePickerProvider groups={[]} previewSample={null} stepLabelById={new Map()}>
            <ToolInputForm inputs={fields} onChange={onChange} keepEmptyFields allowExtraFields />
        </VariablePickerProvider>,
    );
    return { onChange, ...utils };
}

const nameInput = (value: Matcher) => screen.getByDisplayValue(value);

describe('ToolInputForm — field name commit-on-blur', () => {
    beforeEach(() => cleanup());

    it('typing does NOT rename per keystroke; blur commits once', async () => {
        const user = userEvent.setup();
        const { onChange } = renderSetFields({ greeting: { kind: 'literal', value: 'hi' } });
        const input = nameInput('greeting');
        await user.clear(input);
        await user.type(input, 'salutation');
        expect(onChange).not.toHaveBeenCalled();
        fireEvent.blur(input);
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(Object.keys(onChange.mock.calls[0][0])).toEqual(['salutation']);
    });

    it('clearing the name reverts on blur instead of committing an empty key', async () => {
        const user = userEvent.setup();
        const { onChange } = renderSetFields({ greeting: { kind: 'literal', value: 'hi' } });
        const input = nameInput('greeting');
        await user.clear(input);
        fireEvent.blur(input);
        expect(onChange).not.toHaveBeenCalled();
        expect(screen.getByDisplayValue('greeting')).toBeTruthy();
        expect(screen.getByText(/Name required/)).toBeTruthy();
    });

    it('renaming onto an existing sibling shows an error and commits nothing', async () => {
        const user = userEvent.setup();
        const { onChange } = renderSetFields({
            a: { kind: 'literal', value: '1' },
            b: { kind: 'literal', value: '2' },
        });
        const input = nameInput('a');
        await user.clear(input);
        await user.type(input, 'b');
        fireEvent.blur(input);
        expect(onChange).not.toHaveBeenCalled();
        expect(screen.getByText(/already exists/)).toBeTruthy();
    });

    it('reserved names are refused (the __proto__ silent-vanish trap)', async () => {
        const user = userEvent.setup();
        const { onChange } = renderSetFields({ a: { kind: 'literal', value: '1' } });
        const input = nameInput('a');
        await user.clear(input);
        await user.type(input, '__proto__');
        fireEvent.blur(input);
        expect(onChange).not.toHaveBeenCalled();
        expect(screen.getByText(/reserved name/)).toBeTruthy();
    });

    it('a typed PATH on an empty row adopts it: name = last segment, value = ref (user report)', async () => {
        const user = userEvent.setup();
        const { onChange } = renderSetFields({ field_1: { kind: 'literal', value: '' } });
        const input = nameInput('field_1');
        await user.clear(input);
        await user.type(input, 'steps.act_4d4307a4.output.results[[*].subject');
        fireEvent.blur(input);
        expect(onChange).toHaveBeenCalledTimes(1);
        const next = onChange.mock.calls[0][0];
        expect(next).toEqual({ subject: { kind: 'ref', path: 'steps.act_4d4307a4.output.results[*].subject' } });
    });

    it('a typed PATH on a row with a configured value renames only (never clobbers the binding)', async () => {
        const user = userEvent.setup();
        const bound = { kind: 'ref', path: 'trigger.output.x' };
        const { onChange } = renderSetFields({ field_1: bound });
        const input = nameInput('field_1');
        await user.clear(input);
        await user.type(input, 'steps.s9.output.rows[[*].email');
        fireEvent.blur(input);
        const next = onChange.mock.calls[0][0];
        expect(next.email).toEqual(bound);
        expect(next.field_1).toBeUndefined();
    });

    it('a non-rooted dotted name is de-pathed to its last segment', async () => {
        const user = userEvent.setup();
        const { onChange } = renderSetFields({ a: { kind: 'literal', value: '1' } });
        const input = nameInput('a');
        await user.clear(input);
        await user.type(input, 'some.dotted thing');
        fireEvent.blur(input);
        const next = onChange.mock.calls[0][0];
        // suggestKeyFromPath('some.dotted thing') → identifier-safe tail.
        expect(Object.keys(next)).toHaveLength(1);
        expect(Object.keys(next)[0]).toMatch(/^[A-Za-z0-9_]+$/);
    });
});

function EditableFields() {
    const [inputs, setInputs] = useState<Record<string, unknown>>({ field: { kind: 'literal', value: '' } });
    return <ToolInputForm inputs={inputs} onChange={setInputs} keepEmptyFields />;
}

describe('safe mapping changes', () => {
    beforeEach(() => cleanup());

    it('Tab moves from the new name to the same row’s value, even when its previous name is reused', async () => {
        const user = userEvent.setup();
        render(<EditableFields />);
        const original = nameInput('field');
        await user.clear(original);
        await user.type(original, 'customer');
        await user.tab();
        expect(screen.getByRole('textbox', { name: 'customer value' })).toHaveFocus();
        expect(nameInput('customer')).toBe(original);
        await user.click(screen.getByText('Add field'));
        expect(nameInput('field')).toHaveFocus();
        expect(nameInput('customer')).toBe(original);
        await user.tab();
        expect(screen.getByRole('textbox', { name: 'field value' })).toHaveFocus();
    });

    it('Tab follows a pasted path to the control replacing the literal value', async () => {
        const user = userEvent.setup();
        render(<EditableFields />);
        const original = nameInput('field');
        await user.clear(original);
        await user.type(original, 'trigger.output.subject');
        await user.tab();
        expect(screen.getByTitle('change')).toHaveFocus();
        expect(nameInput('subject')).toBe(original);
    });

    it('keeps every existing binding when a suggested name and its first suffix are both in use', async () => {
        const user = userEvent.setup();
        const existing = { subject: { kind: 'literal', value: 'one' }, subject_2: { kind: 'literal', value: 'two' } };
        const { onChange } = renderSetFields({ ...existing, blank: { kind: 'literal', value: '' } });
        const input = nameInput('blank');
        await user.clear(input);
        await user.type(input, 'trigger.output.subject');
        await user.tab();
        expect(onChange).toHaveBeenCalledWith({ ...existing, subject_3: { kind: 'ref', path: 'trigger.output.subject' } });
    });

    it('adopting a path into its own name retains the downstream key and the displayed name', async () => {
        const user = userEvent.setup();
        const { onChange } = renderSetFields({ subject: { kind: 'literal', value: '' } });
        const input = nameInput('subject');
        await user.clear(input);
        await user.type(input, 'trigger.output.subject{Enter}');
        expect(onChange).toHaveBeenCalledWith({ subject: { kind: 'ref', path: 'trigger.output.subject' } });
        expect(nameInput('subject')).toBe(input);
    });

    it('rejects reserved path names and Escape cancels the edit without committing it', async () => {
        const user = userEvent.setup();
        const { onChange } = renderSetFields({ topic: { kind: 'literal', value: '' } });
        const input = nameInput('topic');
        await user.clear(input);
        await user.type(input, 'trigger.output.constructor{Enter}');
        expect(onChange).not.toHaveBeenCalled();
        expect(input).toHaveAccessibleDescription(/reserved name/);
        await user.click(input);
        await user.keyboard('{Escape}');
        await user.tab();
        expect(nameInput('topic')).toBe(input);
        expect(onChange).not.toHaveBeenCalled();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('commits the latest pending name and value together when Enter leaves the row', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(<ToolInputForm inputs={{}} onChange={onChange} />);
        await user.click(screen.getByText('Add field'));
        typeInEditor(screen.getByPlaceholderText('value'), 'hello');
        const input = nameInput('field');
        await user.clear(input);
        await user.type(input, 'greeting{Enter}');
        expect(onChange).toHaveBeenCalledExactlyOnceWith({ greeting: { kind: 'literal', value: 'hello' } });
    });

    it('keeps an invalid pending input local until corrected, without replacing a declared parameter', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(<ToolInputForm inputs={{}} inputSchema={{ properties: { query: { title: 'query' } } }} onChange={onChange} />);
        await user.click(screen.getByText('Add custom field'));
        const input = nameInput('field');
        await user.clear(input);
        await user.type(input, 'query{Enter}');
        expect(input).toHaveAccessibleDescription(/already exists/);
        expect(onChange).not.toHaveBeenCalled();
        await user.clear(input);
        await user.type(input, 'trigger.output.query{Enter}');
        expect(onChange).toHaveBeenCalledExactlyOnceWith({ query_2: { kind: 'ref', path: 'trigger.output.query' } });
    });

    it('never renames a custom input over a declared parameter, including one still empty', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(<ToolInputForm
            inputs={{ custom: { kind: 'literal', value: 'keep' } }}
            inputSchema={{ properties: { query: { title: 'query' } } }}
            onChange={onChange}
        />);
        const input = nameInput('custom');
        await user.clear(input);
        await user.type(input, 'query{Enter}');
        expect(onChange).not.toHaveBeenCalled();
        expect(input).toHaveAccessibleDescription(/already exists/);
    });
});
