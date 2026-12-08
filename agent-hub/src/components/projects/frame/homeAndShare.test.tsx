import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { ShareDialog } from '@/ui/ShareDialog';
import { Toaster } from '@/components/shared/Toast';
import { EDITOR_ID, GROUP_ID, makeFakeApi, makeMembers, makeProject, OWNER_ID } from '../workspace/workspaceTestApi';
import ItemHomeControl, { type HomeOverlay } from './ItemHomeControl';
import { MoveOutDialog, MoveToProjectDialog } from './MoveHomeDialogs';
import ProjectShareExtras from './ProjectShareExtras';
import { useProjectShare } from './useProjectShare';

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock('@/utils/helpers', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    API_BASE: '',
    authFetch: fetchMock,
}));

let api: ReturnType<typeof makeFakeApi>;
beforeEach(() => {
    api = makeFakeApi({
        'GET /api/projects': [
            { id: 'p1', name: 'Launch plan', permission: 'owner' },
            { id: 'p2', name: 'Kantoorverhuizing', permission: 'editor' },
            { id: 'p3', name: 'Handbook', permission: 'viewer' },
        ],
        'GET /api/projects/p1/members': makeMembers(),
        'GET /api/projects/p2/members': makeMembers({ members: [{ id: 's1', sharedWithType: 'user', sharedWithId: EDITOR_ID, permission: 'editor' }] }),
        'GET /api/projects/p1/principals': { users: [{ id: 'u-new', name: 'Ilse Verbeek' }], groups: [{ id: 'g-tax', name: 'Team Belastingen', memberCount: 12 }] },
        'POST /api/projects/p1/share': { success: true },
        'PUT /api/projects/p1/resources': { success: true },
        'PUT /api/projects/p2/resources': { success: true },
        'GET /api/transcriptions/m1/principals': { users: [{ id: 'u-ilse', name: 'Ilse Verbeek' }] },
        'PATCH /api/transcriptions/m1/shared-with': (call: { body: unknown }) => ({
            sharedWith: (call.body as { userIds: string[] }).userIds,
            sharedWithPeople: (call.body as { userIds: string[] }).userIds.map((id) => ({ id, name: id === 'u-ilse' ? 'Ilse Verbeek' : id })),
        }),
    });
    fetchMock.mockReset();
    fetchMock.mockImplementation(api.fetchImpl);
});

function ProjectShare() {
    const share = useProjectShare(makeProject(), 'owner', OWNER_ID);
    return <ShareDialog open onClose={() => {}} {...share} />;
}

function ProjectShareWithExtras({ me }: { me: string }) {
    const share = useProjectShare(makeProject(), 'editor', me);
    return <ShareDialog open onClose={() => {}} {...share}><ProjectShareExtras projectId="p1" me={me} readOnly={false} /></ShareDialog>;
}

describe('the Share dialog of a project', () => {
    it('lists the members by role, suggests colleagues on focus and invites with the chosen role', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<ProjectShare />));
        expect(await screen.findByText('3 people and 1 group in Launch plan can open this.')).toBeInTheDocument();
        expect(within(screen.getByTestId('share-person-owner')).getByText('Owner')).toBeInTheDocument();
        await user.click(screen.getByRole('combobox', { name: 'Add people or groups…' }));
        // Suggestions without typing: the directory answers without a query.
        await user.click(await screen.findByRole('button', { name: /Team Belastingen/ }));
        await waitFor(() => expect(api.callsTo('POST', '/api/projects/p1/share')).toHaveLength(1));
        expect(api.callsTo('POST', '/api/projects/p1/share')[0].body).toEqual({ sharedWithType: 'group', sharedWithId: 'g-tax', permission: 'editor' });
        expect(api.callsTo('GET', '/api/projects/p1/principals')[0].query.get('q')).toBeNull();
    });
});

