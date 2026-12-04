import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { toast } from '@/components/shared/Toast';
import DocumentSharingDialog from './DocumentSharingDialog';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../documentsApi', () => ({ documentRequest: request }));

beforeEach(() => {
    request.mockReset().mockImplementation(async (path, _body, method) => {
        if (method === 'PUT') return { sharing: {} };
        if (path.endsWith('/principals')) return { users: [{ id: 'bob', name: 'Bob' }], groups: [{ id: 'finance', name: 'Finance' }] };
        return { sharing: { audience: 'private', sharedGroups: [], sharedUserIds: [], organizationId: 'org1' } };
    });
});

it.each(['page', 'document', 'presentation', 'spreadsheet', 'notebook'])('shares a %s with users and groups through its own endpoint', async (docType) => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(withQueryClient(<DocumentSharingDialog row={{ id: 'd1', userId: 'alice', name: 'Plan', docType }} onClose={onClose} />));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Who has access' }), 'restricted');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.click(await screen.findByRole('checkbox', { name: 'Finance' }));
    await user.click(screen.getByRole('tab', { name: 'Users (1)' }));
    await user.click(screen.getByRole('checkbox', { name: 'Bob' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const prefix = docType === 'notebook' ? '/notebooks' : '';
    await waitFor(() => expect(request).toHaveBeenCalledWith(`${prefix}/d1/sharing`, { audience: 'restricted', sharedUserIds: ['bob'], sharedGroups: ['finance'], ...(docType === 'notebook' ? {} : { access: 'view' }) }, 'PUT'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
});

it('keeps the dialog open when the organisation encryption key is unavailable', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const original = request.getMockImplementation()!;
    request.mockImplementation((path, body, method) => method === 'PUT'
        ? Promise.reject(new Error('The encryption key for this document is unavailable.')) : original(path, body, method));
    render(withQueryClient(<DocumentSharingDialog row={{ id: 'd1', userId: 'alice', name: 'Plan', docType: 'page' }} onClose={onClose} />));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Who has access' }), 'organisation');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('encryption key');
    expect(onClose).not.toHaveBeenCalled();
});

it('keeps selections across searches, recipient types and pages in a large directory', async () => {
    const groups = Array.from({ length: 45 }, (_, i) => ({ id: `g${i}`, name: `Group ${String(i).padStart(2, '0')}` }));
    const users = Array.from({ length: 1000 }, (_, i) => ({ id: `u${i}`, name: `Person ${String(i).padStart(4, '0')}` }));
    const original = request.getMockImplementation()!;
    request.mockImplementation((path, body, method) => path.endsWith('/principals') ? Promise.resolve({ groups, users }) : original(path, body, method));
    const user = userEvent.setup();
    render(withQueryClient(<DocumentSharingDialog row={{ id: 'd1', userId: 'alice', name: 'Plan', docType: 'page' }} onClose={vi.fn()} />));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Who has access' }), 'restricted');
    await screen.findByRole('checkbox', { name: 'Group 00' });
    expect(screen.getAllByRole('checkbox')).toHaveLength(6);
    await user.click(screen.getByRole('checkbox', { name: 'Group 00' }));
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByRole('checkbox', { name: 'Group 06' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Remove Group 00' })).toBeVisible();
    const search = screen.getByRole('searchbox', { name: 'Search users and groups' });
    await user.type(search, 'Group 44');
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    await user.click(screen.getByRole('checkbox', { name: 'Group 44' }));
    await user.clear(search);
    await user.click(screen.getByRole('tab', { name: 'Users (1000)' }));
    await user.type(search, 'Person 0999');
    await user.click(screen.getByRole('checkbox', { name: 'Person 0999' }));
    await user.click(screen.getByRole('tab', { name: 'Selected (3)' }));
    await user.click(screen.getByRole('button', { name: 'Remove Group 00' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/d1/sharing', { audience: 'restricted', sharedUserIds: ['u999'], sharedGroups: ['g44'], access: 'view' }, 'PUT'));
});

it('collapses a long existing selection and keeps pagination valid after removal', async () => {
    const users = Array.from({ length: 7 }, (_, i) => ({ id: `u${i}`, name: `Person ${i}` }));
    request.mockImplementation(async (path) => path.endsWith('/principals') ? { groups: [], users }
        : { sharing: { audience: 'restricted', sharedUserIds: users.map((u) => u.id), sharedGroups: [], organizationId: 'org1' } });
    const user = userEvent.setup();
    render(withQueryClient(<DocumentSharingDialog row={{ id: 'd1', userId: 'alice', name: 'Plan', docType: 'page' }} onClose={vi.fn()} />));
    await user.click(await screen.findByRole('button', { name: '+4 more' }));
    expect(screen.getAllByRole('button', { name: /^Remove Person/ })).toHaveLength(3);
    expect(screen.getAllByRole('checkbox')).toHaveLength(6);
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await user.click(screen.getByRole('checkbox', { name: /^Person 6/ }));
    expect(screen.getByText('1–6 of 6')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.getByRole('tab', { name: 'Selected (0)' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
});

it('offers keyboard navigation between recipient tabs', async () => {
    const user = userEvent.setup();
    render(withQueryClient(<DocumentSharingDialog row={{ id: 'd1', userId: 'alice', name: 'Plan', docType: 'page' }} onClose={vi.fn()} />));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Who has access' }), 'restricted');
    const groups = screen.getByRole('tab', { name: 'Groups (1)' });
    groups.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Users (1)' })).toHaveFocus();
    expect(screen.getByRole('checkbox', { name: 'Bob' })).toBeVisible();
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Selected (0)' })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(groups).toHaveFocus();
});

it('sends can edit for a document, asks no role while private, and none for a notebook', async () => {
    const user = userEvent.setup();
    const { unmount } = render(withQueryClient(<DocumentSharingDialog row={{ id: 'd1', userId: 'alice', name: 'Plan', docType: 'page' }} onClose={vi.fn()} />));
    const audience = await screen.findByRole('combobox', { name: 'Who has access' });
    expect(screen.queryByRole('combobox', { name: 'Their role' })).toBeNull();
    await user.selectOptions(audience, 'organisation');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Their role' }), 'edit');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/d1/sharing', { audience: 'organisation', sharedGroups: [], sharedUserIds: [], access: 'edit' }, 'PUT'));
    unmount();
    render(withQueryClient(<DocumentSharingDialog row={{ id: 'n1', userId: 'alice', name: 'Book', docType: 'notebook' }} onClose={vi.fn()} />));
    await screen.findByRole('combobox', { name: 'Who has access' });
    expect(screen.queryByRole('combobox', { name: 'Their role' })).toBeNull();
});

it('says a notebook is read, not edited, by its recipients; a document says they may also edit', async () => {
    const { unmount } = render(withQueryClient(<DocumentSharingDialog row={{ id: 'n1', userId: 'alice', name: 'Research', docType: 'notebook' }} onClose={vi.fn()} />));
    expect(await screen.findByText('Recipients can read this notebook but not change it. Only you can change its sharing or folder, or archive it.')).toBeInTheDocument();
    expect(screen.queryByText(/also edit its content/)).not.toBeInTheDocument();
    unmount();
    render(withQueryClient(<DocumentSharingDialog row={{ id: 'd1', userId: 'alice', name: 'Plan', docType: 'page' }} onClose={vi.fn()} />));
    expect(await screen.findByText(/also edit its content/)).toBeInTheDocument();
});

it('an office without groups opens the list on its people, and saving says who has it now', async () => {
    const original = request.getMockImplementation()!;
    request.mockImplementation((path, body, method) => path.endsWith('/principals') ? Promise.resolve({ users: [{ id: 'bob', name: 'Beheerder Testkantoor' }], groups: [] }) : original(path, body, method));
    const said = vi.spyOn(toast, 'success');
    const user = userEvent.setup();
    render(withQueryClient(<DocumentSharingDialog row={{ id: 'd1', userId: 'alice', name: 'Memo', docType: 'page' }} onClose={vi.fn()} />));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Who has access' }), 'restricted');
    expect(screen.getByRole('tab', { name: 'Users (1)' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('checkbox', { name: 'Beheerder Testkantoor' }));
    expect(screen.getByRole('button', { name: 'Remove Beheerder Testkantoor' }).className).toContain('max-w-full');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(said).toHaveBeenCalledWith('Memo is shared with Beheerder Testkantoor.'));
});

it('opens on who it is shared with already', async () => {
    request.mockImplementation(async (path) => path.endsWith('/principals') ? { users: [{ id: 'bob', name: 'Bob' }], groups: [{ id: 'finance', name: 'Finance' }] }
        : { sharing: { audience: 'restricted', sharedUserIds: ['bob'], sharedGroups: [], organizationId: 'org1' } });
    render(withQueryClient(<DocumentSharingDialog row={{ id: 'd1', userId: 'alice', name: 'Plan', docType: 'page' }} onClose={vi.fn()} />));
    expect(await screen.findByRole('checkbox', { name: /^Bob/ })).toBeChecked();
    expect(screen.getByRole('tab', { name: 'Selected (1)' })).toHaveAttribute('aria-selected', 'true');
});
