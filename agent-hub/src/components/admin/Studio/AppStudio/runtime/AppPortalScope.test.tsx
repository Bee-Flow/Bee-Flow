import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import AppRenderer from './AppRenderer';
import AppShell from './AppShell';

// A dialog portals to the end of <body>, outside the roots that carry the app's theme. These render the
// real roots and open the real dialogs, then look at what surrounds the dialog.

const theme = { primary: '#B45309', radius: 'lg', density: 'comfortable', fontScale: 'md', appearance: 'dark', accent: '#0369A1' };
const design = { surface: 'elevated', motion: 'none' };

const modalDefinition = {
    schemaVersion: 2,
    meta: { name: 'T', description: '', icon: 'LayoutGrid' },
    theme,
    design,
    homeScreenId: 'scr_t',
    screens: [{
        id: 'scr_t', name: 'T', icon: null, showInNav: true, maxWidth: 'medium',
        sections: [{
            id: 'sec_t', style: { padding: 4, gap: 3, background: 'none' },
            children: [{
                id: 'cmp_modal', type: 'modal', visible: true,
                props: { title: 'Details', size: 'md', triggerLabel: 'Open dialog' }, style: { gap: 3, padding: 4 },
                children: [{ id: 'cmp_mh', type: 'heading', visible: true, props: { text: 'Dialog body', level: 3 }, style: { span: 12 } }],
            }],
        }],
    }],
};

const scopeOf = (inside: HTMLElement) => inside.closest<HTMLElement>('[data-app-portal-scope]');

describe('portaled dialogs keep the app theme', () => {
    it('a dialog of the app is wrapped in the screen root theme: variables, design classes and appearance', async () => {
        const user = userEvent.setup();
        const { container } = render(<AppRenderer definition={modalDefinition} screenId="scr_t" mode="run" />);
        await user.click(screen.getByText('Open dialog'));
        const scope = scopeOf(screen.getByRole('dialog'));
        expect(scope).not.toBeNull();
        expect(scope!.parentElement).toBe(document.body);
        expect(container.contains(scope)).toBe(false);

        const root = container.querySelector<HTMLElement>('.app-runtime')!;
        expect(scope!.style.getPropertyValue('--app-primary')).toBe('#B45309');
        expect(scope!.style.getPropertyValue('--app-accent')).toBe('#0369A1');
        expect(scope!.style.getPropertyValue('--app-radius')).toBe(root.style.getPropertyValue('--app-radius'));
        expect(scope!.getAttribute('data-app-appearance')).toBe('dark');
        for (const name of ['app-runtime', 'app-design--surface-elevated', 'app-motion--none']) expect(scope!.classList.contains(name), name).toBe(true);
        // The screen's own transition and the ground stay with the screen.
        expect(scope!.classList.contains('app-screen-enter')).toBe(false);
        expect(scope!.style.background).toBe('');
    });

    it('adds nothing to the app while the dialog is closed, and removes the host when it closes', async () => {
        const user = userEvent.setup();
        render(<AppRenderer definition={modalDefinition} screenId="scr_t" mode="run" />);
        expect(document.querySelector('[data-app-portal-scope], [data-app-portal-anchor]')).toBeNull();
        await user.click(screen.getByText('Open dialog'));
        await user.click(screen.getByLabelText('Close dialog'));
        expect(document.querySelector('[data-app-portal-scope]')).toBeNull();
    });

    it('the phone nav drawer is wrapped in the shell theme', async () => {
        const user = userEvent.setup();
        const definition = {
            ...modalDefinition,
            homeScreenId: 'scr_a',
            screens: [
                { id: 'scr_a', name: 'Home', icon: null, showInNav: true, sections: [] },
                { id: 'scr_b', name: 'Requests', icon: null, showInNav: true, sections: [] },
            ],
        };
        const { container } = render(<AppShell definition={definition} screenId="scr_a" onNavigate={() => {}}><div>content</div></AppShell>);
        await user.click(container.querySelector('button[aria-haspopup="dialog"]') as HTMLElement);
        const scope = scopeOf(screen.getByRole('dialog'));
        expect(scope).not.toBeNull();
        expect(scope!.style.getPropertyValue('--app-primary')).toBe('#B45309');
        expect(scope!.getAttribute('data-app-appearance')).toBe('dark');
        expect(scope!.classList.contains('app-design--surface-elevated')).toBe(true);
        expect(scope!.classList.contains('app-shell')).toBe(true);
        // The shell's canvas is not carried: the drawer brings its own card surface.
        expect(scope!.style.background).toBe('');
    });
});