describe('the Share dialog of a project: removing, groups and my colour', () => {
    it('removes a member only after the Undo of its toast has gone; Undo keeps them', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            api.routes['DELETE /api/projects/p1/members/s-viewer'] = { success: true };
            const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
            render(withQueryClient(<><ProjectShare /><Toaster /></>));
            await user.click(await screen.findByRole('button', { name: 'Remove Vera Viewer' }));
            expect(screen.queryByTestId('share-person-s-viewer')).toBeNull();
            await user.click(await screen.findByRole('button', { name: 'Undo' }));
            expect(await screen.findByTestId('share-person-s-viewer')).toBeInTheDocument();
            expect(api.callsTo('DELETE', '/api/projects/p1/members/s-viewer')).toHaveLength(0);

            await user.click(screen.getByRole('button', { name: 'Remove Vera Viewer' }));
            await act(async () => { vi.advanceTimersByTime(9000); });
            await waitFor(() => expect(api.callsTo('DELETE', '/api/projects/p1/members/s-viewer')).toHaveLength(1));
        } finally {
            vi.useRealTimers();
        }
    });

    it('says how many people a group holds, and that a group grants access too', async () => {
        api.routes['GET /api/projects/p1/members'] = makeMembers({ groups: { [GROUP_ID]: { name: 'Marketing', memberCount: 12 } } });
        render(withQueryClient(<ProjectShareWithExtras me={EDITOR_ID} />));
        expect(await within(await screen.findByTestId('share-person-s-group')).findByText('12 people')).toBeInTheDocument();
        expect(screen.getByTestId('share-group-rights')).toHaveTextContent('Group membership also grants access');
    });

    it('lets me choose my own colour in the project', async () => {
        api.routes[`PUT /api/projects/p1/members/${EDITOR_ID}/color`] = { success: true };
        const user = userEvent.setup();
        render(withQueryClient(<ProjectShareWithExtras me={EDITOR_ID} />));
        const row = await screen.findByTestId('share-my-colour');
        await user.click(within(row).getByTestId('member-colour-button'));
        await user.click(screen.getByTestId('member-colour-8b5cf6'));
        await waitFor(() => expect(api.callsTo('PUT', `/api/projects/p1/members/${EDITOR_ID}/color`)[0]?.body).toEqual({ color: '#8b5cf6' }));
    });

    it('offers no colour to someone who is not in the project', async () => {
        render(withQueryClient(<ProjectShareWithExtras me="u-outsider" />));
        await screen.findByTestId('share-person-s-group');
        expect(screen.queryByTestId('share-my-colour')).toBeNull();
    });
});

