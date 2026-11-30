import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Project } from '@/api/queries/projects';
import PinnedPlaces from './PinnedPlaces';

const t = (_key: string, fallback?: string, vars?: Record<string, unknown>) => (fallback || '').replace(/\{(\w+)\}/g, (_m, name: string) => String(vars?.[name] ?? ''));
const project = { id: 'p1', name: 'Office move' } as Project;
const agent = { id: 'a1', name: 'Mail drafter' };

function show(over: Partial<React.ComponentProps<typeof PinnedPlaces>> = {}) {
    const props = {
        t, projects: [project], agents: [agent], onOpenProject: vi.fn(), onUnpinProject: vi.fn(), onOpenAgent: vi.fn(), onUnfavoriteAgent: vi.fn(), ...over,
    };
    render(<PinnedPlaces {...props} />);
    return props;
}

describe('<PinnedPlaces>', () => {
    it('says of each row what it is: a project or an agent, in its name and as an icon', () => {
        show();
        expect(screen.getByRole('button', { name: /^Office move\s*, Project$/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Mail drafter\s*, Agent$/ })).toBeInTheDocument();
        expect(screen.getByTestId('pinned-project-p1-kind')).toHaveAttribute('title', 'Project');
        expect(screen.getByTestId('pinned-agent-a1-kind')).toHaveAttribute('title', 'Agent');
    });

    it('opens the row and takes it out again from its own action', async () => {
        const user = userEvent.setup();
        const props = show();
        await user.click(screen.getByRole('button', { name: /^Office move\s*, Project$/ }));
        expect(props.onOpenProject).toHaveBeenCalledWith(project);
        await user.click(screen.getByRole('button', { name: 'Unpin Office move' }));
        expect(props.onUnpinProject).toHaveBeenCalledWith(project);
        await user.click(screen.getByRole('button', { name: 'Remove Mail drafter from favourite agents' }));
        expect(props.onUnfavoriteAgent).toHaveBeenCalledWith('a1');
    });

    it('an agent that cannot be taken out keeps its kind icon and has no action', () => {
        show({ onUnfavoriteAgent: null });
        expect(screen.getByTestId('pinned-agent-a1-kind')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /favourite agents/ })).toBeNull();
    });
});
