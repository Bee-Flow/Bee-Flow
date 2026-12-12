import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import AppRenderer from '../AppRenderer';
import AppButton from './AppButton';
import AppForm from './AppForm';
import AppInputCheckbox from './AppInputCheckbox';
import AppInputMultiselect from './AppInputMultiselect';
import AppInputNumber from './AppInputNumber';
import AppInputRelation from './AppInputRelation';
import { CANDIDATE_LIMIT } from './AppInputRelation';
import AppInputRichtext from './AppInputRichtext';
import AppInputSelect from './AppInputSelect';
import { dataCacheKey } from '../resolveBinding';
import { RuntimeProvider, buildScope, DEFAULT_RUNTIME } from '../RuntimeContext';

/**
 * The four ways a form could accept — or block — the wrong thing.
 *
 * Every case here is a silent one: nothing crashed, nothing was logged, and the
 * screen looked entirely normal while the submitted payload was wrong (or the
 * submit button could never be reached at all).
 */

const formNode = (children, props = {}) => ({
    id: 'cmp_form', type: 'form', visible: true, onSubmit: 'act_submit',
    props: { name: 'f', submitLabel: 'Send', showReset: false, ...props },
    style: { span: 12, gap: 3, padding: 0 },
    children,
});

function renderForm(children, inputEls, formProps) {
    const runAction = vi.fn();
    const value = {
        ...DEFAULT_RUNTIME, mode: 'run', runAction,
        scope: buildScope({ now: '2020-01-01T00:00:00.000Z' }),
    };
    const utils = render(
        <RuntimeProvider value={value}>
            <AppForm node={formNode(children, formProps)}>{inputEls}</AppForm>
        </RuntimeProvider>,
    );
    return { runAction, ...utils };
}

const numberNode = (props) => ({
    id: 'cmp_num', type: 'input_number', visible: true, style: { span: 6 },
    props: { name: 'amount', label: 'Amount', ...props },
});

