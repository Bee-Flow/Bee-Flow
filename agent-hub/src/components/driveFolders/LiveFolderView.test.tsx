import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '@/test/recordingFetch';
import { connection, item, refusal, renderDrive, stubDriveApi, type DriveCall } from '@/test/driveFoldersKit';
import type { PdfDocHandle } from '@/components/shared/pdf/pdfTypes';
import LiveFolderView from './LiveFolderView';

const ITEMS = 'GET /api/drive-connections/dc_1/items';
const FILE = 'GET /api/drive-connections/dc_1/file';
const PREVIEW = 'GET /api/drive-connections/dc_1/preview';

const engine = (pages: number) => vi.fn(async (): Promise<PdfDocHandle> => ({
    numPages: pages,
    getPage: async () => ({ width: 595, height: 842, render: () => ({ promise: Promise.resolve(), cancel: () => {} }) }),
    destroy: () => {},
}));

const GRID = {
    sheets: [{ name: 'Sheet1' }], sheet: 'Sheet1', size: { rows: 2, columns: 2 }, frozen: null, columns: [], merges: [], styles: [],
    from: 1, to: 2, rows: [{ row: 1, cells: [{ column: 1, text: 'Total 2026' }, { column: 2, text: '1.975,30' }] }],
};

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

    it('can sort the loaded OneDrive items by date and keep a pinned folder at the top', async () => {
        stubDriveApi({ [ITEMS]: jsonResponse(level([
            item('Archive', { type: 'folder', modifiedAt: '2026-10-01T10:00:00Z' }),
            item('Report.pdf', { modifiedAt: '2026-11-02T10:00:00Z' }),
        ])) });
        renderDrive(<LiveFolderView connection={connection()} />);
        const rows = within(await screen.findByRole('list', { name: 'Plans' }));
        await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'updated');
        expect(rows.getAllByRole('listitem')[0]).toHaveTextContent('Report.pdf');
        await userEvent.click(screen.getByRole('button', { name: 'Pin to top · Archive' }));
        expect(rows.getAllByRole('listitem')[0]).toHaveTextContent('Archive');
        await userEvent.click(screen.getByRole('button', { name: 'Unpin · Archive' }));
        expect(rows.getAllByRole('listitem')[0]).toHaveTextContent('Report.pdf');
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
        renderDrive(<LiveFolderView connection={connection({ provider: 'nextcloud' })} />);
        expect(await screen.findByText('This folder is no longer where it was in Nextcloud: it was renamed, moved or removed, or you lost access. Disconnect it and connect it again.')).toBeInTheDocument();
    });

    it('a subfolder that went away since the level was listed says so plainly', async () => {
        stubDriveApi({
            [ITEMS]: (call: DriveCall) => (call.query.get('parent') === '/Sub'
                ? refusal(404, 'drive_no_access')
                : jsonResponse(level([item('Sub', { ref: '/Sub', type: 'folder', size: null, format: null })]))),
        });
        renderDrive(<LiveFolderView connection={connection()} />);
        await userEvent.click(await screen.findByRole('button', { name: 'Open folder Sub' }));
        expect(await screen.findByText('This is no longer in OneDrive, or you no longer have access to it.')).toBeInTheDocument();
    });

    it('a drive on an internal address the server may not call says who can allow it', async () => {
        stubDriveApi({ [ITEMS]: refusal(503, 'drive_address_refused') });
        renderDrive(<LiveFolderView connection={connection({ provider: 'nextcloud' })} />);
        expect(await screen.findByText('Nextcloud is on an internal network address that this Bee Flow server may not call yet. Your administrator must allow it first.')).toBeInTheDocument();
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

    it('a Word file opens read-only as the converter\'s pages, asked of the preview route', async () => {
        let busy = true;
        const calls = stubDriveApi({
            [ITEMS]: level([item('Letter.docx')]),
            [PREVIEW]: () => (busy ? jsonResponse({ status: 'rendering', position: 0, retryAfterMs: 1 }, 202) : new Response('%PDF-1.7 pages', { headers: { 'content-type': 'application/pdf' } })),
        });
        renderDrive(<LiveFolderView connection={connection()} openPdf={engine(2)} />);
        await userEvent.click(await screen.findByRole('button', { name: 'Open Letter.docx' }));
        const viewer = await screen.findByRole('dialog', { name: 'Letter.docx' });
        expect(await within(viewer).findByText('Preparing the preview…')).toBeInTheDocument();
        busy = false;
        expect(await within(viewer).findByRole('region', { name: 'Pages of Letter.docx' }, { timeout: 4000 })).toBeInTheDocument();
        expect(within(viewer).queryByText(/don't open in Bee Flow/)).not.toBeInTheDocument();
        expect(within(viewer).getByRole('link', { name: 'Open in OneDrive' })).toBeInTheDocument();
        const asked = calls.filter((c) => c.path.endsWith('/preview'));
        expect(asked.every((c) => c.query.get('part') === 'pdf' && c.query.get('item') === '/Letter.docx')).toBe(true);
        expect(calls.some((c) => c.path.endsWith('/file'))).toBe(false);
    });

    it('without a converter a Word file keeps saying where it opens', async () => {
        stubDriveApi({ [ITEMS]: level([item('Letter.docx')]), [PREVIEW]: refusal(503, 'renderer_unavailable') });
        renderDrive(<LiveFolderView connection={connection()} openPdf={engine(1)} />);
        await userEvent.click(await screen.findByRole('button', { name: 'Open Letter.docx' }));
        const viewer = await screen.findByRole('dialog', { name: 'Letter.docx' });
        expect(await within(viewer).findByText('There is no preview of Word files on this server. Open it in OneDrive or download it.')).toBeInTheDocument();
        expect(within(viewer).getByRole('button', { name: 'Download' })).toBeInTheDocument();
    });

    it('an Excel file opens read-only in the grid, a window of rows at a time', async () => {
        const calls = stubDriveApi({ [ITEMS]: level([item('Prices.xlsx')]), [PREVIEW]: GRID });
        renderDrive(<LiveFolderView connection={connection()} />);
        await userEvent.click(await screen.findByRole('button', { name: 'Open Prices.xlsx' }));
        const viewer = await screen.findByRole('dialog', { name: 'Prices.xlsx' });
        expect(await within(viewer).findByText('Total 2026')).toBeInTheDocument();
        const asked = calls.find((c) => c.path.endsWith('/preview'));
        expect([asked?.query.get('part'), asked?.query.get('item'), asked?.query.get('rowsFrom'), asked?.query.get('rowsTo')]).toEqual(['grid', '/Prices.xlsx', '1', '100']);
    });

    it('an Excel file the drive does not hand over says why, not that this server has no preview of it', async () => {
        let answer = refusal(503, 'drive_unavailable');
        stubDriveApi({ [ITEMS]: level([item('Prices.xlsx')]), [PREVIEW]: () => answer });
        renderDrive(<LiveFolderView connection={connection()} />);
        await userEvent.click(await screen.findByRole('button', { name: 'Open Prices.xlsx' }));
        const viewer = await screen.findByRole('dialog', { name: 'Prices.xlsx' });
        expect(await within(viewer).findByText('OneDrive can\'t be reached right now. Try again in a moment.')).toBeInTheDocument();
        expect(within(viewer).queryByText(/There is no preview of/)).not.toBeInTheDocument();
        answer = refusal(502, 'drive_unexpected_answer');
        await userEvent.click(within(viewer).getByRole('button', { name: 'Try again' }));
        expect(await within(viewer).findByText('OneDrive answered in a way Bee Flow does not accept, so this could not be opened. Open it in OneDrive instead.')).toBeInTheDocument();
        answer = jsonResponse(GRID);
        await userEvent.click(within(viewer).getByRole('button', { name: 'Try again' }));
        expect(await within(viewer).findByText('Total 2026')).toBeInTheDocument();
    });

    it('a Word file the drive does not hand over says why, not that this server has no preview of it', async () => {
        stubDriveApi({ [ITEMS]: level([item('Letter.docx')]), [PREVIEW]: refusal(503, 'drive_unavailable') });
        renderDrive(<LiveFolderView connection={connection()} openPdf={engine(1)} />);
        await userEvent.click(await screen.findByRole('button', { name: 'Open Letter.docx' }));
        const viewer = await screen.findByRole('dialog', { name: 'Letter.docx' });
        expect(await within(viewer).findByText('OneDrive can\'t be reached right now. Try again in a moment.')).toBeInTheDocument();
        expect(within(viewer).queryByText(/There is no preview of/)).not.toBeInTheDocument();
    });

    it('a drive that no longer takes the person\'s sign-in says to reconnect, not that it can\'t be reached', async () => {
        stubDriveApi({ [ITEMS]: refusal(503, 'drive_unreachable') });
        renderDrive(<LiveFolderView connection={connection()} />);
        expect(await screen.findByText('Bee Flow could not open OneDrive with your account. It may need to be reconnected under Settings, Connections.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Go to Connections' })).toBeInTheDocument();
        expect(screen.queryByText(/can't be reached/)).not.toBeInTheDocument();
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
