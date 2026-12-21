import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { AppEventFields } from './AppEventFields';
import { buildPatch, extractFormState } from './formState';
import { sourceIntegration } from '../eventNames';

const event = 'list.item.changed';
const trigger = { id: 't', type: 'trigger', kind: 'app_event', appEvent: { provider: 'sharepoint', event } };
const triggers = [{
    kind: 'app_event', providers: [{ id: 'sharepoint', label: 'SharePoint', defaultEvent: event,
        events: [{ id: event, label: 'List item created or modified', deliverability: 'ok' }] }],
}];

it('saves the exact Graph site and list identifiers under the trigger filter', async () => {
    const user = userEvent.setup();
    let saved;
    function Editor() {
        const [draft, update] = useState(() => extractFormState(trigger));
        saved = buildPatch(trigger, draft).appEvent;
        return <AppEventFields draft={draft} catalog={{ triggers }} set={vi.fn()} setNested={(field, key, value) =>
            update(prev => ({ ...prev, [field]: { ...prev[field], [key]: value } }))} />;
    }
    render(<Editor />);
    await user.type(screen.getByRole('textbox', { name: 'SharePoint site ID' }), 'site,aa,bb');
    await user.type(screen.getByRole('textbox', { name: 'SharePoint list ID' }), 'orders');
    expect(saved).toEqual({ provider: 'sharepoint', event, filter: { siteId: 'site,aa,bb', listId: 'orders' } });
    expect(sourceIntegration('sharepoint', event)).toBe('sharepoint');
    expect(screen.getByText(/skip items you already processed/)).toBeTruthy();
});

it('keeps an unavailable source visible but refuses to edit its live filters', () => {
    render(<AppEventFields draft={extractFormState(trigger)} catalog={{ triggers: [] }} set={vi.fn()} setNested={vi.fn()} />);
    expect(screen.queryByRole('textbox', { name: 'SharePoint site ID' })).toBeNull();
    expect(screen.getByText(/SharePoint/)).toBeTruthy();
});
