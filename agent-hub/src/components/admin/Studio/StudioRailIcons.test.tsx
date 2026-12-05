import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Bot, Table2 } from 'lucide-react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { partial } from '@/test/mocks';
import StudioRailIcons from './StudioRailIcons';

/** Studio's sections on the rail of the shut menu. */
type Props = ComponentProps<typeof StudioRailIcons>;
const SECTIONS = partial<Props['sections']>([
    { id: 'aiTasks', urlSegment: 'automations', labelKey: 'studio.tab.automations', labelFallback: 'Automations', Icon: Table2, locked: null },
    { id: 'datatables', urlSegment: 'datatables', labelKey: 'studio.tab.datatables', labelFallback: 'Datatables', Icon: Table2, locked: 'ceiling' },
    { id: 'agents', urlSegment: 'agents', labelKey: 'studio.tab.agents', labelFallback: 'Agents', Icon: Bot, locked: null },
]);

function renderIcons(over: Partial<Props> = {}) {
    const onNavigate = vi.fn();
    render(<StudioRailIcons sections={SECTIONS} activeSection="agents" showStart onNavigate={onNavigate} {...over} />);
    return onNavigate;
}
const names = () => screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));

describe('StudioRailIcons', () => {
    it('is Start and every section this person can open, each an icon that says its name', () => {
        renderIcons();
        // A locked section explains itself in the open menu; the rail leaves it out.
        expect(names()).toEqual(['Start', 'Automations', 'Agents']);
        expect(screen.getByRole('button', { name: 'Agents' })).toHaveAttribute('aria-current', 'page');
        expect(screen.getByRole('button', { name: 'Automations' })).not.toHaveAttribute('aria-current');
    });

    it('opens the section', async () => {
        const onNavigate = renderIcons();
        await userEvent.click(screen.getByRole('button', { name: 'Automations' }));
        expect(onNavigate).toHaveBeenCalledWith('studio/automations');
        await userEvent.click(screen.getByRole('button', { name: 'Start' }));
        expect(onNavigate).toHaveBeenLastCalledWith('studio/start');
    });

    it('has no Start for someone who has Studio for a section or two', () => {
        renderIcons({ showStart: false });
        expect(names()).toEqual(['Automations', 'Agents']);
    });
});
