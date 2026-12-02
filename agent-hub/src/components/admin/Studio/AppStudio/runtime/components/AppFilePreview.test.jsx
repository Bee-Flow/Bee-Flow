import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import AppFilePreview, { firstDescriptor } from './AppFilePreview';
import { DataProvider } from '../DataContext';
import { RuntimeProvider, DEFAULT_RUNTIME } from '../RuntimeContext';

/**
 * The inline file viewer.
 *
 * Two properties are load-bearing beyond "does it render":
 *   • it fetches through authFetch and shows a blob: URL, never a raw
 *     cross-origin `src` — authFetch is the demo-mode choke point, and a bare
 *     src would turn an anonymous demo click into a real API call.
 *   • it fetches NOTHING while designing. The canvas re-renders on every
 *     keystroke; a request per render would drain the read limiter.
 */

vi.mock('@/utils/helpers', () => ({
    API_BASE: 'https://api.test',
    authFetch: (...args) => globalThis.__authFetch(...args),
}));

const engine = vi.hoisted(() => ({ openPdf: vi.fn() }));
vi.mock('@/components/shared/pdf/pdfEngine', () => ({ openPdf: engine.openPdf, isRenderCancelled: () => false }));

const STUDIO = { kind: 'studio_attachment', fileId: 'f1', name: 'invoice.pdf', mime: 'application/pdf', size: 10 };
const PENDING = { kind: 'mailbox_attachment', connectorId: 'c1', messageId: 'm1', attachmentId: 'a1', name: 'invoice.pdf', mime: 'application/pdf', size: 10 };

function blobResponse(type) {
    return { ok: true, status: 200, blob: async () => new Blob(['x'], { type }) };
}

function renderPreview(value, { mode = 'run', props = {}, style = { span: 12, height: 'lg' } } = {}) {
    const node = {
        id: 'cmp_fp',
        type: 'file_preview',
        props: { source: { kind: 'static', value }, emptyText: 'No document selected.', allowDownload: true, ...props },
        style,
    };
    return render(
        <DataProvider appId="app_1">
            <RuntimeProvider value={{ ...DEFAULT_RUNTIME, mode }}>
                <AppFilePreview node={node} />
            </RuntimeProvider>
        </DataProvider>,
    );
}

beforeEach(() => {
    engine.openPdf.mockReset();
    engine.openPdf.mockImplementation(async () => fakeDoc());
    globalThis.__authFetch = vi.fn(async () => blobResponse('application/pdf'));
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:mock-1');
    globalThis.URL.revokeObjectURL = vi.fn();
});

afterEach(() => { vi.restoreAllMocks(); });

