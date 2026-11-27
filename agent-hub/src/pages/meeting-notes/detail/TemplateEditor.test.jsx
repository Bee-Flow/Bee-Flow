import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/api/transcriptionsApi', () => ({
    listOrgGroups: vi.fn(),
    createSummaryTemplate: vi.fn(),
    updateSummaryTemplate: vi.fn(),
    deleteSummaryTemplate: vi.fn(),
}));

import * as api from '@/api/transcriptionsApi';
import { renderWithClient } from '@/test/render';
import TemplateEditor from './TemplateEditor';

describe('TemplateEditor', () => {
    beforeEach(() => {
        cleanup();
        vi.clearAllMocks();
        api.listOrgGroups.mockResolvedValue([{ id: 'g1', name: 'Sales' }]);
        api.createSummaryTemplate.mockResolvedValue({ id: 'new-1', scope: 'user', name: 'X', prompt: 'Y' });
        api.updateSummaryTemplate.mockResolvedValue({ id: 'tpl-1', name: 'Renamed' });
    });

    it('names a built-in template to start from in the reader\'s language, not the server\'s English name', () => {
        renderWithClient(<TemplateEditor open onClose={() => {}} canManageOrg={false}
            builtins={[{ id: 'general', name: 'Raw server name', nameKey: 'meeting_notes.template_general', prompt: 'p' }]} />);
        expect(screen.getByRole('option', { name: 'General meeting' })).toBeTruthy();
        expect(screen.queryByRole('option', { name: 'Raw server name' })).toBeNull();
    });

    it('hides organization/group scope for non-admins', () => {
        renderWithClient(<TemplateEditor open onClose={() => {}} canManageOrg={false} builtins={[]} />);
        expect(screen.getByText('Just me')).toBeTruthy();
        expect(screen.queryByText('Whole organization')).toBeNull();
        expect(screen.queryByText('Specific group')).toBeNull();
    });

    it('shows all three scopes for org admins', () => {
        renderWithClient(<TemplateEditor open onClose={() => {}} canManageOrg builtins={[]} />);
        expect(screen.getByText('Just me')).toBeTruthy();
        expect(screen.getByText('Whole organization')).toBeTruthy();
        expect(screen.getByText('Specific group')).toBeTruthy();
    });

    it('disables Save until a name and prompt are provided', async () => {
        const user = userEvent.setup();
        renderWithClient(<TemplateEditor open onClose={() => {}} canManageOrg={false} builtins={[]} />);
        const save = screen.getByRole('button', { name: /Save template/i });
        expect(save.disabled).toBe(true);
        await user.clear(screen.getByPlaceholderText(/Board summary/i));
        await user.type(screen.getByPlaceholderText(/Board summary/i), 'My style');
        await user.clear(screen.getByPlaceholderText(/Describe the summary/i));
        await user.type(screen.getByPlaceholderText(/Describe the summary/i), 'Summarise it');
        expect(save.disabled).toBe(false);
    });

    it('creates a personal template and reports it via onSaved', async () => {
        const user = userEvent.setup();
        const onSaved = vi.fn();
        const onClose = vi.fn();
        renderWithClient(<TemplateEditor open onClose={onClose} canManageOrg={false} builtins={[]} onSaved={onSaved} />);
        await user.clear(screen.getByPlaceholderText(/Board summary/i));
        await user.type(screen.getByPlaceholderText(/Board summary/i), 'My style');
        await user.clear(screen.getByPlaceholderText(/Describe the summary/i));
        await user.type(screen.getByPlaceholderText(/Describe the summary/i), 'Summarise it');
        await user.click(screen.getByRole('button', { name: /Save template/i }));
        await waitFor(() => expect(api.createSummaryTemplate).toHaveBeenCalled());
        expect(api.createSummaryTemplate).toHaveBeenCalledWith(expect.objectContaining({ scope: 'user', name: 'My style', prompt: 'Summarise it' }));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
    });

    it('editing an existing template PATCHes and locks the scope', async () => {
        const user = userEvent.setup();
        const initial = { id: 'tpl-1', scope: 'org', name: 'Org tmpl', prompt: 'Body', organizationId: 'o1', isDefault: false };
        renderWithClient(<TemplateEditor open onClose={() => {}} canManageOrg initial={initial} builtins={[]} onSaved={() => {}} />);
        // Scope buttons are disabled when editing.
        expect(screen.getByText('Whole organization').closest('button').disabled).toBe(true);
        await user.clear(screen.getByPlaceholderText(/Board summary/i));
        await user.type(screen.getByPlaceholderText(/Board summary/i), 'Org tmpl v2');
        await user.click(screen.getByRole('button', { name: /Save template/i }));
        await waitFor(() => expect(api.updateSummaryTemplate).toHaveBeenCalledWith('tpl-1', expect.objectContaining({ name: 'Org tmpl v2' })));
    });
});
