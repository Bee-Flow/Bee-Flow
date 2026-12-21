import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { BuildRightsContext } from '../collab/buildRights';
import { EditorChromeContext } from '../editor/EditorChromeContext';
import ScreenBrief from './ScreenBrief';
import type { ScreenSource } from './designBrief';

function setup(source: Partial<ScreenSource>, allowed = true, code = { on: false, allowed: true }) {
    const client = new QueryClient();
    client.setQueryData(['app-code', 'example'], { off: code.on ? null : 'disabled' });
    const askAi = vi.fn();
    const onEdit = vi.fn();
    render(
        <QueryClientProvider client={client}>
            <BuildRightsContext.Provider value={{ rights: { ai_builder: allowed, code_write: code.allowed } }}>
                <EditorChromeContext.Provider value={{ askAi, appId: 'example' }}>
                    <ScreenBrief source={{ id: 'deals', name: 'Private label', kind: 'app', ...source }} onEdit={onEdit} />
                </EditorChromeContext.Provider>
            </BuildRightsContext.Provider>
        </QueryClientProvider>,
    );
    return { askAi, onEdit, user: userEvent.setup() };
}

describe('ScreenBrief', () => {
    it('does not offer the assistant without the app AI builder right', () => {
        setup({}, false);
        expect(screen.queryByRole('button')).toBeNull();
    });

    it.each([{ kind: 'model' as const }, { linked: true }])('drafts a read-only screen for %j by ID only', async (source) => {
        const { askAi, onEdit, user } = setup(source);
        await user.click(screen.getByRole('button', { name: 'Build a screen with AI' }));
        const modal = within(screen.getByRole('dialog'));
        expect(modal.queryByRole('button', { name: 'Data entry' })).toBeNull();
        expect(modal.queryByRole('button', { name: 'AI summary' })).toBeNull();
        await user.click(modal.getByRole('button', { name: 'Worklist' }));
        await user.click(modal.getByRole('button', { name: 'Editorial' }));
        expect(askAi).not.toHaveBeenCalled();
        await user.click(modal.getByRole('button', { name: 'Continue to builder' }));
        expect(onEdit).toHaveBeenCalledTimes(1);
        expect(askAi).toHaveBeenCalledTimes(1);
        const prompt = askAi.mock.calls[0][0];
        for (const piece of ['table deals', 'worklist', 'read-only', 'paper', 'permissions']) expect(prompt).toContain(piece);
        expect(prompt).not.toContain('Private label');
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('keeps handwritten requirements when choosing an example', async () => {
        const { user, askAi } = setup({});
        await user.click(screen.getByRole('button'));
        const request = screen.getByRole('textbox');
        await user.clear(request);
        await user.type(request, 'Use a copper accent.');
        await user.click(screen.getByRole('button', { name: 'Data entry' }));
        await user.click(screen.getByRole('button', { name: 'Continue to builder' }));
        expect(askAi.mock.calls[0][0]).toContain('Use a copper accent.\nAdd a validated form');
    });

    it.each([{ on: true, allowed: false }, { on: false, allowed: true }])('keeps one nontechnical screen request across permission and policy states (%j)', async (code) => {
        const { user, askAi } = setup({}, true, code);
        await user.click(screen.getByRole('button'));
        expect(screen.queryByText('Component preferences')).toBeNull();
        expect(screen.queryByRole('radio', { name: 'Custom controls' })).toBeNull();
        expect(screen.queryByRole('radio', { name: 'Standard only' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Continue to builder' }));
        expect(askAi.mock.calls[0][0]).toContain('Reuse existing parts and actions');
    });

    it('can request a custom screen with a user-triggered AI step on an eligible table, leaving an editable draft', async () => {
        const { user, askAi } = setup({ aiLookupEligible: true }, true, { on: true, allowed: true });
        await user.click(screen.getByRole('button'));
        expect(screen.queryByText('Component preferences')).toBeNull();
        expect(screen.queryByRole('radio', { name: 'Custom controls' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'AI summary' }));
        await user.click(screen.getByRole('button', { name: 'Light workspace' }));
        expect(askAi).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Continue to builder' }));
        const message = askAi.mock.calls[0][0];
        expect(message).toContain('only on click');
        expect(message).toContain('Make each part editable on this screen');
        expect(message).not.toMatch(/React|code components|compile|bindings|blank home screen/i);
        expect(message).toContain('apply the cloud preset');
        expect(message).not.toContain('Private label');
    });
});