describe('AppFilePreview', () => {
    it('shows the empty text with nothing bound', () => {
        const { getByText } = renderPreview(null);
        expect(getByText('No document selected.')).toBeTruthy();
        expect(globalThis.__authFetch).not.toHaveBeenCalled();
    });

    it('fetches once and frames a PDF from a blob URL', async () => {
        const { container } = renderPreview(STUDIO);
        await waitFor(() => expect(container.querySelector('iframe')).toBeTruthy());

        expect(globalThis.__authFetch).toHaveBeenCalledTimes(1);
        expect(globalThis.__authFetch.mock.calls[0][0]).toContain('/data/attachments/f1');
        expect(container.querySelector('iframe').getAttribute('src')).toMatch(/^blob:/);
    });

    it('renders an image as an image, not in a frame', async () => {
        globalThis.__authFetch = vi.fn(async () => blobResponse('image/png'));
        const { container } = renderPreview({ ...STUDIO, mime: 'image/png', name: 'scan.png' });
        await waitFor(() => expect(container.querySelector('img')).toBeTruthy());
        expect(container.querySelector('iframe')).toBeNull();
    });

    it('offers a download for anything it will not render inline', async () => {
        // Never frame foreign HTML or SVG on our own origin — that is a phishing
        // host, not a preview.
        globalThis.__authFetch = vi.fn(async () => blobResponse('text/html'));
        const { container, getByText } = renderPreview({ ...STUDIO, mime: 'text/html', name: 'evil.html' });
        await waitFor(() => expect(getByText('Download')).toBeTruthy());
        expect(container.querySelector('iframe')).toBeNull();
        expect(container.querySelector('img')).toBeNull();
    });

    it('hands a generated CSV over as a named download', async () => {
        // The generate_file step's descriptor lands here: a CSV is never
        // framed inline, so the download card — carrying the exact filename
        // the portal expects — is the whole delivery mechanism.
        globalThis.__authFetch = vi.fn(async () => blobResponse('text/csv'));
        const { container, getByText } = renderPreview({ kind: 'studio_attachment', fileId: 'f9', name: 'PO24118.csv', mime: 'text/csv', size: 512 });
        await waitFor(() => expect(getByText('Download')).toBeTruthy());
        expect(container.querySelector('iframe')).toBeNull();
        const link = getByText('Download').closest('a');
        expect(link.getAttribute('download')).toBe('PO24118.csv');
        expect(link.getAttribute('href')).toMatch(/^blob:/);
    });

    it('redeems a mailbox attachment before showing it', async () => {
        const calls = [];
        globalThis.__authFetch = vi.fn(async (url, opts) => {
            calls.push({ url, method: opts?.method || 'GET' });
            if (String(url).includes('/materialize')) {
                return { ok: true, status: 200, json: async () => ({ success: true, attachment: STUDIO }) };
            }
            return blobResponse('application/pdf');
        });

        const { container } = renderPreview(PENDING);
        await waitFor(() => expect(container.querySelector('iframe')).toBeTruthy());

        expect(calls[0].method).toBe('POST');
        expect(calls[0].url).toContain('/materialize');
        expect(calls[1].url).toContain('/data/attachments/f1');
    });

    it('explains a 404 as access, and Try again re-fetches', async () => {
        const user = userEvent.setup();
        globalThis.__authFetch = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }));
        const { getByText } = renderPreview(STUDIO);
        await waitFor(() => expect(getByText('You do not have access to this file.')).toBeTruthy());

        globalThis.__authFetch.mockClear();
        await user.click(getByText('Try again'));
        await waitFor(() => expect(globalThis.__authFetch).toHaveBeenCalled());
    });

    it('releases the object URL on unmount', async () => {
        const { container, unmount } = renderPreview(STUDIO);
        await waitFor(() => expect(container.querySelector('iframe')).toBeTruthy());
        unmount();
        expect(globalThis.URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-1');
    });

    it('fetches nothing at all while designing', async () => {
        const { getByText } = renderPreview(STUDIO, { mode: 'edit' });
        expect(getByText('invoice.pdf')).toBeTruthy();
        expect(globalThis.__authFetch).not.toHaveBeenCalled();
    });

    it('uses no purple', async () => {
        const { container } = renderPreview(STUDIO);
        await waitFor(() => expect(container.querySelector('iframe')).toBeTruthy());
        expect(container.innerHTML).not.toMatch(/indigo|violet|purple/i);
    });
});

describe('descriptor shapes', () => {
    it('parses a descriptor stored as JSON text', async () => {
        // A `file` column IS json text and nothing parses it on the read path,
        // so a records binding hands this component a string. Treating that as a
        // legacy URL rendered a "filename" of `pdf\",\"size\":231504,…` — the
        // tail of the JSON, split on a slash.
        const { container } = renderPreview(JSON.stringify(STUDIO));
        await waitFor(() => expect(container.querySelector('iframe')).toBeTruthy());
        expect(globalThis.__authFetch.mock.calls[0][0]).toContain('/data/attachments/f1');
    });

    it('takes the first of an array stored as JSON text', async () => {
        const { container } = renderPreview(JSON.stringify([STUDIO]));
        await waitFor(() => expect(container.querySelector('iframe')).toBeTruthy());
    });

    it('still treats a bare URL as a bare URL', () => {
        const { getByText } = renderPreview('https://example.test/a.pdf', { mode: 'edit' });
        expect(getByText('a.pdf')).toBeTruthy();
    });
});