describe('Move to project', () => {
    it('offers only projects I can edit, says how many members will read the item, and moves it', async () => {
        const user = userEvent.setup();
        const onMoved = vi.fn();
        render(withQueryClient(<MoveToProjectDialog kind="meeting" id="m1" name="Overleg" onClose={() => {}} onMoved={onMoved} />));
        const targets = await screen.findByTestId('move-targets');
        expect(within(targets).getAllByRole('radio').map((r) => r.parentElement?.textContent)).toEqual(['Launch plan', 'Kantoorverhuizing']);
        await user.click(within(targets).getByRole('radio', { name: 'Kantoorverhuizing' }));
        expect(await screen.findByText('The 2 members of Kantoorverhuizing will be able to read this.')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Move' }));
        await waitFor(() => expect(api.callsTo('PUT', '/api/projects/p2/resources')[0]?.body).toEqual({ kind: 'meeting', id: 'm1', attach: true }));
        expect(onMoved).toHaveBeenCalledWith(expect.objectContaining({ id: 'p2' }));
    });
});

describe('ItemHomeControl', () => {
    it('says a private meeting is private, shares it with a colleague and offers the move to a project', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<ItemHomeControl kind="meeting" id="m1" name="Overleg" project={null} isOwner me={OWNER_ID} meName="Olivia Owner" />));
        expect(screen.getByTestId('home-chip')).toHaveTextContent('Private');
        await user.click(screen.getByTestId('home-chip'));
        expect(screen.getByText('Only you can open this.')).toBeInTheDocument();
        await user.click(screen.getByRole('combobox', { name: 'Add people or groups…' }));
        await user.click(await screen.findByRole('button', { name: /Ilse Verbeek/ }));
        await waitFor(() => expect(api.callsTo('PATCH', '/api/transcriptions/m1/shared-with')[0]?.body).toEqual({ userIds: ['u-ilse'] }));
        expect(await screen.findByText('2 people can open this.')).toBeInTheDocument();
        expect(screen.getByTestId('home-chip')).toHaveTextContent('Shared with 2');
        await user.click(screen.getByRole('button', { name: 'Move to project…' }));
        expect(await screen.findByRole('dialog', { name: 'Move "Overleg" to a project' })).toBeInTheDocument();
    });

    it('names the project and its members for an item in a project, and moves it out after asking', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<ItemHomeControl kind="document" id="d1" name="Offerte" project={{ id: 'p1', name: 'Launch plan' }} isOwner me={OWNER_ID} />));
        await waitFor(() => expect(screen.getByTestId('home-chip')).toHaveTextContent('Launch plan · 3 members'));
        await user.click(screen.getByTestId('home-chip'));
        await user.click(screen.getByRole('button', { name: 'Move out of project' }));
        const confirm = await screen.findByRole('dialog', { name: 'Move "Offerte" out of Launch plan?' });
        await user.click(within(confirm).getByRole('button', { name: 'Move out of project' }));
        await waitFor(() => expect(api.callsTo('PUT', '/api/projects/p1/resources')[0]?.body).toEqual({ kind: 'document', id: 'd1', attach: false }));
    });

    it('says what the area knows about an item outside a project, and hands the move and the audience to the area', async () => {
        const user = userEvent.setup();
        const onMove = vi.fn();
        const onEditAudience = vi.fn();
        render(withQueryClient(<ItemHomeControl kind="document" id="d1" name="Offerte" project={null} isOwner me={OWNER_ID} meName="Olivia Owner"
            home={{ kind: 'organisation' }} onMove={onMove} onEditAudience={onEditAudience} />));
        expect(screen.getByTestId('home-chip')).toHaveTextContent('Whole organisation');
        await user.click(screen.getByTestId('home-chip'));
        expect(screen.getByText('Everyone in your organisation can open this.')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Change who can open this…' }));
        expect(onEditAudience).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('dialog', { name: 'Share Offerte' })).toBeNull();
        await user.click(screen.getByTestId('home-chip'));
        await user.click(screen.getByRole('button', { name: 'Move to project…' }));
        expect(onMove).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('opens its move from the page too (a menu), and tells the page where the item lives afterwards', async () => {
        const user = userEvent.setup();
        const onChanged = vi.fn();
        function Page() {
            const [overlay, setOverlay] = useState<HomeOverlay>(null);
            return (
                <>
                    <button type="button" onClick={() => setOverlay('move')}>Menu: move</button>
                    <ItemHomeControl kind="meeting" id="m1" name="Overleg" project={null} isOwner me={OWNER_ID} overlay={overlay} onOverlayChange={setOverlay} onChanged={onChanged} />
                </>
            );
        }
        render(withQueryClient(<Page />));
        await user.click(screen.getByRole('button', { name: 'Menu: move' }));
        const move = await screen.findByRole('dialog', { name: 'Move "Overleg" to a project' });
        await user.click(await within(move).findByRole('radio', { name: 'Kantoorverhuizing' }));
        await user.click(within(move).getByRole('button', { name: 'Move' }));
        await waitFor(() => expect(onChanged).toHaveBeenCalledWith({ projectId: 'p2' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('a filed meeting lists who it is shared with by name, lets its owner remove them, and moving it out says they keep access', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<ItemHomeControl kind="meeting" id="m1" name="Overleg" project={{ id: 'p1', name: 'Launch plan' }} isOwner me={OWNER_ID}
            meetingPeople={[{ id: 'u-ilse', name: 'Ilse Verbeek' }, { id: EDITOR_ID, name: 'Eddie Editor' }]} />));
        await waitFor(() => expect(screen.getByTestId('home-chip')).toHaveTextContent('Launch plan · 3 members'));
        await user.click(screen.getByTestId('home-chip'));
        expect(await screen.findByText('3 people and 1 group in Launch plan can open this. Also shared by name with 1 person.')).toBeInTheDocument();
        expect(screen.getByTestId('share-person-u-ilse')).toHaveTextContent('Ilse Verbeek');
        // A project member is managed in the project, and nobody new is added by name while it is filed.
        expect(screen.queryByRole('button', { name: 'Remove Eddie Editor' })).toBeNull();
        expect(screen.queryByRole('combobox', { name: 'Add people or groups…' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Remove Ilse Verbeek' }));
        await waitFor(() => expect(api.callsTo('PATCH', '/api/transcriptions/m1/shared-with')[0]?.body).toEqual({ userIds: [EDITOR_ID] }));
        await waitFor(() => expect(screen.queryByTestId('share-person-u-ilse')).toBeNull());
        await user.click(screen.getByRole('button', { name: 'Move out of project' }));
        const confirm = await screen.findByRole('dialog', { name: 'Move "Overleg" out of Launch plan?' });
        expect(confirm).not.toHaveTextContent('private to you');
        expect(confirm).toHaveTextContent('It stays shared by name with 1 person.');
    });

    it('moving a meeting out from the project list does not promise it becomes private', () => {
        render(withQueryClient(<MoveOutDialog projectId="p1" projectName="Launch plan" kind="meeting" id="m1" name="Overleg" namedReaders="unknown" onClose={() => {}} />));
        const confirm = screen.getByRole('dialog', { name: 'Move "Overleg" out of Launch plan?' });
        expect(confirm).not.toHaveTextContent('private');
        expect(confirm).toHaveTextContent('Anyone it is shared with by name keeps access.');
    });

    it('a chat is never moved from here, and a reader changes nothing', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<ItemHomeControl kind="chat" id="c1" name="Planning" project={null} isOwner me={OWNER_ID} meName="Olivia Owner" />));
        await user.click(screen.getByTestId('home-chip'));
        expect(screen.getByText('Only you can open this.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Move to project…' })).toBeNull();
        expect(screen.queryByRole('combobox', { name: 'Add people or groups…' })).toBeNull();
    });
});
