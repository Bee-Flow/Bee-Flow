import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ShareDialog, type ShareCandidate, type SharePerson, type ShareRole } from './ShareDialog';
import { HomeChip } from './HomeChip';

const ME: SharePerson = { id: 'me', name: 'Lid Testkantoor', role: 'owner', isYou: true };
const COLLEAGUES: ShareCandidate[] = [
    { id: 'ilse', name: 'Ilse Verbeek' },
    { id: 'group:tax', name: 'Team Belastingen', group: true, detail: '12 people' },
];

function Harness({ onMoveHome }: { onMoveHome?: () => void }) {
    const [people, setPeople] = useState<SharePerson[]>([ME]);
    return (
        <ShareDialog
            open onClose={() => {}} itemName="Kantoorverhuizing" home={{ kind: 'private' }} people={people} canManage
            searchPeople={async (q) => COLLEAGUES.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()))}
            onAddPerson={async (id, role: ShareRole) => {
                const c = COLLEAGUES.find((x) => x.id === id)!;
                setPeople((p) => [...p, { id, name: c.name, role, group: c.group }]);
            }}
            onChangeRole={async (id, role) => setPeople((p) => p.map((x) => (x.id === id ? { ...x, role } : x)))}
            onRemovePerson={async (id) => setPeople((p) => p.filter((x) => x.id !== id))}
            onMoveHome={onMoveHome}
        />
    );
}

describe('ShareDialog', () => {
    it('copies the item link when it has one, and shows no button otherwise', async () => {
        const user = userEvent.setup();
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
        const { rerender } = render(<ShareDialog open onClose={() => {}} itemName="X" home={{ kind: 'private' }} people={[ME]} canManage={false} linkUrl="https://x.test/app/projects/1" />);
        await user.click(screen.getByTestId('share-copy-link'));
        expect(writeText).toHaveBeenCalledWith('https://x.test/app/projects/1');
        expect(await screen.findByText('Link copied')).toBeInTheDocument();
        rerender(<ShareDialog open onClose={() => {}} itemName="X" home={{ kind: 'private' }} people={[ME]} canManage={false} />);
        expect(screen.queryByTestId('share-copy-link')).toBeNull();
    });

    it('states the result in one sentence, which follows every person added', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        expect(screen.getByText('Only you can open this.')).toBeInTheDocument();
        await user.click(screen.getByRole('combobox', { name: 'Add people or groups…' }));
        // Suggestions appear on focus, without typing two characters first.
        await user.click(await screen.findByRole('button', { name: /Ilse Verbeek/ }));
        expect(await screen.findByText('2 people can open this.')).toBeInTheDocument();
        await user.click(screen.getByRole('combobox', { name: 'Add people or groups…' }));
        await user.click(await screen.findByRole('button', { name: /Team Belastingen/ }));
        expect(await screen.findByText('2 people and 1 group can open this.')).toBeInTheDocument();
    });

    it('uses the same role names in the picker, the explanation and the list', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        const picker = screen.getByRole('combobox', { name: 'Role for the people you add' });
        expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual(['Editor', 'Viewer']);
        const roles = screen.getByTestId('share-roles');
        expect(within(roles).getByText('Owner')).toBeInTheDocument();
        expect(within(roles).getByText('Editor')).toBeInTheDocument();
        expect(within(roles).getByText('Viewer')).toBeInTheDocument();
        await user.selectOptions(picker, 'viewer');
        await user.click(screen.getByRole('combobox', { name: 'Add people or groups…' }));
        await user.click(await screen.findByRole('button', { name: /Ilse Verbeek/ }));
        const row = await screen.findByTestId('share-person-ilse');
        expect(within(row).getByRole('combobox', { name: 'Role of Ilse Verbeek' })).toHaveValue('viewer');
        expect(within(screen.getByTestId('share-person-me')).getByText('Owner')).toBeInTheDocument();
        expect(within(screen.getByTestId('share-person-me')).queryByRole('button')).toBeNull();
        await user.click(within(row).getByRole('button', { name: 'Remove Ilse Verbeek' }));
        expect(await screen.findByText('Only you can open this.')).toBeInTheDocument();
    });

    it('offers the move of the item and only shows who has access to a reader', async () => {
        const user = userEvent.setup();
        const move = vi.fn();
        const { unmount } = render(<Harness onMoveHome={move} />);
        await user.click(screen.getByRole('button', { name: 'Move to project…' }));
        expect(move).toHaveBeenCalled();
        unmount();
        render(<ShareDialog open onClose={() => {}} itemName="Overleg" canManage={false}
            home={{ kind: 'project', projectName: 'Kantoorverhuizing', memberCount: 4 }}
            people={[ME, { id: 'p', name: 'Pieter', role: 'viewer' }]} onMoveHome={() => {}} />);
        expect(screen.getByText('2 people in Kantoorverhuizing can open this.')).toBeInTheDocument();
        expect(screen.queryByRole('combobox', { name: 'Add people or groups…' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Move out of project' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    });
});

describe('HomeChip', () => {
    it('says how many members a project home has, and people added on top', () => {
        render(<HomeChip home={{ kind: 'project', projectName: 'Kantoorverhuizing', memberCount: 4, extraPeople: 1 }} />);
        expect(screen.getByTestId('home-chip')).toHaveTextContent('Kantoorverhuizing · 4 members + 1');
    });
});