describe('firstDescriptor — the encoding contract', () => {
    const descriptor = { kind: 'mailbox_attachment', attachmentId: 'a1', messageId: 'm1', name: 'factuur.pdf' };

    it('unwraps a DOUBLE-encoded descriptor (legacy rows)', () => {
        // Rows written while the connector pre-stringified descriptors are JSON
        // text whose first parse yields ANOTHER string. One parse returned that
        // string, nothing downstream saw a descriptor, and the preview never
        // even asked the server for the bytes — the "cannot open the PDF" bug.
        expect(firstDescriptor(JSON.stringify(JSON.stringify(descriptor)))).toEqual(descriptor);
    });

    it('keeps working on every shape it already accepted', () => {
        expect(firstDescriptor(descriptor)).toEqual(descriptor);
        expect(firstDescriptor(JSON.stringify(descriptor))).toEqual(descriptor);
        expect(firstDescriptor([descriptor])).toEqual(descriptor);
        expect(firstDescriptor(JSON.stringify([descriptor]))).toEqual(descriptor);
        expect(firstDescriptor('https://example.com/file.pdf')).toBe('https://example.com/file.pdf'); // legacy URL
        expect(firstDescriptor(null)).toBeNull();
        expect(firstDescriptor('')).toBeNull();
    });
});

describe('AppFilePreview sizing', () => {
    it('fills a sized cell instead of sitting at the frame minimum', async () => {
        // A PDF sat at 320px inside a 620px 'xl' cell: only height 'fill' used to
        // stretch the frame, so every preset and explicit height was ignored.
        for (const style of [{ span: 8, height: 'xl' }, { span: 8, heightMode: 'vh', heightValue: 85 }]) {
            const { container, unmount } = renderPreview(STUDIO, { style });
            await waitFor(() => expect(container.querySelector('iframe')).toBeTruthy());
            const frame = container.querySelector('iframe');
            expect(frame.className).toContain('flex-1');
            expect(frame.className).not.toContain('min-h-[20rem]');
            expect(frame.parentElement.className).toContain('h-full');
            unmount();
        }
    });

    it('keeps a readable minimum when the cell has no height', async () => {
        const { container } = renderPreview(STUDIO, { style: { span: 12 } });
        await waitFor(() => expect(container.querySelector('iframe')).toBeTruthy());
        expect(container.querySelector('iframe').className).toContain('min-h-[20rem]');
    });
});

function fakeDoc(numPages = 3) {
    return {
        numPages,
        getPage: async () => ({
            width: 600, height: 800,
            render: (canvas) => { canvas.width = 10; canvas.height = 10; return { promise: Promise.resolve(), cancel: () => {} }; },
        }),
        destroy: vi.fn(),
    };
}

const DESC = { kind: 'studio_attachment', fileId: 'f1', name: '811424.pdf', mime: 'application/pdf', size: 10 };
const renderViewer = (props = {}) => renderPreview(DESC, { props });

describe('AppFilePreview viewer "app"', () => {
    beforeEach(() => {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
        Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
    });
    afterEach(() => {
        delete HTMLElement.prototype.clientWidth;
        delete HTMLElement.prototype.clientHeight;
    });

    it('keeps the browser iframe by default', async () => {
        const { container } = renderViewer();
        await waitFor(() => expect(container.querySelector('iframe')).toBeTruthy());
        expect(container.querySelector('iframe')?.getAttribute('title')).toBe('811424.pdf');
        expect(screen.getByLabelText('Download 811424.pdf')).toBeTruthy();
        expect(engine.openPdf).not.toHaveBeenCalled();
    });

    it('app viewer shows the file name, page x / y and changes zoom', async () => {
        const user = userEvent.setup();
        const { container } = renderViewer({ viewer: 'app' });
        await waitFor(() => expect(screen.getByText('1 / 3')).toBeTruthy());
        expect(container.querySelector('iframe')).toBeNull();
        expect(screen.getByText('811424.pdf')).toBeTruthy();
        const before = screen.getByText(/%$/).textContent;
        await user.click(screen.getByLabelText('Zoom in'));
        expect(screen.getByText(/%$/).textContent).not.toBe(before);
        expect(container.querySelectorAll('[data-pdf-viewer-page]').length).toBe(3);
        expect(screen.getByLabelText('Download 811424.pdf')).toBeTruthy();
    });

    it('hides the download button when downloads are off', async () => {
        renderViewer({ viewer: 'app', allowDownload: false });
        await waitFor(() => expect(screen.getByText('1 / 3')).toBeTruthy());
        expect(screen.queryByLabelText('Download 811424.pdf')).toBeNull();
    });

    it('falls back to the download card when pdf.js rejects', async () => {
        engine.openPdf.mockRejectedValue(new Error('broken'));
        const { container } = renderViewer({ viewer: 'app' });
        await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not open this file.'));
        expect(container.querySelector('iframe')).toBeNull();
        expect(screen.getByText('Download')).toBeTruthy();
    });
});
