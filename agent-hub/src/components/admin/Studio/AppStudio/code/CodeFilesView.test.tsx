import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codeApp, DraftPin, ENTRY, inCodeEditor, overviewOf, serveCode, stopServing, type CodeRequest } from './codeEditor.testkit';
import { useAppEditor } from '../state/AppEditorContext';
import { asBuilder } from '../collab/buildRights.testkit';
import { act } from '@testing-library/react';
import { reportDrawError } from '../runtime/code/drawErrors';
import CodeDrawer from './CodeDrawer';
import CodeFilesView, { withBuildPin } from './CodeFilesView';

const PIN = { tree: `sha256:${'d'.repeat(64)}`, build: `sha256:${'e'.repeat(64)}`, schema: `sha256:${'f'.repeat(64)}`, bundle: `sha256:${'1'.repeat(64)}` };

const writesOf = (seen: CodeRequest[]) => seen.filter((r) => r.method === 'PUT');

/** An edit to the draft from elsewhere in the editor: renames the app, and shows its name. */
function Renamer() {
    const { definition, dispatch } = useAppEditor();
    const rename = () => { if (definition) dispatch({ type: 'set_definition', definition: { ...definition, meta: { ...definition.meta, name: 'Renamed' } } }); };
    return <><output data-testid="draft-name">{String(definition?.meta?.name ?? '')}</output><button type="button" aria-label="rename" onClick={rename} /></>;
}

async function openEntry(answer: Parameters<typeof serveCode>[0], chrome = {}, overview?: Parameters<typeof serveCode>[1], focus: string | null = 'OrderTable') {
    const seen = serveCode(answer, overview);
    render(inCodeEditor(<><CodeFilesView appId="app_code1" focus={focus} /><DraftPin /></>, codeApp(), chrome));
    const box = await waitFor(() => {
        const editor = screen.getAllByRole('textbox').find((el) => el.tagName === 'TEXTAREA');
        if (!editor) throw new Error('the file editor is not open');
        return editor;
    });
    return { seen, box };
}

