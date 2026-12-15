import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock('@/utils/helpers', () => ({ API_BASE: '', authFetch }));

import StartSection from './StartSection';

const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body });

const manual = {
    id: 'a1',
    title: 'Collect files',
    isActive: false,
    definition: { trigger: { id: 't1', type: 'trigger', kind: 'manual', label: 'Manual' }, steps: [{ id: 's1' }] },
};

describe('Settings › Start', () => {
    beforeEach(() => {
        authFetch.mockReset();
        authFetch.mockImplementation((url: string) => (url.endsWith('/_schedule/preview')
            ? json({ valid: true, next: ['2026-09-29T05:00:00.000Z', '2026-09-30T05:00:00.000Z', '2026-10-01T05:00:00.000Z'] })
            : json({ triggers: [] })));
    });

    it('shows the current start, and offers nothing about Nextcloud Files', () => {
        render(withQueryClient(<StartSection automation={manual} onSave={vi.fn()} />));
        expect(screen.getByText('Start: manual')).toBeTruthy();
        expect(screen.getByText('Only when someone starts it', { exact: false })).toBeTruthy();
        expect(screen.queryByText('Start from Nextcloud Files')).toBeNull();
    });

    it('changes the start to a weekday schedule in words, with the next runs and holidays skipped', async () => {
        const user = userEvent.setup();
        const onSave = vi.fn().mockResolvedValue(undefined);
        render(withQueryClient(<StartSection automation={manual} onSave={onSave} />));
        await user.click(screen.getByRole('button', { name: 'change' }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('When should this start?')).toBeTruthy();
        expect(within(dialog).getAllByRole('radio')).toHaveLength(3);
        await user.click(within(dialog).getByRole('radio', { name: /At a set time/ }));
        expect(within(dialog).getByRole('combobox', { name: 'How often' })).toHaveProperty('value', 'weekday');
        expect(await within(dialog).findByText(/Next runs: Tue 29 Sept? 07:00 · Wed 30 Sept? 07:00/)).toBeTruthy();
        const previewBody = JSON.parse(authFetch.mock.calls.find(([u]) => String(u).endsWith('/_schedule/preview'))![1].body);
        expect(previewBody).toEqual({ cron: '0 7 * * 1,2,3,4,5', tz: 'Europe/Amsterdam', count: 3 });

        await user.click(within(dialog).getByRole('switch', { name: 'Skip Dutch public holidays' }));
        await user.click(within(dialog).getByRole('button', { name: 'Show cron notation' }));
        expect(within(dialog).getByRole('textbox', { name: 'Cron notation' })).toHaveProperty('value', '0 7 * * 1,2,3,4,5');
        expect(within(dialog).getByText('The start card on the canvas changes too')).toBeTruthy();
        const save = within(dialog).getByRole('button', { name: 'Set start' });
        await waitFor(() => expect(save).toBeEnabled());
        await user.click(save);

        await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
        const trigger = onSave.mock.calls[0][0].definition.trigger;
        expect(trigger).toMatchObject({ id: 't1', kind: 'schedule', label: 'Schedule' });
        expect(trigger.schedule).toEqual({ cron: '0 7 * * 1,2,3,4,5', tz: 'Europe/Amsterdam', skipHolidays: true });
        // The rest of the definition travels along untouched.
        expect(onSave.mock.calls[0][0].definition.steps).toEqual([{ id: 's1' }]);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });


    it('limits choices to granted events and requires picking the mailbox source when several are connected', async () => {
        const user = userEvent.setup();
        const onSave = vi.fn();
        const mail = { id: 'mail.new', label: 'New email' };
        const providers = [
            { id: 'msgraph', label: 'Microsoft 365', events: [mail] },
            { id: 'gmail', label: 'Gmail', events: [mail] },
            { id: 'nextcloud', events: [{ id: 'share.created', deliverability: 'connector' }] },
            'google-drive',
        ];
        authFetch.mockImplementation(() => json({ triggers: [{ kind: 'app_event', providers }] }));
        render(withQueryClient(<StartSection automation={manual} onSave={onSave} />));
        await user.click(screen.getByRole('button', { name: 'change' }));
        const dialog = within(await screen.findByRole('dialog'));
        const email = await dialog.findByRole('radio', { name: /E-mail received/ });
        expect(dialog.getAllByRole('radio')).toHaveLength(4);
        expect(dialog.queryByRole('radio', { name: /New file/ })).toBeNull();
        await user.click(email);
        const save = dialog.getByRole('button', { name: 'Set start' });
        expect(save).toBeDisabled();
        const selection = dialog.getByRole('combobox', { name: 'Source app' });
        await user.selectOptions(selection, 'Gmail');
        await user.click(save);
        expect(onSave.mock.calls[0][0].definition.trigger.appEvent).toEqual({ provider: 'gmail', event: 'mail.new', filter: null });
    });

    it('never replaces a revoked trigger, even when only one other source remains', async () => {
        const user = userEvent.setup();
        const onSave = vi.fn();
        const appEvent = { provider: 'nextcloud', event: 'file.new', filter: { path: '/Team' } };
        const trigger = { ...manual.definition.trigger, kind: 'app_event', appEvent };
        const automation = { ...manual, definition: { ...manual.definition, trigger } };
        const providers = [{ id: 'google-drive', label: 'Google Drive', events: [{ id: 'file.new' }] }];
        authFetch.mockImplementation(() => json({ triggers: [{ kind: 'app_event', providers }] }));
        render(withQueryClient(<StartSection automation={automation} onSave={onSave} />));
        await user.click(screen.getByRole('button', { name: 'change' }));
        const dialog = within(await screen.findByRole('dialog'));
        expect(await dialog.findByText(/This source is unavailable/)).toBeInTheDocument();
        const save = dialog.getByRole('button', { name: 'Set start' });
        expect(save).toBeDisabled();
        await user.selectOptions(dialog.getByRole('combobox'), 'Google Drive');
        expect(dialog.getByText(/Changing the event clears its filters/)).toBeVisible();
        await user.click(dialog.getByRole('button', { name: 'Cancel' }));
        expect(onSave).not.toHaveBeenCalled();
    });

    it('lets users retry an unavailable catalog and choose an event by keyboard', async () => {
        const user = userEvent.setup();
        const onSave = vi.fn();
        const providers = [{ id: 'support', label: 'Support Inbox', events: [
            { id: 'ticket.created', label: 'Ticket created' }, { id: 'ticket.resolved', label: 'Ticket resolved' },
        ] }];
        authFetch.mockImplementationOnce(() => json({})).mockImplementation(() => json({ triggers: [{ kind: 'app_event', providers }] }));
        render(withQueryClient(<StartSection automation={manual} onSave={onSave} />));
        await user.click(screen.getByRole('button', { name: 'change' }));
        const dialog = within(await screen.findByRole('dialog'));
        const retry = await dialog.findByRole('button', { name: 'Try again' });
        expect(dialog.getByRole('button', { name: 'Set start' })).toBeEnabled();
        await user.click(retry);
        const app = await dialog.findByRole('radio', { name: /Something in an app/ });
        await user.click(dialog.getByRole('radio', { name: /Manually/ }));
        await user.keyboard('{ArrowLeft}');
        expect(app).toBeChecked();
        const select = dialog.getByRole('combobox', { name: 'App and event' });
        await user.selectOptions(select, 'Support Inbox · Ticket resolved');
        await user.click(dialog.getByRole('button', { name: 'Set start' }));
        expect(onSave.mock.calls[0][0].definition.trigger.appEvent).toEqual({ provider: 'support', event: 'ticket.resolved', filter: null });
    });

    it('preserves a custom pattern until edited and only applies the current valid forecast', async () => {
        const user = userEvent.setup();
        const onSave = vi.fn();
        const schedule = { cron: '65 25 * * *', tz: 'UTC', skipHolidays: true };
        const automation = {
            ...manual,
            definition: { ...manual.definition, trigger: { ...manual.definition.trigger, kind: 'schedule', schedule } },
        };
        authFetch.mockImplementation((_url: string, init?: RequestInit) => {
            if (!init?.body) return json({ triggers: [] });
            if (String(init.body).includes(schedule.cron)) return json({ valid: false, error: 'Invalid cron range' });
            return json({ valid: true, next: ['2026-09-29T05:00:00.000Z'] });
        });
        render(withQueryClient(<StartSection automation={automation} onSave={onSave} />));
        await user.click(screen.getByRole('button', { name: 'change' }));
        const dialog = within(await screen.findByRole('dialog'));
        const save = dialog.getByRole('button', { name: 'Set start' });
        expect(await dialog.findByText(/Check the five fields/)).toBeInTheDocument();
        expect(save).toBeDisabled();
        const pattern = dialog.getByRole('textbox', { name: 'Cron notation' });
        expect(pattern).toHaveValue(schedule.cron);
        expect(dialog.queryByLabelText('Hour')).toBeNull();
        await user.clear(pattern);
        expect(save).toBeDisabled();
        await user.type(pattern, '0 7 * * 1-5');
        await waitFor(() => expect(save).toBeEnabled());
        await user.click(save);
        expect(onSave.mock.calls[0][0].definition.trigger.schedule).toEqual({ ...schedule, cron: '0 7 * * 1-5' });
    });
});