describe('AppInputNumber — bounds and bad input', () => {
    // min/max were handed to the DOM only, and the form renders `noValidate`,
    // so the two props the spec advertises enforced exactly nothing.
    it('rejects a value outside min/max on submit', async () => {
        const user = userEvent.setup();
        const node = numberNode({ min: 1, max: 10 });
        const { runAction, getByLabelText, getByText } = renderForm([node], <AppInputNumber node={node} />);
        await user.clear(getByLabelText('Amount'));
        await user.type(getByLabelText('Amount'), '500');
        await user.click(getByText('Send'));
        expect(runAction).not.toHaveBeenCalled();
        expect(getByText('Enter 10 or less.')).toBeTruthy();
    });

    it('lets a value inside the bounds through', async () => {
        const user = userEvent.setup();
        const node = numberNode({ min: 1, max: 10 });
        const { runAction, getByLabelText, getByText } = renderForm([node], <AppInputNumber node={node} />);
        // Nothing below zero: the phone's decimal keypad fits.
        expect(getByLabelText('Amount').getAttribute('inputmode')).toBe('decimal');
        await user.clear(getByLabelText('Amount'));
        await user.type(getByLabelText('Amount'), '7');
        await user.click(getByText('Send'));
        expect(runAction).toHaveBeenCalledWith('act_submit', expect.objectContaining({
            formValues: expect.objectContaining({ amount: 7 }),
        }));
    });

    // A text that is no number stays in the box as typed, and the field says why once the
    // person leaves it, instead of silently storing nothing; never at each key.
    it('says what is wrong when the field is left, instead of silently storing nothing', async () => {
        const user = userEvent.setup();
        const node = numberNode({});
        const { getByLabelText, getByText, queryByText } = renderForm([node], <AppInputNumber node={node} />);
        const input = getByLabelText('Amount');
        await user.clear(input);
        await user.type(input, '3x');
        expect(input.value).toBe('3x');
        expect(queryByText('Enter a number, such as 1,234.5.')).toBeNull();
        await user.tab();
        expect(getByText('Enter a number, such as 1,234.5.')).toBeTruthy();
    });

    // "12,5" in English is twelve and a half (a lone comma, not three digits after it); a
    // text wholly in another language's signs is refused with how to write decimals.
    it('reads a lone decimal comma, and refuses another language\'s signs with how to write decimals', async () => {
        const user = userEvent.setup();
        const node = numberNode({});
        const { runAction, getByLabelText, getByText } = renderForm([node], <AppInputNumber node={node} />);
        await user.clear(getByLabelText('Amount'));
        await user.type(getByLabelText('Amount'), '1.250,5');
        await user.click(getByText('Send'));
        expect(runAction).not.toHaveBeenCalled();
        expect(getByText('This is written with the signs of another language. Write decimals with “.”, such as 1,234.5.')).toBeTruthy();
        await user.clear(getByLabelText('Amount'));
        await user.type(getByLabelText('Amount'), '12,5');
        await user.click(getByText('Send'));
        expect(runAction).toHaveBeenCalledWith('act_submit', expect.objectContaining({ formValues: expect.objectContaining({ amount: 12.5 }) }));
    });

    // The box is text now, so the browser checks nothing: an empty required number is the form's refusal.
    it('refuses an empty required number on submit', async () => {
        const user = userEvent.setup();
        const node = numberNode({ required: true });
        const { runAction, getByLabelText, getByText } = renderForm([node], <AppInputNumber node={node} />);
        await user.clear(getByLabelText(/Amount/));
        await user.click(getByText('Send'));
        expect(runAction).not.toHaveBeenCalled();
        expect(getByText('This field is required.')).toBeTruthy();
    });

    // A phone's decimal keypad has no minus key: a field that may go below zero gets the full
    // keyboard; a screen reader hears a number box with its bounds; "-" on its way is no error.
    it('takes a negative number, says its bounds to a screen reader, and sends a number', async () => {
        const user = userEvent.setup();
        const node = numberNode({ min: -10, max: 10 });
        const { runAction, getByRole, getByText, queryByText } = renderForm([node], <AppInputNumber node={node} />);
        const input = getByRole('spinbutton', { name: 'Amount' });
        expect([input.getAttribute('inputmode'), input.getAttribute('aria-valuemin'), input.getAttribute('aria-valuemax')]).toEqual(['text', '-10', '10']);
        await user.clear(input);
        await user.type(input, '-');
        expect(queryByText(/Enter a number/)).toBeNull();
        await user.type(input, '5');
        expect(input.getAttribute('aria-valuenow')).toBe('-5');
        await user.click(getByText('Send'));
        expect(runAction).toHaveBeenCalledWith('act_submit', expect.objectContaining({ formValues: expect.objectContaining({ amount: -5 }) }));
    });
});

describe('AppInputSelect — a value that matches no option', () => {
    const node = {
        id: 'cmp_sel', type: 'input_select', visible: true, style: { span: 6 },
        props: {
            name: 'status', label: 'Status', defaultValue: null,
            options: [{ value: 'open', label: 'Open' }, { value: 'resolved', label: 'Resolved' }],
            valueFrom: { kind: 'static', value: 'awaiting_user' },
        },
    };

    // The control fell back to '' and showed the placeholder while the form
    // still held (and submitted) the hidden value.
    it('shows the held value rather than the placeholder', async () => {
        const { getByLabelText } = renderForm([node], <AppInputSelect node={node} />);
        await waitFor(() => expect(getByLabelText('Status').value).toBe('awaiting_user'));
        expect(screen.getByText('awaiting_user')).toBeTruthy();
    });

    it('submits the value it is showing', async () => {
        const user = userEvent.setup();
        const { runAction, getByLabelText, getByText } = renderForm([node], <AppInputSelect node={node} />);
        await waitFor(() => expect(getByLabelText('Status').value).toBe('awaiting_user'));
        await user.click(getByText('Send'));
        expect(runAction).toHaveBeenCalledWith('act_submit', expect.objectContaining({
            formValues: expect.objectContaining({ status: 'awaiting_user' }),
        }));
    });
});

