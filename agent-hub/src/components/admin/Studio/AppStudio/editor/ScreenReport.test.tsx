import { DndContext } from '@dnd-kit/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/authedApp/SessionContext';
import type { AuthedUser } from '@/AuthedApp.types';
import type { AppDefinition } from '../inspector/appDefinition';
import { measureModelKey } from '../measures/useMeasureModel';
import { AppEditorProvider } from '../state/AppEditorContext';
import { definitionTriggers } from '../state/serverTriggerOps';
import ScreenTabs from './ScreenTabs';

const MAILBOX = [{ id: 'conn_mail', kind: 'mailbox', name: 'My mailbox' }];
const chart = { id: 'cmp_chart', type: 'chart', props: { source: { kind: 'measures', measures: ['revenue'] } } };
const DEF = {
    schemaVersion: 5,
    homeScreenId: 'scr_sales',
    screens: [
        { id: 'scr_sales', name: 'Sales', sections: [{ id: 'sec_1', children: [chart] }] },
        { id: 'scr_notes', name: 'Notes', sections: [] },
    ],
    actions: {},
} as unknown as AppDefinition;

function renderTabs({ delivery = true, mailboxes = MAILBOX }: { delivery?: boolean; mailboxes?: unknown[] } = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(['studio-app-report-delivery', 'app_1'], { deliver: true, offered: false, available: delivery });
    client.setQueryData(['studio-app-connectors', 'app_1'], mailboxes);
    client.setQueryData(measureModelKey('app_1'), { measures: [{ key: 'revenue', name: 'Revenue', table: 'orders' }] });
    const onCommit = vi.fn();
    render(
        <QueryClientProvider client={client}>
            <SessionProvider user={{ id: 'u_owner', email: 'owner@example.org' } as AuthedUser}>
                <AppEditorProvider app={{ id: 'app_1', definition: DEF, version: 1 }}>
                    <DndContext>
                        <ScreenTabs onCommit={onCommit} />
                    </DndContext>
                </AppEditorProvider>
            </SessionProvider>
        </QueryClientProvider>,
    );
    return { onCommit, user: userEvent.setup() };
}

const openMenu = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(screen.getByRole('button', { name: `Screen options for ${name}` }));
};

describe('mailing a report from the screen menu', () => {
    it('is in the menu of a screen with a measure, and sets up a weekly mail in words, without the Logic tab', async () => {
        const { onCommit, user } = renderTabs();
        await openMenu(user, 'Sales');
        await user.click(screen.getByRole('menuitem', { name: 'Mail this report…' }));
        const form = screen.getByTestId('report-delivery-form');
        expect((within(form).getByLabelText('Who gets it') as HTMLInputElement).value).toBe('owner@example.org');
        expect((within(form).getByLabelText('How often') as HTMLSelectElement).value).toBe('week');
        await user.selectOptions(within(form).getByLabelText('On'), '3');
        await user.click(within(form).getByRole('button', { name: 'Mail it on this schedule' }));
        const next = onCommit.mock.calls[0][0] as AppDefinition;
        const [trigger] = definitionTriggers(next);
        expect(trigger).toMatchObject({ kind: 'schedule', schedule: { cron: '0 8 * * 3' } });
        expect(next.actions?.[trigger.actionId]).toEqual({ kind: 'sequence', steps: [{ kind: 'send_view', connectorId: 'conn_mail', screenId: 'scr_sales', recipients: ['owner@example.org'], resultVar: 'delivery' }] });
    });

    it('says why it cannot yet on a screen without a measure', async () => {
        const { user } = renderTabs();
        await openMenu(user, 'Notes');
        const item = screen.getByRole('menuitem', { name: 'Mail this report…' });
        expect(item).toBeDisabled();
        expect(item.getAttribute('title')).toContain('measure');
    });

    it('says where to connect the mailbox when the app has none, and does not save', async () => {
        const { onCommit, user } = renderTabs({ mailboxes: [] });
        await openMenu(user, 'Sales');
        await user.click(screen.getByRole('menuitem', { name: 'Mail this report…' }));
        expect(screen.getByTestId('report-no-mailbox').textContent).toContain('Connectors');
        expect(screen.getByRole('button', { name: 'Mail it on this schedule' })).toBeDisabled();
        expect(onCommit).not.toHaveBeenCalled();
    });

    it('offers a warning on a measure next to it, which pairs the threshold with a mail to the same people', async () => {
        const { onCommit, user } = renderTabs();
        await openMenu(user, 'Sales');
        await user.click(screen.getByRole('menuitem', { name: 'Mail this report…' }));
        await user.click(screen.getByRole('button', { name: 'Add a warning' }));
        const draft = screen.getByTestId('threshold-draft');
        await user.type(within(draft).getByLabelText('The limit'), '20000');
        await user.click(within(draft).getByRole('button', { name: 'Add the warning' }));
        const next = onCommit.mock.calls[0][0] as AppDefinition;
        const [trigger] = definitionTriggers(next);
        expect(trigger).toMatchObject({ kind: 'measureThreshold', measure: 'revenue', op: 'lt', value: 20000 });
        expect(next.actions?.[trigger.actionId]).toMatchObject({ steps: [{ kind: 'send_view', content: 'threshold', recipients: ['owner@example.org'] }] });
    });

    it('is not offered while report delivery is off', async () => {
        const { user } = renderTabs({ delivery: false });
        await openMenu(user, 'Sales');
        expect(screen.queryByRole('menuitem', { name: 'Mail this report…' })).toBeNull();
    });
});
