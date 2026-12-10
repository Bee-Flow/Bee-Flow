import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import EntitlementsContext from '@/components/licensing/EntitlementsContext';
import { SessionProvider } from '@/authedApp/SessionContext';
import { Menu } from '@/ui/Menu';
import { LESSONS, LESSON_PLAYER_OPEN_EVENT } from '../lessons';
import type { Scenario } from '../scenarios';
import { LearnHelpPanel, PANEL_SCENARIO_LIMIT, panelScenarios } from './LearnHelpPanel';
import { useLearnHelp, withLearnItem } from './useLearnHelp';

/**
 * The help panel of a surface: its lessons (the player opens beside the app), up to three examples to try there,
 * and the way into the Learning Center; and the "Learn" item a surface puts in its own menu, only for someone whose
 * plan has the Learning Center.
 */

const ADMIN = { id: 'a1', isAdmin: true };
const open = LESSONS.filter((l) => !l.gate?.permission && !l.gate?.feature && !l.gate?.permissionsAll).slice(0, 2);
const scenario = (id: string, role: Scenario['role'], surface: Scenario['surface'], kind: 'chat' | 'route' = 'route'): Scenario => ({
    id, role, surface, try: kind === 'chat' ? { kind: 'chat' } : { kind: 'route', path: `/app/${id}` },
});
const FIXTURE: Scenario[] = [
    scenario('chat-a', 'everyday', 'chat', 'chat'),
    scenario('chat-b', 'builder', 'chat'),
    scenario('chat-c', 'everyday', 'chat'),
    scenario('chat-d', 'admin', 'chat'),
    scenario('docs-a', 'everyday', 'documents'),
];

function renderPanel(props: Partial<React.ComponentProps<typeof LearnHelpPanel>> = {}) {
    const onClose = vi.fn();
    const navigate = vi.fn();
    render(
        <LearnHelpPanel surface="chat" open onClose={onClose} user={ADMIN} hasFeature={() => true} navigate={navigate}
            scenarios={FIXTURE} lessonTable={{ chat: open.map((l) => l.id) }} {...props} />,
    );
    return { onClose, navigate };
}

afterEach(() => { window.history.replaceState(null, '', '/'); });

describe('the help panel of a surface', () => {
    it('lists the surface\'s lessons and at most three of its examples, under its name', () => {
        renderPanel();
        expect(screen.getByRole('heading', { name: 'Learn: Chat' })).toBeTruthy();
        expect(screen.getAllByTestId('learn-help-lesson').map((r) => r.dataset.lesson)).toEqual(open.map((l) => l.id));
        const shown = screen.getAllByTestId('scenario-card').map((c) => c.dataset.scenario);
        expect(shown).toHaveLength(PANEL_SCENARIO_LIMIT);
        expect(shown).not.toContain('docs-a');
    });

    it('a lesson opens in the player beside the app, and the panel closes', async () => {
        const user = userEvent.setup();
        const seen: unknown[] = [];
        const onOpen = (e: Event) => seen.push((e as CustomEvent).detail);
        window.addEventListener(LESSON_PLAYER_OPEN_EVENT, onOpen);
        const { onClose } = renderPanel();
        await user.click(within(screen.getAllByTestId('learn-help-lesson')[0]).getByRole('button'));
        window.removeEventListener(LESSON_PLAYER_OPEN_EVENT, onOpen);
        expect(seen).toEqual([{ lessonId: open[0].id, courseId: null, layout: 'docked' }]);
        expect(onClose).toHaveBeenCalled();
    });

    it('"Try it" on a route example goes there; the foot opens the Learning Center', async () => {
        const user = userEvent.setup();
        const { navigate, onClose } = renderPanel();
        const card = screen.getAllByTestId('scenario-card').find((c) => c.dataset.scenario === 'chat-b') as HTMLElement;
        await user.click(within(card).getByTestId('scenario-try'));
        expect(navigate).toHaveBeenCalledWith('/app/chat-b');
        await user.click(screen.getByTestId('learn-help-open-center'));
        expect(navigate).toHaveBeenLastCalledWith('/app/learn');
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('says so when the surface has no lesson for this person', () => {
        renderPanel({ lessonTable: {}, scenarios: [] });
        expect(screen.queryAllByTestId('learn-help-lesson')).toHaveLength(0);
        expect(screen.getByText('No lessons about this part of the app for your account yet.')).toBeTruthy();
        expect(screen.queryAllByTestId('scenario-card')).toHaveLength(0);
    });

    it('puts the learner\'s own role first', () => {
        expect(panelScenarios(FIXTURE.slice(0, 4), 'builder').map((s) => s.id)).toEqual(['chat-b', 'chat-a', 'chat-c']);
        expect(panelScenarios(FIXTURE.slice(0, 4), null).map((s) => s.id)).toEqual(['chat-a', 'chat-b', 'chat-c']);
    });
});

type EntitlementsValue = React.ComponentProps<typeof EntitlementsContext.Provider>['value'];
const NO_SETS = { core: [], beta: [], integration: [] };
const entitlements = (learning: boolean): EntitlementsValue => ({
    loading: false, degraded: false, tier: 'enterprise', mode: 'cloud', effective: NO_SETS, ceiling: NO_SETS,
    can: (id: string) => learning && id === 'learning_center', inCeiling: () => true, lockReason: () => null, hasTier: () => true, reload: () => {},
});

function SurfaceMenu() {
    const learn = useLearnHelp('documents');
    return <><Menu items={withLearnItem([{ id: 'other', label: 'Other', onSelect: () => {} }], learn.item)} />{learn.panel}</>;
}

describe('"Learn" in a surface\'s menu', () => {
    const renderMenu = (learning: boolean) => render(
        <EntitlementsContext.Provider value={entitlements(learning)}>
            <SessionProvider user={ADMIN}><SurfaceMenu /></SessionProvider>
        </EntitlementsContext.Provider>,
    );

    it('is absent when the plan has no Learning Center', async () => {
        const user = userEvent.setup();
        renderMenu(false);
        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.queryByRole('menuitem', { name: 'Learn' })).toBeNull();
    });

    it('opens the panel for that surface on the right', async () => {
        const user = userEvent.setup();
        renderMenu(true);
        await user.click(screen.getByRole('button', { name: 'More' }));
        await user.click(screen.getByRole('menuitem', { name: 'Learn' }));
        const panel = await screen.findByTestId('learn-help-panel');
        expect(panel.dataset.surface).toBe('documents');
        expect(panel.closest('[data-side="right"]')).toBeTruthy();
    });
});
