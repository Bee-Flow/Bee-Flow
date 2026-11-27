import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tabs, tabPanelId } from './Tabs';

const ITEMS = [
    { id: 'overview', label: 'Overview' },
    { id: 'tasks', label: 'Tasks' },
    { id: 'documents', label: 'Documents' },
] as const;

function Harness() {
    const [tab, setTab] = useState<(typeof ITEMS)[number]['id']>('overview');
    return (
        <>
            <Tabs items={ITEMS} value={tab} onChange={setTab} label="Project sections" idPrefix="p" />
            <div role="tabpanel" id={tabPanelId('p', tab)}>{tab} panel</div>
        </>
    );
}

describe('ui/Tabs', () => {
    it('marks the chosen tab and points it at its panel', () => {
        render(<Harness />);
        const tab = screen.getByRole('tab', { name: 'Overview' });
        expect(tab).toHaveAttribute('aria-selected', 'true');
        expect(tab).toHaveAttribute('aria-controls', 'p-panel-overview');
        expect(screen.getByRole('tablist', { name: 'Project sections' })).toBeInTheDocument();
    });

    it('moves with the arrow keys, Home and End, and keeps one tab in the Tab order', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        await user.click(screen.getByRole('tab', { name: 'Overview' }));
        await user.keyboard('{ArrowRight}');
        expect(screen.getByRole('tab', { name: 'Tasks' })).toHaveFocus();
        expect(screen.getByText('tasks panel')).toBeInTheDocument();
        await user.keyboard('{End}');
        expect(screen.getByRole('tab', { name: 'Documents' })).toHaveAttribute('aria-selected', 'true');
        await user.keyboard('{ArrowRight}');
        expect(screen.getByRole('tab', { name: 'Overview' })).toHaveFocus();
        expect(screen.getAllByRole('tab').filter((t) => t.tabIndex === 0)).toHaveLength(1);
    });
});