describe('AppInputMultiselect — a scalar pushed into a list field', () => {
    const node = {
        id: 'cmp_ms', type: 'input_multiselect', visible: true, style: { span: 6 },
        props: {
            name: 'tags', label: 'Tags', defaultValue: [],
            options: [{ value: 'urgent', label: 'Urgent' }, { value: 'billing', label: 'Billing' }, { value: 'vip', label: 'VIP' }],
            valueFrom: { kind: 'static', value: 'urgent,billing' },
        },
    };

    it('reads a comma string as the two chips it means', async () => {
        renderForm([node], <AppInputMultiselect node={node} />);
        await waitFor(() => expect(screen.getByLabelText('Tags selected')).toBeTruthy());
        expect(screen.getByLabelText('Remove Urgent')).toBeTruthy();
        expect(screen.getByLabelText('Remove Billing')).toBeTruthy();
    });

    // Submitting untouched used to send the raw string where the automation
    // expected an array — and adding one chip replaced the whole value.
    it('submits an array, and adding a chip keeps what was already there', async () => {
        const user = userEvent.setup();
        const { runAction } = renderForm([node], <AppInputMultiselect node={node} />);
        await waitFor(() => expect(screen.getByLabelText('Remove Urgent')).toBeTruthy());
        await user.selectOptions(screen.getByLabelText('Add to Tags'), 'vip');
        await user.click(screen.getByText('Send'));
        expect(runAction).toHaveBeenCalledWith('act_submit', expect.objectContaining({
            formValues: expect.objectContaining({ tags: ['urgent', 'billing', 'vip'] }),
        }));
    });
});

describe('AppForm — a submit button wired to nothing', () => {
    it('is disabled and says so, instead of swallowing the click', () => {
        const node = numberNode({});
        const runAction = vi.fn();
        const value = { ...DEFAULT_RUNTIME, mode: 'run', runAction, scope: buildScope({}) };
        const bare = { ...formNode([node]), onSubmit: null };
        render(
            <RuntimeProvider value={value}>
                <AppForm node={bare}><AppInputNumber node={node} /></AppForm>
            </RuntimeProvider>,
        );
        const btn = screen.getByText('Send').closest('button');
        expect(btn.disabled).toBe(true);
        expect(btn.getAttribute('data-app-submit-inert')).toBe('true');
    });
});

// ── Whole-screen cases (they need AppRenderer's gates) ──────────────────────

function screenDef(children) {
    return {
        schemaVersion: 2,
        meta: { name: 'T', description: '', icon: 'LayoutGrid' },
        theme: { primary: '#0F766E', radius: 'md', density: 'comfortable', fontScale: 'md', appearance: 'auto' },
        homeScreenId: 'scr_t',
        screens: [{
            id: 'scr_t', name: 'T', icon: null, showInNav: true, maxWidth: 'medium',
            sections: [{ id: 'sec_t', style: { padding: 4, gap: 3, background: 'none' }, children }],
        }],
        actions: { act_submit: { kind: 'toast', message: 'ok' } },
    };
}

const textField = (id, name, label, extra = {}) => ({
    id, type: 'input_text', visible: true, style: { span: 12 },
    props: { name, label, inputType: 'text', required: true }, ...extra,
});

