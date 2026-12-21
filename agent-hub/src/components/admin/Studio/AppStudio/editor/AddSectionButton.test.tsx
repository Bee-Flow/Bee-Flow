import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import AddSectionButton from './AddSectionButton';
import { EditorChromeContext } from './EditorChromeContext';
import { AppEditorProvider, useAppEditor } from '../state/AppEditorContext';
import type { AppDefinition, AppScreen } from '../inspector/appDefinition';
import { stub } from '@/test/mocks';

/**
 * The canvas below the screen, as a first-time user meets it: an app without screens used to
 * show a blank canvas, and a screen without sections only an "Add section" pill with nothing
 * saying what the empty space was for.
 */
const seen: { screenId: string | null } = { screenId: null };

// As in the shell: a commit becomes the editor's definition, then the screen is switched to.
function Harness({ definition, screenOf, onCommit }: { definition: AppDefinition; screenOf: AppScreen | null; onCommit: (def: AppDefinition) => void }) {
    const { screenId, dispatch } = useAppEditor();
    useEffect(() => { seen.screenId = screenId ?? null; });
    const commit = (def: AppDefinition) => {
        onCommit(def);
        dispatch(stub<Parameters<typeof dispatch>[0]>({ type: 'set_definition', definition: def }));
    };
    return <AddSectionButton screen={screenOf} definitionRef={{ current: definition }} onCommit={commit} disabled={false} />;
}

function renderButton(definition: AppDefinition, screenOf: AppScreen | null) {
    const onCommit = vi.fn();
    render(
        <AppEditorProvider app={{ id: 'app-1', definition, version: 1 }}>
            <Harness definition={definition} screenOf={screenOf} onCommit={onCommit} />
        </AppEditorProvider>,
    );
    return { onCommit };
}

describe('the canvas when there is nothing on it yet', () => {
    it('an app without screens says so and makes the first screen', async () => {
        const user = userEvent.setup();
        const { onCommit } = renderButton(stub<AppDefinition>({ screens: [] }), null);
        expect(screen.getByText(/This app has no screens yet/)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Add a screen' }));
        const next = onCommit.mock.calls[0][0] as AppDefinition;
        const screens = next.screens ?? [];
        expect(screens).toHaveLength(1);
        expect(screens[0].name).toBe('Screen 1');
        expect(seen.screenId).toBe(screens[0].id);
    });

    it.each([false, true])('prepares an editable AI request even without a drop target (screen present %s)', async present => {
        const empty = stub<AppScreen>({ id: 'scr_empty', name: 'Orders', sections: [] });
        const definition = stub<AppDefinition>({ screens: present ? [empty] : [] });
        const askAi = vi.fn(), focusAiChat = vi.fn(), onCommit = vi.fn();
        const user = userEvent.setup();
        render(
            <EditorChromeContext.Provider value={{ hasAssistant: true, askAi, focusAiChat }}>
                <AppEditorProvider app={{ id: 'app-1', definition, version: 1 }}>
                    <AddSectionButton screen={present ? empty : null} definitionRef={{ current: definition }} onCommit={onCommit} disabled={false} />
                </AppEditorProvider>
            </EditorChromeContext.Provider>,
        );
        await user.click(screen.getByRole('button', { name: 'Overview' }));
        expect(askAi).toHaveBeenCalledWith(expect.stringContaining('dashboard'));
        expect(screen.getByRole('button', { name: present ? 'Add section' : 'Add a screen' })).toBeEnabled();
        expect(screen.queryByText(/drag a component here/i)).toBeNull();
        expect(onCommit).not.toHaveBeenCalled();
    });

    it('a code screen offers no section: its one code component fills it', () => {
        const code = stub<AppScreen>({ id: 'scr_c', name: 'Planner', kind: 'code', sections: [{ id: 'sec_c', children: [] }] });
        render(
            <AppEditorProvider app={{ id: 'app-1', definition: stub<AppDefinition>({ screens: [code] }), version: 1 }}>
                <AddSectionButton screen={code} definitionRef={{ current: null }} onCommit={vi.fn()} disabled={false} />
            </AppEditorProvider>,
        );
        expect(screen.queryByRole('button', { name: 'Add section' })).toBeNull();
    });

    it('a screen without sections says what goes there; one with sections does not', () => {
        const empty = stub<AppScreen>({ id: 'scr_a', name: 'Home', sections: [] });
        const { unmount } = render(
            <AppEditorProvider app={{ id: 'app-1', definition: stub<AppDefinition>({ screens: [empty] }), version: 1 }}>
                <AddSectionButton screen={empty} definitionRef={{ current: null }} onCommit={vi.fn()} disabled={false} />
            </AppEditorProvider>,
        );
        expect(screen.getByText('This screen is empty. Add a section, then drop components into it.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Add section' })).toBeInTheDocument();
        unmount();
        const filled = stub<AppScreen>({ id: 'scr_b', name: 'Home', sections: [{ id: 'sec_1', children: [] }] });
        renderButton(stub<AppDefinition>({ screens: [filled] }), filled);
        expect(screen.queryByText(/This screen is empty/)).toBeNull();
    });
});
