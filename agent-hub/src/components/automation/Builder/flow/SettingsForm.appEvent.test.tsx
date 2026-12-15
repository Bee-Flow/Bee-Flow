import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import SettingsForm from './SettingsForm';
import { VariablePickerProvider } from '../mapping/VariablePickerContext';
import { extractFormState, buildPatch } from './settings/formState';
import scopedStorage from '@/utils/scopedStorage';
import { partial, stub } from '@/test/mocks';
import type { ComponentProps } from 'react';

const noIssues = { errors: [], warnings: [] };

const gmailDef = {
    id: 'gmail', label: 'Gmail', defaultEvent: 'mail.new',
    events: [
        { id: 'mail.new', label: 'New email', deliverability: 'ok' },
        { id: 'label.added', label: 'Label added', deliverability: 'ok' },
    ],
};
const nextcloudDef = {
    id: 'nextcloud', label: 'Nextcloud', defaultEvent: 'file.new',
    events: [
        { id: 'file.new', label: 'New file', deliverability: 'ok' },
        {
            id: 'deck.card.created', label: 'Deck card created', deliverability: 'connector',
            deliverabilityNote: 'Requires the Bee Flow connector for Nextcloud — pending validation. This event will not fire yet.',
        },
        // Same gate, no explanation supplied — the UI must still say something.
        { id: 'deck.card.moved', label: 'Deck card moved', deliverability: 'connector' },
    ],
};
const supportDef = {
    id: 'support', label: 'Support Inbox', defaultEvent: 'ticket.resolved',
    events: [
        { id: 'ticket.resolved', label: 'Ticket resolved', deliverability: 'ok' },
    ],
};
const sheetsDef = {
    id: 'google-sheets', label: 'Google Sheets', defaultEvent: 'spreadsheet.changed',
    events: [
        { id: 'spreadsheet.changed', label: 'Spreadsheet edited', deliverability: 'ok' },
        { id: 'spreadsheet.new', label: 'New spreadsheet', deliverability: 'ok' },
    ],
};
const CATALOG = { triggers: [{ kind: 'app_event', providers: [gmailDef, nextcloudDef, supportDef, sheetsDef] }] };

function renderForm(step: Record<string, unknown>, { onPatch = vi.fn(), catalog = CATALOG } = {}) {
    const utils = render(
        <VariablePickerProvider groups={[]} previewSample={null} stepLabelById={new Map()}>
            <SettingsForm step={partial<ComponentProps<typeof SettingsForm>['step']>(step)} modelTiers={{}} stepIssues={noIssues} saving={false} saveError={null} onPatch={onPatch} catalog={catalog} groups={[]} />
        </VariablePickerProvider>,
    );
    return { onPatch, ...utils };
}

// The app is chosen through the same picker overlay the agent editor uses, so
// it is a button + dialog rather than a <select>. The event stays a select.
// Combobox order: [0] trigger kind, [1] event.
const appButton = () => screen.getByRole('button', { name: /Choose the app to trigger on/ });
const eventSelect = () => screen.getAllByRole('combobox')[1];
const openPicker = async () => {
        const user = userEvent.setup();
        await user.click(appButton());
    };
// An SVG logo can contain a title. Use the same name as the accessibility tree.
const appList = () => within(screen.getByRole('listbox', { name: 'Apps' }));
function expectApps(labels: string[]) {
    const apps = appList().getAllByRole('option');
    expect(apps).toHaveLength(labels.length);
    labels.forEach((label, index) => expect(apps[index]).toHaveAccessibleName(label));
}

const chooseApp = async (label: string) => {
    const user = userEvent.setup();
    await user.click(appList().getByRole('option', { name: label }));
    await user.click(screen.getByRole('button', { name: `Use ${label}` }));
};

const trigger = (appEvent?: unknown) => ({ id: 'trg', type: 'trigger', kind: 'app_event', ...(appEvent !== undefined ? { appEvent } : {}) });

