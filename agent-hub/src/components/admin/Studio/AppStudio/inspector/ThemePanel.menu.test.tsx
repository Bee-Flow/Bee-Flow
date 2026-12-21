import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { stub } from '@/test/mocks';
import MenuAppearancePanel from './MenuAppearancePanel';
import type { AppDefinition } from './appDefinition';
import { renderThemePanel, THEME_PANEL_DEF } from './ThemePanel.testkit';

const existing = {
    style: 'workspace',
    groups: [{ id: 'nvg_team01', label: 'Team', screens: ['scr_1'] }],
    items: [{ id: 'nvi_home01', label: 'Start', screenId: 'scr_1' }],
};
const fromAssistant = { ...existing, appearance: { background: '#231433', side: 'right', mobile: 'bottom' } };

it('edits an assistant menu in place and resets just its appearance', async () => {
    const save = vi.fn();
    function Panel() {
        const [def, set] = useState(stub<AppDefinition>({ ...THEME_PANEL_DEF, nav: fromAssistant }));
        return <MenuAppearancePanel definition={def} screenId="scr_1" disabled={false}
            onCommit={next => { save(next.nav); set(next); }} />;
    }
    render(<Panel />);
    await userEvent.click(screen.getByText('Menu appearance'));
    expect(screen.getByLabelText('Menu position')).toHaveValue('right');
    expect(screen.getByLabelText('On small screens')).toHaveValue('bottom');
    await userEvent.selectOptions(screen.getByLabelText('Screen groups'), 'accordion');
    const width = screen.getByLabelText('Sidebar width (px)');
    await userEvent.type(width, '278');
    expect(save).toHaveBeenCalledTimes(1);
    await userEvent.tab();
    expect(save).toHaveBeenLastCalledWith({ ...existing, appearance: {
        ...fromAssistant.appearance, groupStyle: 'accordion', sidebarWidth: 278,
    } });
    await userEvent.click(screen.getByRole('button', { name: 'Reset menu appearance' }));
    expect(save).toHaveBeenLastCalledWith({ ...existing, appearance: undefined });
    await userEvent.click(screen.getByRole('button', { name: 'Manage navigation' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Team')).toBeInTheDocument();
});

it('can label a screen in the menu without renaming it', async () => {
    const { onCommit } = renderThemePanel({ ...THEME_PANEL_DEF, nav: fromAssistant });
    await userEvent.type(screen.getByLabelText('Menu label'), 'Z');
    expect(onCommit).toHaveBeenLastCalledWith(expect.objectContaining({
        nav: fromAssistant, screens: [expect.objectContaining({ name: 'One', menuLabel: 'Z' })],
    }));
});

it('closes the group editor when rights change and never restores the old form', async () => {
    const definition = stub<AppDefinition>({ ...THEME_PANEL_DEF, nav: fromAssistant });
    const onCommit = vi.fn();
    const panel = (disabled: boolean) => <MenuAppearancePanel definition={definition} screenId="scr_1" disabled={disabled} onCommit={onCommit} />;
    const { rerender } = render(panel(false));
    await userEvent.click(screen.getByRole('button', { name: 'Manage navigation' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    rerender(panel(true));
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(panel(false));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
});
