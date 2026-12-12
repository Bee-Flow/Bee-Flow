import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { BuildRightsContext } from '../collab/buildRights';
import { EditorChromeContext } from '../editor/EditorChromeContext';
import ScreenBrief from './ScreenBrief';
import type { ScreenSource } from './designBrief';

function setup(source: Partial<ScreenSource>, allowed = true) {
    const askAi = vi.fn();
    const onEdit = vi.fn();
    render(
        <BuildRightsContext.Provider value={{ rights: { ai_builder: allowed } }}>
            <EditorChromeContext.Provider value={{ askAi }}>
                <ScreenBrief source={{ id: 'deals', name: 'Private label', kind: 'app', ...source }} onEdit={onEdit} />
            </EditorChromeContext.Provider>
        </BuildRightsContext.Provider>,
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
});