describe('AppForm — a required field the author switched off', () => {
    // enabledWhen:false renders the field inert (pointer-events:none + inert),
    // but it still mounted and still registered as required — so submit failed
    // on a control nobody could focus and the form could never be sent.
    it('does not block submit on a disabled required field', async () => {
        const user = userEvent.setup();
        const runAction = vi.fn();
        const def = screenDef([{
            id: 'cmp_form', type: 'form', visible: true, onSubmit: 'act_submit',
            props: { name: 'f', submitLabel: 'Send' }, style: { span: 12, gap: 3, padding: 0 },
            children: [textField('cmp_po', 'po', 'PO number', { enabledWhen: 'false' })],
        }]);
        render(<AppRenderer definition={def} screenId="scr_t" mode="run" runAction={runAction} />);
        await user.click(screen.getByText('Send'));
        expect(screen.queryByText('This field is required.')).toBeNull();
        expect(runAction).toHaveBeenCalled();
    });

    it('still blocks on an enabled one', async () => {
        const user = userEvent.setup();
        const runAction = vi.fn();
        const def = screenDef([{
            id: 'cmp_form', type: 'form', visible: true, onSubmit: 'act_submit',
            props: { name: 'f', submitLabel: 'Send' }, style: { span: 12, gap: 3, padding: 0 },
            children: [textField('cmp_po', 'po', 'PO number')],
        }]);
        render(<AppRenderer definition={def} screenId="scr_t" mode="run" runAction={runAction} />);
        await user.click(screen.getByText('Send'));
        expect(screen.getByText('This field is required.')).toBeTruthy();
        expect(runAction).not.toHaveBeenCalled();
    });
});

describe('AppForm — a required field on a tab nobody opened', () => {
    const tabbedForm = () => screenDef([{
        id: 'cmp_form', type: 'form', visible: true, onSubmit: 'act_submit',
        props: { name: 'f', submitLabel: 'Send' }, style: { span: 12, gap: 3, padding: 0 },
        children: [{
            id: 'cmp_tabs', type: 'tabs', visible: true, props: {}, style: { span: 12, gap: 3, padding: 0 },
            children: [
                {
                    id: 'cmp_t1', type: 'tab', visible: true, props: { label: 'General', icon: null }, style: { gap: 3, padding: 0 },
                    children: [textField('cmp_ref', 'ref', 'Reference')],
                },
                {
                    id: 'cmp_t2', type: 'tab', visible: true, props: { label: 'Billing', icon: null }, style: { gap: 3, padding: 0 },
                    children: [textField('cmp_inv', 'invoice_ref', 'Invoice reference')],
                },
            ],
        }],
    }]);

    // Only the active panel used to render, so tab 2's field never registered:
    // submitting from tab 1 skipped it entirely and the record was created
    // without the mandatory value, silently.
    it('blocks submit and surfaces the tab that holds it', async () => {
        const user = userEvent.setup();
        const runAction = vi.fn();
        render(<AppRenderer definition={tabbedForm()} screenId="scr_t" mode="run" runAction={runAction} />);
        await user.clear(screen.getByLabelText(/^Reference/));
        await user.type(screen.getByLabelText(/^Reference/), 'A-1');
        await user.click(screen.getByText('Send'));

        expect(runAction).not.toHaveBeenCalled();
        // The error is on Billing, so Billing is what the viewer is now looking at.
        expect(screen.getByRole('tab', { name: 'Billing' }).getAttribute('aria-selected')).toBe('true');
        expect(screen.getByText('This field is required.')).toBeTruthy();
    });

    it('submits every panel once they are filled', async () => {
        const user = userEvent.setup();
        const runAction = vi.fn();
        render(<AppRenderer definition={tabbedForm()} screenId="scr_t" mode="run" runAction={runAction} />);
        await user.clear(screen.getByLabelText(/^Reference/));
        await user.type(screen.getByLabelText(/^Reference/), 'A-1');
        await user.click(screen.getByRole('tab', { name: 'Billing' }));
        await user.clear(screen.getByLabelText(/^Invoice reference/));
        await user.type(screen.getByLabelText(/^Invoice reference/), 'INV-9');
        await user.click(screen.getByText('Send'));

        expect(runAction).toHaveBeenCalledWith('act_submit', expect.objectContaining({
            formValues: expect.objectContaining({ ref: 'A-1', invoice_ref: 'INV-9' }),
        }));
    });
});

