import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '@/test/recordingFetch';
import { connection, item, refusal, renderDrive, stubDriveApi, type DriveCall } from '@/test/driveFoldersKit';
import LiveFolderView from './LiveFolderView';

const ITEMS = 'GET /api/drive-connections/dc_1/items';
const FILE = 'GET /api/drive-connections/dc_1/file';

beforeEach(() => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:drive-file'), revokeObjectURL: vi.fn() }));
});
afterEach(() => { vi.unstubAllGlobals(); });

const level = (items: unknown[], nextPage: string | null = null, ref = 'plans') => ({ folder: { ref, name: 'Plans' }, items, nextPage });

describe('the live folder view', () => {
    it('lists one level with the type, size and date of each row, and loads more on request', async () => {
        const calls = stubDriveApi({
            [ITEMS]: (call: DriveCall) => jsonResponse(call.query.get('page') === 'p2'
                ? level([item('Budget.xlsx')])
                : level([item('Sub', { type: 'folder', size: null, format: null }), item('Report.pdf', { size: 2_621_440 })], 'p2')),
        });
        renderDrive(<LiveFolderView connection={connection()} />);
        const report = await screen.findByRole('button', { name: 'Open Report.pdf' });
        expect(report).toHaveTextContent('PDF');
        expect(report).toHaveTextContent('2.5 MB');
        expect(screen.getByRole('button', { name: 'Open folder Sub' })).toHaveTextContent('Folder');
        expect(screen.getByText('In OneDrive')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
        expect(await screen.findByRole('button', { name: 'Open Budget.xlsx' })).toBeInTheDocument();
        expect(calls.filter((c) => c.path.endsWith('/items')).map((c) => c.query.get('page'))).toEqual([null, 'p2']);
        expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    });

    it('opens a subfolder with a breadcrumb back up', async () => {
        const calls = stubDriveApi({
            [ITEMS]: (call: DriveCall) => jsonResponse(call.query.get('parent') === '/Sub' ? level([item('Deep.txt')], null, '/Sub') : level([item('Sub', { type: 'folder' })])),
        });
        renderDrive(<LiveFolderView connection={connection()} />);
        await userEvent.click(await screen.findByRole('button', { name: 'Open folder Sub' }));
        expect(await screen.findByRole('button', { name: 'Open Deep.txt' })).toBeInTheDocument();
        const crumbs = screen.getByRole('navigation', { name: 'Where you are' });
        expect(within(crumbs).getByText('Sub')).toHaveAttribute('aria-current', 'location');
        await userEvent.click(within(crumbs).getByRole('button', { name: 'Plans' }));
        expect(await screen.findByRole('button', { name: 'Open folder Sub' })).toBeInTheDocument();
        // Back up shows the level at once and asks the drive again: the view is live.
        await waitFor(() => expect(calls.map((c) => c.query.get('parent'))).toEqual([null, '/Sub', null]));
    });

    it('a throttled drive: "just a moment" with the wait, and a retry', async () => {
        let throttled = true;
        stubDriveApi({ [ITEMS]: () => (throttled ? refusal(503, 'drive_throttled', { retryAfterSeconds: 30 }) : jsonResponse(level([item('Report.pdf')]))) });
        renderDrive(<LiveFolderView connection={connection()} />);
        expect(await screen.findByText(/Just a moment, try again shortly: OneDrive asked for 30 seconds of rest/)).toBeInTheDocument();
        throttled = false;
        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByRole('button', { name: 'Open Report.pdf' })).toBeInTheDocument();
    });

    it('a locked folder and a folder that is gone say what to do', async () => {
        stubDriveApi({ [ITEMS]: refusal(423, 'drive_locked') });
        const { unmount } = renderDrive(<LiveFolderView connection={connection({ provider: 'nextcloud' })} />);
        expect(await screen.findByText(/Your encryption key is not loaded/)).toBeInTheDocument();
        unmount();
        stubDriveApi({ [ITEMS]: refusal(404, 'drive_no_access') });
        renderDrive(<LiveFolderView connection={connection()} />);
        expect(await screen.findByText('This is no longer in OneDrive, or you no longer have access to it.')).toBeInTheDocument();
    });

    it('opens a picture and a text file read-only in the viewer, from the file route', async () => {
        const calls = stubDriveApi({
            [ITEMS]: level([item('Photo.png'), item('Notes.txt')]),
            [FILE]: (call: DriveCall) => new Response(call.query.get('item') === '/Notes.txt' ? 'Meeting at ten' : new Uint8Array([137, 80, 78, 71])),
        });
        renderDrive(<LiveFolderView connection={connection()} />);
        await userEvent.click(await screen.findByRole('button', { name: 'Open Photo.png' }));
        const viewer = await screen.findByRole('dialog', { name: 'Photo.png' });
        expect(await within(viewer).findByRole('img', { name: 'Photo.png' })).toHaveAttribute('src', 'blob:drive-file');
        expect(within(viewer).getByRole('link', { name: 'Open in OneDrive' })).toHaveAttribute('href', 'https://drive.example.test/Photo.png');
        await userEvent.click(within(viewer).getByRole('button', { name: 'Close' }));
        await userEvent.click(screen.getByRole('button', { name: 'Open Notes.txt' }));
        expect(await screen.findByText('Meeting at ten')).toBeInTheDocument();
        expect(calls.filter((c) => c.path.endsWith('/file')).map((c) => [c.query.get('item'), c.query.get('download')])).toEqual([['/Photo.png', null], ['/Notes.txt', null]]);
    });

    it('a Word file says where it opens and offers the drive and a download, without fetching it', async () => {
        const calls = stubDriveApi({ [ITEMS]: level([item('Letter.docx')]) });
        renderDrive(<LiveFolderView connection={connection()} />);
        await userEvent.click(await screen.findByRole('button', { name: 'Open Letter.docx' }));
        const viewer = await screen.findByRole('dialog', { name: 'Letter.docx' });
        expect(within(viewer).getByText("Word files don't open in Bee Flow yet. Open it in OneDrive or download it.")).toBeInTheDocument();
        expect(within(viewer).getByRole('link', { name: 'Open in OneDrive' })).toBeInTheDocument();
        expect(within(viewer).getByRole('button', { name: 'Download' })).toBeInTheDocument();
        expect(calls.some((c) => c.path.endsWith('/file'))).toBe(false);
    });

    it('moves between rows with the arrow keys, Home and End', async () => {
        stubDriveApi({ [ITEMS]: level([item('A.pdf'), item('B.pdf'), item('C.pdf')]) });
        renderDrive(<LiveFolderView connection={connection()} />);
        const a = await screen.findByRole('button', { name: 'Open A.pdf' });
        a.focus();
        await userEvent.keyboard('{ArrowDown}');
        expect(screen.getByRole('button', { name: 'Open B.pdf' })).toHaveFocus();
        await userEvent.keyboard('{End}');
        expect(screen.getByRole('button', { name: 'Open C.pdf' })).toHaveFocus();
        await userEvent.keyboard('{Home}');
        expect(a).toHaveFocus();
        await waitFor(() => expect(screen.getByRole('button', { name: 'Open A.pdf' })).toHaveFocus());
    });
});
