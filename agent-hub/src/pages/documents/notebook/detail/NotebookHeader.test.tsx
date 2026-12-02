import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import { DocumentPlaceProvider } from '../../editor/documentPlace';
import { useRenameItem } from '../../editor/editorBarParts';
import NotebookBar, { type NotebookBarProps } from './NotebookBar';
import NotebookSaveStatus from './NotebookSaveStatus';

const PROJECT = { id: 'p1', name: 'Launch plan', kind: 'workspace' as const, color: null, icon: null, role: 'editor' as const };

beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ sharing: { audience: 'private' }, members: [] }), { status: 200, headers: { 'content-type': 'application/json' } }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const toggle = (open = false) => ({ open, toggle: vi.fn() });

function barProps(over: Partial<NotebookBarProps> = {}): Omit<NotebookBarProps, 'rename'> {
    return {
        data: { notebook: { id: 'nb1', userId: 'me', name: 'Research', documentContent: '', version: 1, projectId: null, role: 'owner' }, sources: [], project: null, collab: { eligible: false } },
        me: { id: 'me', name: 'Mia' }, readOnly: false, isPanel: false, onLeave: vi.fn(), onRename: vi.fn(), status: <span>Saved</span>, meta: '2 sources',
        bee: toggle(true), sources: toggle(true), outline: toggle(), history: toggle(), comments: null, onPalette: vi.fn(),
        onOpenProject: vi.fn(), onChanged: vi.fn(), exports: { hasContent: true, busy: false, onExport: vi.fn() }, ...over,
    };
}

/** The bar with its Rename, as the notebook page puts them together. */
function Bar(props: Omit<NotebookBarProps, 'rename'>) {
    const rename = useRenameItem(props.data.notebook.name, !props.readOnly, props.onRename);
    return <NotebookBar {...props} rename={rename} />;
}

const inProject = () => ({ ...barProps().data, notebook: { ...barProps().data.notebook, userId: 'alice', projectId: 'p1', role: 'viewer' as const }, project: PROJECT });
const menu = async (name: string) => {
    await userEvent.click(screen.getByRole('button', { name }));
    return screen.getAllByRole('menuitem').map((m) => m.textContent);
};

describe('NotebookBar', () => {
    it('has the controls of every document: back, the name, Ask Bee, Share, Download and More', async () => {
        const p = barProps();
        render(<Bar {...p} />, { wrapper: queryWrapper() });
        const names = within(screen.getByTestId('page-header')).getAllByRole('button')
            .filter((b) => b.dataset.testid !== 'home-chip' && b.dataset.testid !== 'page-header-back').map((b) => b.getAttribute('aria-label') || b.textContent);
        expect(names).toEqual(['Documents', 'Research', 'Ask Bee', 'Share', 'Download', 'More']);
        await userEvent.click(screen.getByRole('button', { name: 'Ask Bee' }));
        expect(p.bee.toggle).toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'Sources' }));
        expect(p.sources?.toggle).toHaveBeenCalled();
        expect(await menu('Download')).toEqual(['Download Word', 'Download PDF']);
        await userEvent.click(screen.getByRole('menuitem', { name: 'Download Word' }));
        expect(p.exports.onExport).toHaveBeenCalledWith('docx');
        expect(await menu('More')).toEqual(['Rename', 'Outline', 'History', 'All commands', 'Move to project…', 'Archive']);
        expect(screen.getByTestId('notebook-meta')).toHaveTextContent('2 sources');
    });

    it('an archived notebook offers to restore it or delete it for good, and nothing that files it', async () => {
        const p = barProps({ readOnly: true, data: { ...barProps().data, notebook: { ...barProps().data.notebook, archived: true } } });
        render(<Bar {...p} />, { wrapper: queryWrapper() });
        expect(await menu('More')).toEqual(['Outline', 'History', 'All commands', 'Restore', 'Delete for good']);
        await userEvent.click(screen.getByRole('menuitem', { name: 'Restore' }));
        await vi.waitFor(() => expect(p.onChanged).toHaveBeenCalled());
    });

    it('archiving it leaves it', async () => {
        const p = barProps();
        render(<Bar {...p} />, { wrapper: queryWrapper() });
        await menu('More');
        await userEvent.click(screen.getByRole('menuitem', { name: 'Archive' }));
        await vi.waitFor(() => expect(p.onLeave).toHaveBeenCalled());
        expect(vi.mocked(globalThis.fetch).mock.calls.some(([url]) => String(url).includes('/notebooks/nb1/archive'))).toBe(true);
    });

    it('renames where the name stands', async () => {
        const p = barProps();
        render(<Bar {...p} />, { wrapper: queryWrapper() });
        await userEvent.click(screen.getByRole('button', { name: 'Research' }));
        await userEvent.clear(screen.getByRole('textbox', { name: 'Name' }));
        await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Interviews{Enter}');
        expect(p.onRename).toHaveBeenCalledWith('Interviews');
    });

    it('Share opens who can read it, in the same dialog as the chip', async () => {
        render(<Bar {...barProps()} />, { wrapper: queryWrapper() });
        await userEvent.click(screen.getByTestId('document-share'));
        expect(await screen.findByRole('dialog', { name: 'Share Research' })).toBeInTheDocument();
    });

    it('a viewer sees "View only" and the project it belongs to, with the way there', async () => {
        const p = barProps({ readOnly: true, data: inProject(), comments: toggle() });
        render(<Bar {...p} />, { wrapper: queryWrapper() });
        expect(screen.getByTestId('notebook-view-only')).toHaveTextContent('View only');
        expect(screen.getByTestId('home-chip')).toHaveTextContent('Launch plan');
        expect(screen.queryByTestId('editable-title')).not.toBeInTheDocument();
        expect(await menu('More')).toEqual(['Outline', 'Comments', 'History', 'All commands', 'Open the project']);
        await userEvent.click(screen.getByRole('menuitem', { name: 'Open the project' }));
        expect(p.onOpenProject).toHaveBeenCalledWith('p1');
    });

    it('inside its project goes back to the Library and offers no way to where the reader already is', async () => {
        const p = barProps({ data: inProject() });
        render(<DocumentPlaceProvider value="project"><Bar {...p} /></DocumentPlaceProvider>, { wrapper: queryWrapper() });
        await userEvent.click(screen.getByRole('button', { name: 'Library' }));
        expect(p.onLeave).toHaveBeenCalled();
        expect(await menu('More')).not.toContain('Open the project');
    });
});

describe('NotebookSaveStatus', () => {
    it('says what is true for each state, and a failed save is a retry button', async () => {
        const user = userEvent.setup();
        const onRetry = vi.fn();
        const { rerender } = render(<NotebookSaveStatus mode="saving" />);
        expect(screen.getByRole('status')).toHaveTextContent('Saving…');
        rerender(<NotebookSaveStatus mode="live" />);
        expect(screen.getByRole('status')).toHaveTextContent('Saved as you type');
        rerender(<NotebookSaveStatus mode="offline" />);
        expect(screen.getByRole('status')).toHaveTextContent('Offline');
        rerender(<NotebookSaveStatus mode="idle" lastSavedAt={Date.now()} />);
        expect(screen.getByRole('status')).toHaveTextContent('Saved just now');
        rerender(<NotebookSaveStatus mode="readonly" />);
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        rerender(<NotebookSaveStatus mode="error" onRetry={onRetry} />);
        await user.click(screen.getByRole('button', { name: /Save failed/ }));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });
});