describe('SettingsForm — app_event (dynamic availability-gated providers)', () => {
    beforeEach(() => {
        cleanup();
        scopedStorage.setCurrentUser('app-event-test-user');
        try { localStorage.clear(); } catch {}
    });

    it('lists exactly the catalog providers — no hardcoded extras', async () => {
        renderForm(trigger({ provider: 'gmail', event: 'mail.new', filter: null }));
        await openPicker();
        expectApps(['Gmail', 'Nextcloud', 'Support Inbox', 'Google Sheets']);
        expect(appList().getByRole('option', { name: 'Gmail', current: true })).toBeInTheDocument();
    });

    it('the picker shows what an app can trigger on before you commit to it', async () => {
        const user = userEvent.setup();
        renderForm(trigger({ provider: 'gmail', event: 'mail.new', filter: null }));
        await openPicker();
        await user.click(appList().getByRole('option', { name: 'Nextcloud' }));
        expect(screen.getByRole('radio', { name: 'New file' })).toBeChecked();
        expect(screen.queryByText('Deck card created')).toBeNull();
        expect(screen.queryByText('Deck card moved')).toBeNull();
    });

    it('cannot confirm a stale app or event after searching for a missing event', async () => {
        const user = userEvent.setup();
        const { onPatch } = renderForm(trigger({ provider: 'nextcloud', event: 'file.new', filter: null }));
        await openPicker();
        const field = screen.getByLabelText('Search apps and events');
        await user.type(field, 'ticket resolved');
        expect(screen.getByRole('button', { name: 'Use Support Inbox' })).toBeEnabled();
        await user.type(field, ' never');
        expect(screen.getByRole('button', { name: 'Use event' })).toBeDisabled();
        expect(screen.queryByRole('radio')).toBeNull();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(appButton()).toHaveAccessibleName(/Nextcloud/);
        expect(onPatch).not.toHaveBeenCalled();
    });

    it('supports navigating the list by keyboard and picking a non-default event', async () => {
        const user = userEvent.setup();
        const { onPatch } = renderForm(trigger());
        await openPicker();
        await user.tab();
        expect(document.activeElement).toHaveTextContent('Gmail');
        await user.keyboard('{ArrowDown}');
        expect(document.activeElement).toHaveTextContent('Nextcloud');
        await user.keyboard('{End}');
        expect(document.activeElement).toHaveTextContent('Google Sheets');
        expect(screen.getByRole('button', { name: 'Use Google Sheets' })).toBeDisabled();
        await user.tab();
        await user.keyboard('{ArrowDown}');
        expect(screen.getByRole('radio', { name: 'New spreadsheet' })).toBeChecked();
        await user.click(screen.getByRole('button', { name: 'Use Google Sheets' }));
        await user.click(screen.getByText('Save'));
        expect(onPatch.mock.calls[0][0].appEvent).toMatchObject({ provider: 'google-sheets', event: 'spreadsheet.new' });
    });

    it('does not change or clear the filter for an existing source on open or cancel', async () => {
        const user = userEvent.setup();
        const { onPatch } = renderForm(trigger({ provider: 'gmail', event: 'label.added', filter: { labelId: 'Label_3' } }));
        await openPicker();
        expect(screen.getByRole('radio', { name: 'Label added' })).toBeChecked();
        expect(screen.getByRole('button', { name: 'Use Gmail' })).toBeDisabled();
        await user.click(screen.getByRole('radio', { name: 'New email' }));
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(eventSelect()).toHaveValue('label.added');
        expect(onPatch).not.toHaveBeenCalled();
    });

    it('the picker can be searched by app name', async () => {
        const user = userEvent.setup();
        renderForm(trigger({ provider: 'gmail', event: 'mail.new', filter: null }));
        await openPicker();
        await user.clear(screen.getByLabelText('Search apps and events'));
        await user.type(screen.getByLabelText('Search apps and events'), 'next');
        expectApps(['Nextcloud']);
    });

    it('switching to an app with one available event chooses it and clears the filter (via buildPatch)', async () => {
        const user = userEvent.setup();
        const step = trigger({ provider: 'gmail', event: 'label.added', filter: { labelId: 'Label_3' } });
        const { onPatch } = renderForm(step);
        await openPicker();
        await chooseApp('Nextcloud');
        expect((eventSelect() as HTMLInputElement).value).toBe('file.new');
        await user.click(screen.getByText('Save'));
        expect(onPatch).toHaveBeenCalledTimes(1);
        expect(onPatch.mock.calls[0][0].appEvent).toEqual({ provider: 'nextcloud', event: 'file.new', filter: null });
    });

    it('a configured-but-unlisted provider renders "(not available)" + warning and is never mutated', () => {
        const step = trigger({ provider: 'github', event: 'push', filter: null });
        renderForm(step);
        expect(appButton()).toHaveAccessibleName(/GitHub \(not available\)/);
        expect(screen.getByText(/This app is unavailable/)).toBeTruthy();
        // No edits → buildPatch emits no appEvent key, so the stored value is untouched.
        const patch = buildPatch(step, extractFormState(step));
        expect('appEvent' in patch).toBe(false);
    });

    it('an unknown event on a known provider renders a disabled option', () => {
        renderForm(trigger({ provider: 'gmail', event: 'weird.event', filter: null }));
        expect((eventSelect() as HTMLInputElement).value).toBe('weird.event');
        expect(screen.getByRole('option', { name: 'weird.event (not available)' })).toBeDisabled();
    });

    it('a connector-deliverability event shows the connector hint; an ok event does not', () => {
        // The wording travels with the event now, so it names the right app —
        // it used to say "Nextcloud" whichever provider was selected.
        renderForm(trigger({ provider: 'nextcloud', event: 'deck.card.created', filter: null }));
        expect(screen.getByText(/needs a connector that is unavailable/)).toBeTruthy();

        cleanup();
        renderForm(trigger({ provider: 'nextcloud', event: 'file.new', filter: null }));
        expect(screen.queryByText(/Requires the Bee Flow connector/)).toBeNull();
    });

    it('a connector event with no supplied wording still explains itself', () => {
        renderForm(trigger({ provider: 'nextcloud', event: 'deck.card.moved', filter: null }));
        expect(screen.getByText(/needs a connector that is unavailable/)).toBeTruthy();
    });

    it('catalog=null keeps the configured provider selected (never blanked)', () => {
        renderForm(trigger({ provider: 'gmail', event: 'mail.new', filter: null }), stub<Parameters<typeof renderForm>[1]>({ catalog: null }));
        expect(appButton().textContent).toContain('Gmail (not available)');
    });

    it('treats a legacy list of provider ids as insufficient to pick a new event', () => {
        const catalog = { triggers: [{ kind: 'app_event', providers: ['gmail', 'nextcloud'] }] };
        renderForm(trigger({ provider: 'gmail', event: 'mail.new', filter: null }), stub<Parameters<typeof renderForm>[1]>({ catalog }));
        expect(appButton()).toHaveAccessibleName(/Gmail/);
        expect(appButton()).toBeDisabled();
        expect(eventSelect()).toHaveValue('mail.new');
        expect(eventSelect()).toBeDisabled();
        expect(screen.queryByText(/Gmail filter/)).toBeNull();
    });

    it('does not edit a fresh trigger when the catalog arrives', () => {
        const { onPatch } = renderForm(trigger());
        expect(appButton()).toHaveTextContent('Choose an app…');
        expect(screen.getAllByRole('combobox')).toHaveLength(1);
        expect(screen.queryByText(/Gmail filter/)).toBeNull();
        expect(onPatch).not.toHaveBeenCalled();
    });

    it('renders an empty state when no providers are available and nothing is configured', () => {
        renderForm(trigger(), { catalog: { triggers: [{ kind: 'app_event', providers: [] }] } });
        expect(screen.getByText(/No event sources are available to you yet/)).toBeTruthy();
        expect(screen.getAllByRole('combobox')).toHaveLength(1); // only the trigger-kind select
    });

    it('maps gmail.mail.new to the Gmail filter form and leaves unmapped combos without one', () => {
        renderForm(trigger({ provider: 'gmail', event: 'mail.new', filter: null }));
        expect(screen.getByText(/Gmail filter \(all optional, AND across keys\)/)).toBeTruthy();

        cleanup();
        renderForm(trigger({ provider: 'nextcloud', event: 'deck.card.created', filter: null }));
        expect(screen.queryByText(/filter/i)).toBeNull();
    });

    it('google-sheets.spreadsheet.changed renders spreadsheet/sheet/range controls (BFSF-480)', async () => {
        const user = userEvent.setup();
        const { onPatch } = renderForm(trigger({ provider: 'google-sheets', event: 'spreadsheet.changed', filter: null }));
        expect(screen.getByText(/Google Sheets filter/)).toBeTruthy();
        await user.clear(screen.getByPlaceholderText('1AbCDeFgHiJkLmNoPqRsTuV'));
        await user.type(screen.getByPlaceholderText('1AbCDeFgHiJkLmNoPqRsTuV'), 'sheet-1');
        await user.clear(screen.getByPlaceholderText('Budget'));
        await user.type(screen.getByPlaceholderText('Budget'), 'Invoices');
        await user.clear(screen.getByPlaceholderText('A1:D100'));
        await user.type(screen.getByPlaceholderText('A1:D100'), 'A1:D100');
        await user.click(screen.getByText('Save'));
        expect(onPatch).toHaveBeenCalledTimes(1);
        expect(onPatch.mock.calls[0][0].appEvent.filter).toEqual({ spreadsheetId: 'sheet-1', sheet: 'Invoices', range: 'A1:D100' });
    });

    it('the sheets filter clears a key when its box is emptied, and stays out of spreadsheet.new', async () => {
        const user = userEvent.setup();
        const { onPatch } = renderForm(trigger({
            provider: 'google-sheets', event: 'spreadsheet.changed',
            filter: { spreadsheetId: 'sheet-1', sheet: 'Invoices' },
        }));
        await user.clear(screen.getByPlaceholderText('Budget'));
        await user.click(screen.getByText('Save'));
        expect(onPatch.mock.calls[0][0].appEvent.filter).toEqual({ spreadsheetId: 'sheet-1' });

        cleanup();
        renderForm(trigger({ provider: 'google-sheets', event: 'spreadsheet.new', filter: null }));
        expect(screen.queryByText(/Google Sheets filter/)).toBeNull();
    });
});