describe('the Code panel', () => {
    afterEach(stopServing);

    it('saves a hand edit as a compare-and-set on the version the file was opened at', async () => {
        const { seen, box } = await openEntry(() => ({ body: { path: ENTRY, version: 3, sha256: 'x', changed: true } }));
        expect(box).toHaveValue('export function OrderTable() { return null; }');
        await userEvent.type(box, ' // checked');
        await userEvent.click(screen.getByRole('button', { name: 'Save file' }));
        await screen.findByText('Saved. Build to check and use it.');
        const [write] = writesOf(seen);
        expect(write.url).toContain(`path=${encodeURIComponent(ENTRY)}`);
        expect(write.body).toEqual({ text: 'export function OrderTable() { return null; } // checked', expectedVersion: 2 });
    });

    it('a builder reads the code, and is told that the owner changes and builds it: no save, build, new file or Edit', async () => {
        const seen = serveCode(() => ({ body: {} }));
        render(inCodeEditor(asBuilder(<CodeFilesView appId="app_code1" focus="OrderTable" />)));
        expect(await screen.findByRole('note')).toHaveTextContent('Only the owner of the app changes and builds its code. You can read it here.');
        const box = await waitFor(() => screen.getAllByRole('textbox').find((el) => el.tagName === 'TEXTAREA') as HTMLElement);
        // Read-only in the box itself (the code editor gets the same option), not typed in and then dropped.
        expect(box).toHaveAttribute('readonly');
        await userEvent.type(box, ' // mine');
        expect(box).toHaveValue('export function OrderTable() { return null; }');
        for (const name of ['Save file', 'Build', 'New file', 'Edit']) expect(screen.queryByRole('button', { name })).toBeNull();
        expect(seen.filter((r) => r.method !== 'GET')).toEqual([]);
    });

    it('a file changed in between saves nothing, says so, and overwrites only when asked', async () => {
        let first = true;
        const { seen, box } = await openEntry((req) => {
            if (req.method !== 'PUT') return { body: {} };
            if (first) { first = false; return { status: 409, body: { error: 'The file changed since you opened it.', code: 'code_file_conflict', current: 5 } }; }
            return { body: { path: ENTRY, version: 6, sha256: 'y', changed: true } };
        });
        await userEvent.type(box, ' // mine');
        await userEvent.click(screen.getByRole('button', { name: 'Save file' }));
        await screen.findByText('This file changed since you opened it. Nothing was saved.');
        await userEvent.click(screen.getByRole('button', { name: 'Overwrite with my text' }));
        await screen.findByText('Saved. Build to check and use it.');
        expect(writesOf(seen).map((w) => (w.body as { expectedVersion: number }).expectedVersion)).toEqual([2, 5]);
    });

    it('Edit (Bewerken) drafts a request about this file for the builder', async () => {
        const askAi = vi.fn();
        await openEntry(() => ({ body: {} }), { askAi });
        await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
        expect(askAi).toHaveBeenCalledWith(expect.stringContaining(ENTRY), { kind: 'codeFile', filePath: ENTRY });
    });

    it('lists the last build\'s problems of the open file under the editor; one click puts the cursor on its line', async () => {
        const { box } = await openEntry(() => ({ body: {} }));
        const problems = screen.getByText('Problems in this file (from the last build)').parentElement!;
        const line = within(problems).getByRole('button', { name: 'Line 3: Property "totl" does not exist.' });
        await userEvent.type(box, '{Enter}a{Enter}total');
        // The box shows a few lines at a time: the click scrolls the line into view, not only selects it,
        // to where the line really is on screen (the first line wraps over several rows: measured 120 px).
        Object.defineProperty(box, 'clientHeight', { configurable: true, value: 36 });
        let scrolled = 0;
        Object.defineProperty(box, 'scrollTop', { configurable: true, get: () => scrolled, set: (v: number) => { scrolled = v; } });
        const measured = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(120);
        try {
            await userEvent.click(line);
        } finally {
            measured.mockRestore();
        }
        expect(box).toHaveFocus();
        const el = box as HTMLTextAreaElement;
        expect(el.value.slice(el.selectionStart, el.selectionEnd)).toBe('total');
        expect(scrolled).toBe(120 - 18);
    });

    it('a new file with a path the code cannot hold is refused in a plain sentence, gone again once the path is changed', async () => {
        serveCode((req) => (req.method === 'PUT' ? { status: 422, body: { error: 'A code file ends in one of .ts, .tsx.', code: 'code_file_invalid' } } : { body: {} }));
        render(inCodeEditor(<CodeFilesView appId="app_code1" />));
        const input = await screen.findByLabelText('Path of the new file');
        await userEvent.type(input, 'notes.txt');
        await userEvent.click(screen.getByRole('button', { name: 'New file' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Give a path inside the code, without spaces, that ends in .ts or .tsx');
        await userEvent.type(input, 'x');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('a new file refused for a name the build writes or for the size of the code says which', async () => {
        let reason = 'reserved';
        serveCode((req) => (req.method === 'PUT' ? { status: 422, body: { error: 'words', code: 'code_file_invalid', details: { reason } } } : { body: {} }));
        render(inCodeEditor(<CodeFilesView appId="app_code1" />));
        const input = await screen.findByLabelText('Path of the new file');
        await userEvent.type(input, '__check.ts');
        await userEvent.click(screen.getByRole('button', { name: 'New file' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('The build writes a file of this name itself');
        reason = 'budget';
        await userEvent.type(input, 'x');
        await userEvent.click(screen.getByRole('button', { name: 'New file' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('would grow past what one app may hold');
    });

    it('an entry file that exports nothing is said in a sentence of the panel, not in the compiler\'s words', async () => {
        const red = overviewOf({ status: 'failed', diagnostics: [{ file: ENTRY, line: 1, col: 1, code: 'BF1101', message: 'compiler words' }] });
        await openEntry(() => ({ body: {} }), {}, () => red);
        expect(await screen.findByRole('button', { name: `${ENTRY}, line 1: ${ENTRY} exports nothing: the file of a component must export the component as its default export.` })).toBeInTheDocument();
        expect(screen.queryByText(/compiler words/)).toBeNull();
    });

    it('a missing entry file and an entry that does not fit its component are said in sentences of the panel', async () => {
        const red = overviewOf({ status: 'failed', diagnostics: [
            { file: 'components/Gone/index.tsx', line: 1, col: 1, code: 'BF1102', message: 'compiler words' },
            { file: ENTRY, line: 1, col: 1, code: 'BF1103', message: `The default export of ${ENTRY} does not fit the component OrderTable: Type 'x' is not assignable.` },
        ] });
        await openEntry(() => ({ body: {} }), {}, () => red);
        expect(await screen.findByText(/components\/Gone\/index.tsx does not exist: its component names it as its file/)).toBeInTheDocument();
        expect(screen.getAllByText(new RegExp(`The default export of ${ENTRY} does not take what its component declares: Type 'x' is not assignable\\.`)).length).toBeGreaterThan(0);
    });

    it('after a save the old problems say they are from before it, and a build ends the "saved" line', async () => {
        const red = { file: ENTRY, line: 1, col: 1, code: 'TS2322', message: 'Bad.' };
        const stored: Record<string, ReturnType<typeof overviewOf>> = {};
        const { box } = await openEntry((req) => {
            if (!req.url.includes('/code/build')) return { body: { path: ENTRY, version: 3, sha256: 'x', changed: true } };
            stored[PIN.build] = overviewOf({ buildId: PIN.build, status: 'ok' });
            return { body: { status: 'ok', buildId: PIN.build, cached: false, diagnostics: [], pin: PIN } };
        }, {}, (build) => (build && stored[build]) || overviewOf({ status: 'failed', diagnostics: [red] }));
        expect(await screen.findByText('The build has errors.')).toBeInTheDocument();
        await userEvent.type(box, ' // fixed');
        await userEvent.click(screen.getByRole('button', { name: 'Save file' }));
        expect(await screen.findByText('The last build had errors. You saved changes since: build again to check them.')).toBeInTheDocument();
        expect(screen.getByText('Saved. Build to check and use it.')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Build' }));
        expect(await screen.findByText('The build is green.')).toBeInTheDocument();
        expect(screen.queryByText('Saved. Build to check and use it.')).toBeNull();
    });

    it('a green build whose component throws while it draws says so in the panel, and stops saying it once it draws', async () => {
        await openEntry(() => ({ body: {} }), {}, () => overviewOf({ status: 'ok' }));
        act(() => { reportDrawError('app_code1', 'OrderTable', 'broken while drawing'); });
        expect(await screen.findByText('The build is green, but OrderTable could not be drawn: broken while drawing')).toBeInTheDocument();
        act(() => { reportDrawError('app_code1', 'OrderTable', null); });
        expect(screen.queryByText(/could not be drawn/)).toBeNull();
    });

    it('in the panel on the right the code fills the panel\'s height, not only a minimum of it', async () => {
        serveCode(() => ({ body: {} }));
        render(inCodeEditor(<CodeDrawer appId="app_code1" focus="OrderTable" open onClose={() => {}} />));
        await waitFor(() => expect(screen.getAllByRole('textbox').some((el) => el.tagName === 'TEXTAREA')).toBe(true));
        // A definite height at the top of the panel's content: the editor's 100% resolves to the room left.
        expect(screen.getByTestId('code-drawer')).toHaveClass('h-full');
        expect(screen.getByTestId('code-drawer').querySelector('[data-code-files-view]')).toHaveClass('flex-1');
    });

    it('Build puts the pin it answers in the draft', async () => {
        const { seen } = await openEntry((req) => ({ body: req.url.includes('/code/build') ? { status: 'ok', buildId: PIN.build, cached: false, diagnostics: [], pin: PIN } : {} }));
        await userEvent.click(screen.getByRole('button', { name: 'Build' }));
        await waitFor(() => expect(JSON.parse(screen.getByTestId('draft-pin').textContent || 'null')).toEqual(PIN));
        expect(seen.some((r) => r.method === 'POST' && r.url.includes('/code/build'))).toBe(true);
    });

    it('Build keeps an edit made to the draft while it ran', async () => {
        let release = () => {};
        const gate = new Promise<void>((resolve) => { release = resolve; });
        const seen = serveCode(async (req) => {
            if (!req.url.includes('/code/build')) return { body: {} };
            await gate;
            return { body: { status: 'ok', buildId: PIN.build, cached: false, diagnostics: [], pin: PIN } };
        });
        render(inCodeEditor(<><CodeFilesView appId="app_code1" /><DraftPin /><Renamer /></>));
        await userEvent.click(screen.getByRole('button', { name: 'Build' }));
        await waitFor(() => expect(seen.some((r) => r.url.includes('/code/build'))).toBe(true));
        await userEvent.click(screen.getByRole('button', { name: 'rename' }));
        release();
        await waitFor(() => expect(JSON.parse(screen.getByTestId('draft-pin').textContent || 'null')).toEqual(PIN));
        expect(screen.getByTestId('draft-name')).toHaveTextContent('Renamed');
    });

    it('a new file is created only when nothing is there; a file is deleted on the version it was opened at', async () => {
        let created = false;
        const { seen } = await openEntry((req) => {
            if (req.method === 'PUT' && !created) { created = true; return { body: { path: 'lib/new.ts', version: 1, sha256: 'z', changed: true } }; }
            if (req.method === 'PUT') return { status: 409, body: { error: 'The file changed since you opened it.', code: 'code_file_conflict', current: 1 } };
            return { body: { path: ENTRY, deleted: true } };
        });
        const pathBox = screen.getByRole('textbox', { name: 'Path of the new file' });
        await userEvent.type(pathBox, 'lib/new.ts');
        await userEvent.click(screen.getByRole('button', { name: 'New file' }));
        await waitFor(() => expect(writesOf(seen)).toHaveLength(1));
        expect(writesOf(seen)[0].body).toEqual({ text: '', expectedVersion: 0 });
        await userEvent.type(pathBox, 'lib/new.ts');
        await userEvent.click(screen.getByRole('button', { name: 'New file' }));
        await screen.findByText('A file with this path is already there.');

        await userEvent.click(await screen.findByRole('button', { name: 'Delete file' }));
        await userEvent.click(screen.getByRole('button', { name: 'Delete lib/new.ts' }));
        await waitFor(() => expect(seen.some((r) => r.method === 'DELETE')).toBe(true));
        const gone = seen.find((r) => r.method === 'DELETE')!;
        expect(gone.url).toContain(`path=${encodeURIComponent('lib/new.ts')}`);
        expect(gone.body).toEqual({ expectedVersion: 1 });
    });

    it('a pin keeps the organisation\'s off switch the server set', () => {
        expect(withBuildPin(codeApp({ code: { off: 'Off here.' } }), PIN).code).toEqual({ off: 'Off here.', ...PIN });
    });

    it('shows the outcome of the build it just ran, red or green, and a sign while it runs', async () => {
        const red = { file: 'lib/sum.ts', line: 1, col: 5, code: 'TS2322', message: 'Type "string" is not assignable to type "number".' };
        const runs = [
            { status: 'failed' as const, diagnostics: [red], pin: { tree: PIN.tree, build: `sha256:${'2'.repeat(64)}`, schema: PIN.schema } },
            { status: 'ok' as const, diagnostics: [], pin: PIN },
        ];
        let release = () => {};
        let run = 0;
        const stored: Record<string, ReturnType<typeof overviewOf>> = {};
        await openEntry(async (req) => {
            if (!req.url.includes('/code/build')) return { body: {} };
            await new Promise<void>((resolve) => { release = resolve; });
            const out = runs[run++];
            stored[out.pin.build] = overviewOf({ buildId: out.pin.build, status: out.status, diagnostics: out.diagnostics });
            return { body: { status: out.status, buildId: out.pin.build, cached: false, diagnostics: out.diagnostics, pin: out.pin } };
        }, {}, (build) => (build && stored[build]) || overviewOf({ status: 'ok' }));
        await userEvent.click(screen.getByRole('button', { name: 'Build' }));
        expect(await screen.findByText('The code is being built…')).toBeInTheDocument();
        release();
        expect(await screen.findByText('The build has errors.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'lib/sum.ts, line 1: Type "string" is not assignable to type "number".' })).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Build' }));
        await waitFor(() => expect(run).toBe(1));
        release();
        expect(await screen.findByText('The build is green.')).toBeInTheDocument();
        expect(screen.queryByText('Problems')).toBeNull();
    });

    it('Build saves the open file first, and builds nothing when that save is refused', async () => {
        let refuse = false;
        const { seen, box } = await openEntry((req) => {
            if (req.method === 'PUT') return refuse ? { status: 409, body: { error: 'The file changed since you opened it.', code: 'code_file_conflict', current: 7 } } : { body: { path: ENTRY, version: 3, sha256: 'x', changed: true } };
            return { body: { status: 'ok', buildId: PIN.build, cached: false, diagnostics: [], pin: PIN } };
        });
        await userEvent.type(box, ' // edited');
        await userEvent.click(screen.getByRole('button', { name: 'Build' }));
        await waitFor(() => expect(seen.some((r) => r.url.includes('/code/build'))).toBe(true));
        expect(seen.filter((r) => r.method !== 'GET').map((r) => r.method)).toEqual(['PUT', 'POST']);
        expect((writesOf(seen)[0].body as { text: string }).text).toContain('// edited');

        refuse = true;
        await userEvent.type(box, ' again');
        await userEvent.click(screen.getByRole('button', { name: 'Build' }));
        await screen.findByText('The open file could not be saved, so nothing was built. See the note under the file.');
        expect(seen.filter((r) => r.url.includes('/code/build'))).toHaveLength(1);
    });

    it('Build while "Save file" is still under way waits for that save instead of writing the file a second time', async () => {
        let release = () => {};
        const { seen, box } = await openEntry(async (req) => {
            if (req.method === 'PUT') {
                await new Promise<void>((resolve) => { release = resolve; });
                return { body: { path: ENTRY, version: 3, sha256: 'x', changed: true } };
            }
            return { body: { status: 'ok', buildId: PIN.build, cached: false, diagnostics: [], pin: PIN } };
        });
        await userEvent.type(box, ' // edited');
        await userEvent.click(screen.getByRole('button', { name: 'Save file' }));
        await waitFor(() => expect(writesOf(seen)).toHaveLength(1));
        await userEvent.click(screen.getByRole('button', { name: 'Build' }));
        release();
        await waitFor(() => expect(seen.some((r) => r.url.includes('/code/build'))).toBe(true));
        expect(writesOf(seen)).toHaveLength(1);
        expect(screen.queryByText('This file changed since you opened it. Nothing was saved.')).toBeNull();
        expect(screen.queryByText('The open file could not be saved, so nothing was built. See the note under the file.')).toBeNull();
    });

    it('a draft whose build is gone takes over the saved build instead of saying it was never built', async () => {
        const gone = overviewOf(null, { stale: true, current: { ...overviewOf({ buildId: PIN.build, status: 'ok' }).build!, pin: PIN } });
        serveCode(() => ({ body: {} }), (build) => (build === PIN.build ? overviewOf({ buildId: PIN.build, status: 'ok' }) : gone));
        render(inCodeEditor(<><CodeFilesView appId="app_code1" /><DraftPin /></>));
        await waitFor(() => expect(JSON.parse(screen.getByTestId('draft-pin').textContent || 'null')).toEqual(PIN));
        expect(await screen.findByText('The build is green.')).toBeInTheDocument();
        expect(screen.queryByText('Not built yet.')).toBeNull();
    });

    it('a problem in the list opens its file on its line; the editor fills the panel', async () => {
        serveCode(() => ({ body: {} }));
        render(inCodeEditor(<CodeFilesView appId="app_code1" />));
        await userEvent.click(await screen.findByRole('button', { name: `${ENTRY}, line 3: Property "totl" does not exist.` }));
        const editor = await screen.findByRole('textbox', { name: 'TypeScript code' });
        expect(editor.className).toContain('flex-1');
        await waitFor(() => expect(editor).toHaveFocus());
    });

    it('a build made for another data model is never called green: it says to build again, or takes the build the product made', async () => {
        const stale = overviewOf({ status: 'ok' }, { stale: true, current: null });
        serveCode(() => ({ body: {} }), () => stale);
        const { unmount } = render(inCodeEditor(<CodeFilesView appId="app_code1" />));
        expect(await screen.findByText('The data model or the components changed since this build. Build the code again so the app uses them.')).toBeInTheDocument();
        expect(screen.queryByText('The build is green.')).toBeNull();
        unmount();
        const current = { ...stale.build!, buildId: PIN.build, pin: PIN };
        serveCode(() => ({ body: {} }), (build) => (build === PIN.build ? overviewOf({ buildId: PIN.build, status: 'ok' }) : { ...stale, current }));
        render(inCodeEditor(<><CodeFilesView appId="app_code1" /><DraftPin /></>));
        await waitFor(() => expect(JSON.parse(screen.getByTestId('draft-pin').textContent || 'null')).toEqual(PIN));
        expect(await screen.findByText('The build is green.')).toBeInTheDocument();
    });
});
