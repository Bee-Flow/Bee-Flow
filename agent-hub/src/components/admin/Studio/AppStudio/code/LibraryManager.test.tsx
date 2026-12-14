import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { codeApp, inCodeEditor, serveCode, stopServing, type CodeRequest } from './codeEditor.testkit';
import CodeFilesView from './CodeFilesView';

const H1 = `sha256:${'1'.repeat(64)}`;
const FILES = [{ path: 'index.ts', text: 'export const a = 1;\n' }];
const SUMMARY = { id: 'lib_1', name: 'finance', title: '', fileCount: 1, latest: { version: 1, releaseHash: H1 }, updatedAt: null };

function serve(): CodeRequest[] {
    return serveCode(
        (req) => {
            if (req.method === 'POST' && req.url.endsWith('/libraries')) return { status: 201, body: { library: { id: 'lib_2', name: (req.body as { name: string }).name, title: '', files: [] } } };
            if (req.method === 'PUT' && req.url.endsWith('/libraries/lib_1')) return { body: { library: { id: 'lib_1', name: 'finance', title: '', files: (req.body as { files: unknown[] }).files } } };
            if (req.method === 'POST' && req.url.endsWith('/libraries/lib_1/releases')) return { status: 201, body: { release: { releaseHash: H1, version: 2, note: '', fileCount: 1, createdAt: null }, created: true } };
            if (req.method === 'DELETE') return { status: 409, body: { error: 'Apps use it.', code: 'library_in_use' } };
            return { body: {} };
        },
        undefined,
        (req) => {
            if (req.url.endsWith('/libraries')) return { body: { libraries: [SUMMARY] } };
            if (req.url.endsWith('/libraries/lib_1')) return { body: { library: { id: 'lib_1', name: 'finance', title: '', files: FILES } } };
            if (req.url.endsWith('/libraries/lib_1/releases')) return { body: { releases: [{ releaseHash: H1, version: 1, note: 'first', fileCount: 1, createdAt: null }] } };
            return null;
        },
    );
}

describe('managing the libraries of the organisation', () => {
    afterEach(stopServing);

    async function openManager() {
        const seen = serve();
        render(inCodeEditor(<CodeFilesView appId="app_code1" />, codeApp()));
        await userEvent.click(await screen.findByRole('button', { name: 'Manage libraries' }));
        return seen;
    }

    it('makes a library by name, edits its files as text, saves and releases them', async () => {
        const seen = await openManager();
        await userEvent.type(await screen.findByLabelText('Name of the new library'), 'legal');
        await userEvent.click(screen.getByRole('button', { name: 'New library' }));
        await waitFor(() => expect(seen.some((r) => r.method === 'POST' && r.url.endsWith('/libraries'))).toBe(true));
        expect(seen.find((r) => r.method === 'POST' && r.url.endsWith('/libraries'))?.body).toEqual({ name: 'legal', title: '' });

        await userEvent.click(await screen.findByRole('button', { name: /@org\/finance/ }));
        const box = await screen.findByLabelText('Text of index.ts');
        expect(box).toHaveValue('export const a = 1;\n');
        await userEvent.type(box, 'export const b = 2;');
        await userEvent.click(screen.getByRole('button', { name: 'Release' }));
        await screen.findByText('Release 2 is made.');
        const put = seen.find((r) => r.method === 'PUT' && r.url.endsWith('/libraries/lib_1'));
        expect((put?.body as { files: Array<{ path: string; text: string }> }).files[0].text).toBe('export const a = 1;\nexport const b = 2;');
        expect(seen.find((r) => r.method === 'POST' && r.url.endsWith('/releases'))?.body).toEqual({ note: '' });
    });

    it('asks before removing a library, and says in plain words why one that apps use stays', async () => {
        const seen = await openManager();
        await userEvent.click(await screen.findByRole('button', { name: /@org\/finance/ }));
        await userEvent.click(await screen.findByRole('button', { name: 'Remove library' }));
        expect(seen.some((r) => r.method === 'DELETE')).toBe(false);
        expect(screen.getByRole('alertdialog')).toHaveTextContent('Remove this library and all its releases?');
        await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
        await screen.findByText('Apps still use this library. Take it out of their code first.');
    });
});
