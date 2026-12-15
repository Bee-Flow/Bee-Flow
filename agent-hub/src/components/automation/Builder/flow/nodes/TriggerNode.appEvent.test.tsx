import { render, screen, cleanup } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { describe, it, expect, beforeEach } from 'vitest';
import TriggerNode from './TriggerNode';
import { NodeRuntimeContext } from '../NodeRuntimeContext';
import type { ComponentProps } from 'react';

import { stub } from '@/test/mocks';
/**
 * The trigger card is the first card anyone ever sees, and an app-event
 * trigger used to open it with the raw dotted event id in monospace
 * (`gmail.mail.new`) — machine syntax in the one slot that should be saying,
 * in words, what starts this automation.
 *
 * What this pins down is the whole doctrine, both halves:
 *   · the card shows the sentence — the name the node-config header already
 *     uses, taken from the one table that owns trigger strings;
 *   · the tooltip keeps the exact value — the id is what you search the logs
 *     for when a subscription misbehaves, so it may never be deleted;
 *   · an event nobody has written a name for yet gets a HUMANISED form of its
 *     own id, never an invented name.
 */
function renderTrigger(step: Record<string, unknown>) {
    return render(
        <ReactFlowProvider>
            <NodeRuntimeContext.Provider value={{
                pinnedById: new Set(), disabledById: new Set(),
                triggerIds: new Set(['trg']), primaryTriggerId: 'trg', attachedIds: new Set(),
            }}>
                <TriggerNode id="trg" data={{ step: stub<NonNullable<ComponentProps<typeof TriggerNode>['data']>['step']>(step) }} />
            </NodeRuntimeContext.Provider>
        </ReactFlowProvider>,
    );
}

const appEventTrigger = (appEvent: unknown) => ({
    id: 'trg', type: 'trigger', kind: 'app_event', label: 'When mail arrives',
    appEvent,
});

beforeEach(cleanup);

describe('TriggerNode — app event readability', () => {
    it('uses both lines on automatically named cards so the connected app stays visible', () => {
        renderTrigger({ ...appEventTrigger({ provider: 'approvals', event: 'approval.requested' }), label: 'App event' });
        expect(screen.getByText('Approval requested')).toBeInTheDocument();
        expect(screen.getByText('Approvals')).toBeInTheDocument();
    });

    it('names the event instead of printing its id', () => {
        const { container } = renderTrigger(appEventTrigger({ provider: 'gmail', event: 'mail.new' }));
        expect(screen.getByText('New email (Gmail)')).toBeTruthy();
        expect(container.textContent).not.toContain('gmail.mail.new');
    });

    it('keeps the exact event id one hover away', () => {
        const { container } = renderTrigger(appEventTrigger({ provider: 'nextcloud', event: 'file.changed' }));
        expect(screen.getByText('File changed (Nextcloud)')).toBeTruthy();
        expect(container.querySelector('[title="nextcloud.file.changed"]')).toBeTruthy();
    });

    it('humanises an event nobody has named yet rather than inventing a name', () => {
        const { container } = renderTrigger(appEventTrigger({ provider: 'acme-crm', event: 'deal.won' }));
        expect(screen.getByText('Deal won (Acme crm)')).toBeTruthy();
        expect(container.textContent).not.toContain('acme-crm.deal.won');
        expect(container.querySelector('[title="acme-crm.deal.won"]')).toBeTruthy();
    });

    it('shows a compact summary without putting mail addresses or subjects on the canvas', () => {
        const { container } = renderTrigger(appEventTrigger({
            provider: 'gmail',
            event: 'mail.new',
            filter: { from: 'boss@example.com', hasAttachment: true },
        }));
        expect(screen.getByText('New email (Gmail)')).toBeTruthy();
        expect(screen.getByText('2 filters')).toBeInTheDocument();
        expect(screen.getByTitle('Sender · Has attachment')).toBeInTheDocument();
        expect(container.innerHTML).not.toContain('boss@example.com');
    });

    it('keeps a single filter readable without exposing the content of a Nextcloud folder', () => {
        const { container } = renderTrigger(appEventTrigger({
            provider: 'nextcloud', event: 'file.new', filter: { inFolder: '/Legal/contracts', nameContains: ' ', excludeOwnUploads: false },
        }));
        expect(screen.getByText('Folder')).toBeInTheDocument();
        expect(container.innerHTML).not.toContain('contracts');
    });

    it('includes negative attachment filters for Nextcloud Mail', () => {
        renderTrigger(appEventTrigger({ provider: 'nextcloud', event: 'mail.new', filter: { hasAttachment: false } }));
        expect(screen.getByText('No attachment')).toBeInTheDocument();
    });

    it('keeps unknown connector fields and their values out of the tooltip too', () => {
        const { container } = renderTrigger(appEventTrigger({
            provider: 'acme-crm', event: 'deal.won', filter: { dealContact: 'contract-17', tags: [], extra: null },
        }));
        expect(screen.getByText('Filter')).toBeInTheDocument();
        expect(container.innerHTML).not.toMatch(/dealContact|contract-17/);
    });

    it('preserves colleagues as a distinct delivery choice without counting it as a filter', () => {
        renderTrigger(appEventTrigger({
            provider: 'nextcloud', event: 'file.changed', filter: { includeColleagues: true },
        }));
        expect(screen.getByText('Colleagues')).toBeInTheDocument();
    });
});