describe('AppInputRelation — a candidate query that failed', () => {
    // The component destructured only { value, isLoading } and dropped `error`,
    // so a 403/500 — or a connector needing reconnection, whose actionable
    // message resolveBinding already carries — reached the user as the words
    // "No matching records.". They concluded the table was empty.
    it('shows the failure instead of an empty result', () => {
        const binding = { kind: 'records', tableId: 't1', limit: CANDIDATE_LIMIT };
        const key = dataCacheKey(binding);
        const dataState = {
            [key]: { status: 'error', error: 'Connect Gmail in Settings → Connections to load this.', tableId: 't1' },
        };
        const node = {
            id: 'cmp_rel', type: 'input_relation', visible: true, style: { span: 6 },
            props: { name: 'owner', label: 'Owner', tableId: 't1', displayField: 'name', multiple: false, required: false, filter: null },
        };
        const runAction = vi.fn();
        const value = {
            ...DEFAULT_RUNTIME, mode: 'run', runAction, dataState,
            scope: buildScope({ dataState }),
        };
        render(
            <RuntimeProvider value={value}>
                <AppForm node={formNode([node])}><AppInputRelation node={node} /></AppForm>
            </RuntimeProvider>,
        );
        fireEvent.focus(screen.getByLabelText('Search Owner'));
        expect(screen.getByText('Connect Gmail in Settings → Connections to load this.')).toBeTruthy();
        expect(screen.queryByText('No matching records.')).toBeNull();
    });
});

describe('AppInputRichtext — the toolbar', () => {
    // There used to be a Preview toggle, because the editor showed markdown
    // SOURCE and you could not otherwise tell what you had written. The editor
    // is now what-you-see, so preview has nothing left to reveal — and the
    // toolbar buttons are live at all times rather than disabled half of it.
    const mount = (defaultValue = 'hello') => {
        const node = {
            id: 'cmp_rt', type: 'input_richtext', visible: true, style: { span: 12 },
            props: { name: 'body', label: 'Body', defaultValue },
        };
        return render(
            <RuntimeProvider value={{ ...DEFAULT_RUNTIME, mode: 'run', scope: buildScope({}) }}>
                <AppForm node={formNode([node])}><AppInputRichtext node={node} /></AppForm>
            </RuntimeProvider>,
        );
    };

    it('offers the formatting it can actually round-trip, and nothing else', () => {
        mount();
        for (const label of ['Bold', 'Italic', 'Bulleted list', 'Numbered list', 'Link']) {
            expect(screen.getByLabelText(label).disabled).toBe(false);
        }
        expect(screen.queryByText('Preview')).toBeNull();
    });

    it('takes the link address inline — window.prompt is blocked in the Nextcloud embed', () => {
        mount();
        fireEvent.mouseDown(screen.getByLabelText('Link'));
        expect(screen.getByLabelText('Link address')).toBeTruthy();
    });

    it('keeps the markdown value reachable by field name', () => {
        const { container } = mount('a **b**');
        expect(container.querySelector('input[type="hidden"][name="body"]').value).toBe('a **b**');
    });
});

describe('AppButton — role "submit" outside a form', () => {
    // The runtime gave it type="submit" and no onClick even with no enclosing
    // <form>, and the publish validator exempted role:'submit' from its
    // inert-control warning regardless of ancestry — so the dead button shipped.
    it('is disabled and explains itself', () => {
        const node = {
            id: 'cmp_btn', type: 'button', visible: true, style: { span: 3 },
            props: { label: 'Save', variant: 'primary', role: 'submit' },
        };
        render(
            <RuntimeProvider value={{ ...DEFAULT_RUNTIME, mode: 'run', scope: buildScope({}) }}>
                <AppButton node={node} />
            </RuntimeProvider>,
        );
        const btn = screen.getByText('Save').closest('button');
        expect(btn.disabled).toBe(true);
        expect(btn.getAttribute('type')).toBe('button');
        expect(btn.getAttribute('data-app-orphan-submit')).toBe('true');
    });

    it('works normally inside one', async () => {
        const user = userEvent.setup();
        const node = {
            id: 'cmp_btn', type: 'button', visible: true, style: { span: 3 },
            props: { label: 'Save', variant: 'primary', role: 'submit' },
        };
        const runAction = vi.fn();
        const value = { ...DEFAULT_RUNTIME, mode: 'run', runAction, scope: buildScope({}) };
        render(
            <RuntimeProvider value={value}>
                <AppForm node={formNode([node], { showSubmit: false })}><AppButton node={node} /></AppForm>
            </RuntimeProvider>,
        );
        const btn = screen.getByText('Save').closest('button');
        expect(btn.disabled).toBe(false);
        expect(btn.getAttribute('type')).toBe('submit');
        await user.click(btn);
        expect(runAction).toHaveBeenCalledWith('act_submit', expect.anything());
    });
});

