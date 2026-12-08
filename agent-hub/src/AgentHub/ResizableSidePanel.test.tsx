import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ResizableSidePanel, { clampPanelWidth, fitPanel, MIN_CHAT_BESIDE } from './ResizableSidePanel';
import { usePanelLayout } from '../components/chat/sideFile/panelLayout';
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

describe('a panel with a default width of its own (a list beside the chat)', () => {
    it('starts at that width, keeps the width the person sets, and goes back to its default', async () => {
        const user = userEvent.setup();
        scopedStorage.setCurrentUser('ann');
        const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1400, height: 700, top: 0, left: 0, right: 1400, bottom: 700, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
        try {
            render(<div><ResizableSidePanel className="x" storageKey="webSourcesWidth" layer defaultWidth={440}><p>sources</p></ResizableSidePanel></div>);
            const column = screen.getByTestId('side-panel-column');
            expect(column.style.width).toBe('440px');
            screen.getByTestId('side-panel-resize').focus();
            await user.keyboard('{ArrowLeft}');
            expect(column.style.width).toBe('472px');
            expect(scopedStorage.getItem('webSourcesWidth')).toBe('472');
            await user.keyboard('{Home}');
            expect(column.style.width).toBe('440px');
            expect(scopedStorage.getItem('webSourcesWidth')).toBeNull();
        } finally {
            rect.mockRestore();
            scopedStorage.setCurrentUser(null);
        }
    });
});

describe('fitPanel (a panel that may lie over the chat)', () => {
    it('lies over the chat when beside it the chat would be narrower than 480 px', () => {
        // 820 wide with the sidebar open leaves a row of 560: beside, the chat got 200 px.
        expect(fitPanel(null, 560, true)).toEqual({ layer: true, width: 560 });
        expect(fitPanel(null, 839, true).layer).toBe(true);
    });

    it('stands beside the chat when there is room, and never leaves the chat under 480 px', () => {
        // 1366 with the sidebar, 1024 and 960 (1440 × 900 at 150 %) with the rail.
        for (const room of [1106, 968, 904]) {
            const at = fitPanel(2000, room, true);
            expect(at.layer).toBe(false);
            expect(room - at.width).toBeGreaterThanOrEqual(MIN_CHAT_BESIDE);
        }
    });

    it('a panel that may not lie over the chat keeps its old limits; a row not laid out yet is beside', () => {
        expect(fitPanel(null, 560, false)).toEqual({ layer: false, width: 360 });
        expect(fitPanel(null, 0, true).layer).toBe(false);
    });
});

describe('<ResizableSidePanel layer>', () => {
    function Shows() {
        return <p>{usePanelLayout().layer ? 'over the chat' : 'beside the chat'}</p>;
    }
    function Covers() {
        return <p>{usePanelLayout().coversComposer ? 'covers the box' : 'box below'}</p>;
    }

    it('in a narrow row with no composer below it (the chat home) covers the message box and says so', () => {
        const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 560, height: 700, top: 0, left: 0, right: 560, bottom: 700, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
        try {
            const { unmount } = render(<div><div>home</div><ResizableSidePanel className="x" layer><Covers /></ResizableSidePanel></div>);
            expect(screen.getByText('covers the box')).toBeInTheDocument();
            unmount();
            render(<div><div data-chat-composer>composer</div><ResizableSidePanel className="x" layer><Covers /></ResizableSidePanel></div>);
            expect(screen.getByText('box below')).toBeInTheDocument();
        } finally {
            rect.mockRestore();
        }
    });

    it('in a narrow row lies over the chat above its composer, says so, and has no width handle', () => {
        const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 560, height: 700, top: 0, left: 0, right: 560, bottom: 700, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
        const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(132);
        try {
            render(
                <div>
                    <div><div data-chat-composer>composer</div></div>
                    <ResizableSidePanel className="x" layer><Shows /></ResizableSidePanel>
                </div>,
            );
            expect(screen.getByText('over the chat')).toBeInTheDocument();
            const column = screen.getByTestId('side-panel-column');
            expect(column).toHaveAttribute('data-layer', 'true');
            expect(column.style.bottom).toBe('132px');
            expect(screen.queryByTestId('side-panel-resize')).toBeNull();
        } finally {
            rect.mockRestore();
            height.mockRestore();
        }
    });

    it('in a wide row stands beside the chat, which keeps at least 480 px', () => {
        const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1106, height: 700, top: 0, left: 0, right: 1106, bottom: 700, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
        try {
            render(<div><ResizableSidePanel className="x" layer><Shows /></ResizableSidePanel></div>);
            expect(screen.getByText('beside the chat')).toBeInTheDocument();
            expect(screen.getByTestId('side-panel-column').style.width).toBe(`${1106 - MIN_CHAT_BESIDE}px`);
            expect(screen.getByTestId('side-panel-resize')).toBeInTheDocument();
        } finally {
            rect.mockRestore();
        }
    });
});

describe('Tab out of the file panel', () => {
    it('goes from the panel\'s last control on to the chat\'s message box', async () => {
        const user = userEvent.setup();
        render(
            <div>
                <div data-chat-composer><textarea aria-label="Message" /><button type="button">Send</button></div>
                <ResizableSidePanel className="x" layer>
                    <button type="button">Close</button>
                    <div role="tablist"><button type="button" role="tab" tabIndex={0}>Sheet1</button><button type="button" role="tab" tabIndex={-1}>Sheet2</button></div>
                </ResizableSidePanel>
            </div>,
        );
        screen.getByRole('button', { name: 'Close' }).focus();
        await user.tab();
        expect(screen.getByRole('tab', { name: 'Sheet1' })).toHaveFocus();
        await user.tab();
        expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus();
    });
});
