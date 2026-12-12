import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { codeApp, DraftPin, inCodeEditor, overviewOf, serveCode, stopServing, type CodeRequest } from './codeEditor.testkit';
import { asBuilder } from '../collab/buildRights.testkit';
import CodeFilesView from './CodeFilesView';

const H1 = `sha256:${'1'.repeat(64)}`;
const H2 = `sha256:${'2'.repeat(64)}`;
const PIN = { tree: `sha256:${'d'.repeat(64)}`, build: `sha256:${'e'.repeat(64)}`, schema: `sha256:${'f'.repeat(64)}`, bundle: `sha256:${'a'.repeat(64)}` };
const LIBS = { libraries: [
    { id: 'lib_1', name: 'finance', title: 'Finance', fileCount: 2, latest: { version: 2, releaseHash: H2 }, updatedAt: null },
    { id: 'lib_2', name: 'legal', title: '', fileCount: 1, latest: null, updatedAt: null },
] };

function serve(answer?: (req: CodeRequest) => { status?: number; body: unknown }) {
    return serveCode(answer ?? ((req) => (req.url.includes('/code/build') ? { body: { status: 'ok', buildId: PIN.build, cached: false, diagnostics: [], pin: { ...PIN, ...((req.body as { libraries?: object } | null)?.libraries && Object.keys((req.body as { libraries: object }).libraries).length ? { libraries: (req.body as { libraries: object }).libraries } : {}) } } } : { body: {} })),
        undefined, (req) => (req.url.includes('/studio-apps/libraries') ? { body: LIBS } : null));
}

describe('the libraries of the organisation in the Code panel', () => {
    afterEach(stopServing);

    it('lists the libraries with their state; using one builds the code against the release and pins it in the draft', async () => {
        const seen = serve();
        render(inCodeEditor(<><CodeFilesView appId="app_code1" /><DraftPin /></>));
        const row = await waitFor(() => { const el = document.querySelector('[data-library-row="finance"]'); if (!el) throw new Error('no row yet'); return el as HTMLElement; });
        expect(within(row).getByText('Not used by this app. Latest release: 2.')).toBeInTheDocument();
        expect(document.querySelector('[data-library-row="legal"]')).toHaveTextContent('No release yet.');
        await userEvent.click(within(row).getByRole('button', { name: 'Use' }));
        await waitFor(() => expect(screen.getByTestId('draft-pin').textContent).toContain(H2));
        const build = seen.find((r) => r.method === 'POST' && r.url.includes('/code/build'));
        expect(build?.body).toEqual({ libraries: { finance: H2 } });
        expect(JSON.parse(screen.getByTestId('draft-pin').textContent as string).libraries).toEqual({ finance: H2 });
    });

    it('a pin on an older release offers the newer one, and "Stop using" takes the pin out', async () => {
        const seen = serve();
        render(inCodeEditor(<><CodeFilesView appId="app_code1" /><DraftPin /></>, codeApp({ code: { ...PIN, libraries: { finance: H1 } } })));
        const row = await waitFor(() => { const el = document.querySelector('[data-library-row="finance"]'); if (!el) throw new Error('no row yet'); return el as HTMLElement; });
        expect(row).toHaveTextContent('In use, a newer release is there.');
        await userEvent.click(within(row).getByRole('button', { name: 'Move to release 2' }));
        await waitFor(() => expect(JSON.parse(screen.getByTestId('draft-pin').textContent as string).libraries).toEqual({ finance: H2 }));
        expect(seen.filter((r) => r.url.includes('/code/build')).at(-1)?.body).toEqual({ libraries: { finance: H2 } });
        await userEvent.click(within(document.querySelector('[data-library-row="finance"]') as HTMLElement).getByRole('button', { name: 'Stop using' }));
        await waitFor(() => expect(JSON.parse(screen.getByTestId('draft-pin').textContent as string).libraries).toBeUndefined());
        expect(seen.filter((r) => r.url.includes('/code/build')).at(-1)?.body).toEqual({ libraries: {} });
    });

    it('a builder who is not the owner sees the libraries but cannot use, move or manage them', async () => {
        serve();
        render(inCodeEditor(asBuilder(<CodeFilesView appId="app_code1" />)));
        await waitFor(() => expect(document.querySelector('[data-library-row="finance"]')).not.toBeNull());
        for (const name of ['Use', 'Stop using', 'Manage libraries']) expect(screen.queryByRole('button', { name })).toBeNull();
    });

    it('a problem in a library file is said by the name apps import it by and is not a link to a file of the app', async () => {
        const build = `sha256:${'9'.repeat(64)}`;
        serveCode(() => ({ body: {} }), () => overviewOf({ buildId: build, status: 'failed', diagnostics: [{ file: '@org/finance/index.ts', line: 2, col: 9, code: 'TS2322', message: "Type 'number' is not assignable to type 'string'." }] }), (req) => (req.url.includes('/studio-apps/libraries') ? { body: LIBS } : null));
        render(inCodeEditor(<CodeFilesView appId="app_code1" />, codeApp({ code: { ...PIN, build, libraries: { finance: H1 } } })));
        const text = await screen.findByText("@org/finance/index.ts, line 2: Type 'number' is not assignable to type 'string'.");
        expect(text.tagName).toBe('P');
        expect(screen.queryByRole('button', { name: /@org\/finance\/index\.ts/ })).toBeNull();
    });
});