/**
 * An unchecked box is `false` — not null, not '', not an empty array — so it
 * passed every emptiness test the required rule used. A consent checkbox marked
 * required therefore submitted unticked, which is the one rule on a form that
 * has to hold.
 */
describe('AppForm — a required checkbox must actually be ticked', () => {
    const agreeNode = () => ({
        id: 'cmp_agree1', type: 'input_checkbox', visible: true, style: {},
        props: { name: 'agree', label: 'I agree' },
        validations: [{ type: 'required', message: 'Please agree first' }],
    });

    it('blocks the submit while the box is unticked', async () => {
        const user = userEvent.setup();
        const node = agreeNode();
        const { runAction, getByText } = renderForm([node], <AppInputCheckbox node={node} />);
        await user.click(getByText('Send'));
        expect(runAction).not.toHaveBeenCalled();
        expect(getByText('Please agree first')).toBeTruthy();
    });

    it('lets it through once the box is ticked', async () => {
        const user = userEvent.setup();
        const node = agreeNode();
        const { runAction, getByLabelText, getByText } = renderForm([node], <AppInputCheckbox node={node} />);
        await user.click(getByLabelText('I agree'));
        await user.click(getByText('Send'));
        expect(runAction).toHaveBeenCalledWith('act_submit', expect.objectContaining({
            formValues: expect.objectContaining({ agree: true }),
        }));
    });

    it('still treats a required 0 as filled in', async () => {
        const user = userEvent.setup();
        // `false` is strictly what a required rule now rejects, so a numeric
        // zero keeps the meaning it already had.
        const node = { ...numberNode({}), validations: [{ type: 'required', message: 'Say how many' }] };
        const { runAction, getByLabelText, getByText } = renderForm([node], <AppInputNumber node={node} />);
        await user.clear(getByLabelText('Amount'));
        await user.type(getByLabelText('Amount'), '0');
        await user.click(getByText('Send'));
        expect(runAction).toHaveBeenCalled();
    });
});

/**
 * A number box holding "3," that cannot be read as a number: the input knows
 * and says "Enter a number", and the FORM must know too, or an optional field
 * submits empty under a visible error.
 */
describe('AppForm — the browser refusing what was typed blocks the submit', () => {
    const optionalNumber = () => ({
        ...numberNode({}),
        props: { ...numberNode({}).props, name: 'amount', label: 'Amount' },
    });

    it('refuses to submit an optional field whose text is no number', async () => {
        const user = userEvent.setup();
        const node = optionalNumber();
        const { runAction, getByLabelText, getByText } = renderForm([node], <AppInputNumber node={node} />);
        const input = getByLabelText('Amount');
        await user.clear(input);
        await user.type(input, '3,');
        await user.click(getByText('Send'));

        expect(runAction).not.toHaveBeenCalled();
        expect(getByText(/Enter a number/)).toBeTruthy();
    });

    it('submits again once the value is a real number', async () => {
        const user = userEvent.setup();
        const node = optionalNumber();
        const { runAction, getByLabelText, getByText } = renderForm([node], <AppInputNumber node={node} />);
        const input = getByLabelText('Amount');
        await user.clear(input);
        await user.type(input, '3,');
        await user.clear(input);
        await user.type(input, '7');
        await user.click(getByText('Send'));

        expect(runAction).toHaveBeenCalledWith('act_submit', expect.objectContaining({
            formValues: expect.objectContaining({ amount: 7 }),
        }));
    });
});
