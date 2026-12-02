import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import ResizableSidePanel, { clampPanelWidth } from './ResizableSidePanel';
import scopedStorage from '../utils/scopedStorage';

describe('clampPanelWidth', () => {
    it('gives the chat 400 px by default and the panel the rest', () => {
        expect(clampPanelWidth(null, 1400)).toBe(1000);
    });

    it('keeps the chat at 320 px and the panel at 360 px at least', () => {
        expect(clampPanelWidth(1300, 1400)).toBe(1080);
        expect(clampPanelWidth(100, 1400)).toBe(360);
        expect(clampPanelWidth(null, 600)).toBe(360);
    });
});

describe('<ResizableSidePanel>', () => {
    beforeEach(() => { window.localStorage.clear(); });

    it('remembers a width set with the keyboard, and Home goes back to the default', async () => {
        const user = userEvent.setup();
        render(<div><ResizableSidePanel className="x"><p>panel</p></ResizableSidePanel></div>);
        const handle = screen.getByTestId('side-panel-resize');
        handle.focus();
        await user.keyboard('{ArrowLeft}');
        // jsdom lays nothing out: the row is 0 px wide, so the panel is held at its minimum, and that is what is stored.
        expect(window.localStorage.getItem('beeflow.chat.sidePanelWidth')).toBe('360');
        await user.keyboard('{Home}');
        expect(window.localStorage.getItem('beeflow.chat.sidePanelWidth')).toBeNull();
        expect(screen.getByText('panel')).toBeInTheDocument();
    });

    it('a panel with its own key keeps its width per person, apart from the other panels', async () => {
        const user = userEvent.setup();
        scopedStorage.setCurrentUser('ann');
        try {
            render(<div><ResizableSidePanel className="x" storageKey="fileViewerWidth"><p>file</p></ResizableSidePanel></div>);
            screen.getByTestId('side-panel-resize').focus();
            await user.keyboard('{ArrowLeft}');
            expect(scopedStorage.getItem('fileViewerWidth')).toBe('360');
            expect(window.localStorage.getItem('beeflow.chat.sidePanelWidth')).toBeNull();
            scopedStorage.setCurrentUser('bob');
            expect(scopedStorage.getItem('fileViewerWidth')).toBeNull();
        } finally {
            scopedStorage.setCurrentUser(null);
        }
    });
});
