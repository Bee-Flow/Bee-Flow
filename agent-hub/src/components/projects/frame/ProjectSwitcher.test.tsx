import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { projectKeys, type Project } from '@/api/queries/projects';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import ProjectSwitcher, { SWITCHER_LIMIT, switchTargets } from './ProjectSwitcher';

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const PROJECTS: Project[] = [
    { id: 'here', name: 'Launch plan', updatedAt: ago(0) },
    { id: 'old', name: 'Handbook', updatedAt: ago(9) },
    { id: 'new', name: 'Budget 2027', updatedAt: ago(1) },
    { id: 'gone', name: 'Old campaign', updatedAt: ago(0), archivedAt: ago(2) },
];

function renderSwitcher(projects: Project[]) {
    const client = testQueryClient();
    client.setQueryData(projectKeys.list('workspace', false), projects);
    const onSwitch = vi.fn();
    const onAll = vi.fn();
    render(withQueryClient(<ProjectSwitcher projectId="here" onSwitch={onSwitch} onAll={onAll} />, client));
    return { onSwitch, onAll, user: userEvent.setup() };
}

describe('ProjectSwitcher', () => {
    it('lists my other open projects, newest first, and switches in one click', async () => {
        const { user, onSwitch, onAll } = renderSwitcher(PROJECTS);
        await user.click(screen.getByRole('button', { name: 'Switch project' }));
        expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Budget 2027', 'Handbook', 'All projects']);
        await user.click(screen.getByRole('menuitem', { name: 'Handbook' }));
        expect(onSwitch).toHaveBeenCalledWith('old');
        await user.click(screen.getByRole('button', { name: 'Switch project' }));
        await user.click(screen.getByRole('menuitem', { name: 'All projects' }));
        expect(onAll).toHaveBeenCalled();
    });

    it('shows nothing when this is my only project', () => {
        renderSwitcher([PROJECTS[0]]);
        expect(screen.queryByRole('button', { name: 'Switch project' })).toBeNull();
    });

    it('keeps the menu short: the rest is on the Projects list', () => {
        const many = Array.from({ length: SWITCHER_LIMIT + 5 }, (_, i): Project => ({ id: `p${i}`, name: `P${i}`, updatedAt: ago(i) }));
        expect(switchTargets(many, 'here')).toHaveLength(SWITCHER_LIMIT);
    });
});
