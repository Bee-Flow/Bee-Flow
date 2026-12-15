import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { RuntimeProvider, DEFAULT_RUNTIME } from '../RuntimeContext';
import { UiStore, UiStoreContext } from '../uiState';
import FileDropzone from './FileDropzone';
import FileBatchQueue from './FileBatchQueue';
import PdfRedactionEditor from './PdfRedactionEditor';
import { workspace } from './workspace';

const picker = { id: 'pick', type: 'file_dropzone', props: { accept: '.txt', process: 'collect', maxFiles: 2 }, onChange: 'changed' };
const list = { id: 'list', type: 'file_batch_queue', props: { downloadMode: 'originals' }, onRowClick: 'select' };
const file = (name: string) => new File(['private content'], name, { type: 'text/plain', lastModified: 1 });

function setup(mode: 'run' | 'edit' = 'run') {
    const runAction = vi.fn();
    const ui = new UiStore();
    const user = userEvent.setup({ applyAccept: false });
    const { container } = render(<UiStoreContext.Provider value={ui}>
        <RuntimeProvider value={{ ...DEFAULT_RUNTIME, mode, runAction }}>
            <FileDropzone node={picker} />
            <FileBatchQueue node={list} />
            <PdfRedactionEditor node={{ id: 'editor', type: 'pdf_redaction_editor' }} />
        </RuntimeProvider>
    </UiStoreContext.Provider>);
    const input = container.querySelector<HTMLInputElement>('[data-local-files="picker"]')!;
    return { queue: workspace(ui, undefined), runAction, user, input };
}

describe('files in a Studio surface', () => {
    it('supports appending, skipping, selecting and filtering without publishing names or contents', async () => {
        const { queue, runAction, user, input } = setup();
        await user.upload(input, [file('alpha.txt'), file('skip.xml')]);
        expect(input.value).toBe('');
        expect(screen.getByRole('alert').textContent).toMatch(/Wrong type/i);
        await user.upload(input, [file('alpha.txt'), file('beta.txt'), file('excess.txt')]);
        expect(queue.snapshot().summary.count).toBe(2);
        expect(screen.getByRole('alert').textContent).toMatch(/Duplicate.*Queue full/);
        const search = screen.getByRole('searchbox');
        await user.type(search, 'BEta');
        expect(screen.getAllByRole('listitem')).toHaveLength(1);
        await user.click(screen.getByRole('button', { name: /beta\.txt/ }));
        expect(queue.snapshot().summary.selected?.index).toBe(1);
        expect(runAction).toHaveBeenLastCalledWith('select', expect.objectContaining({ item: expect.objectContaining({ index: 1 }) }));
        expect(JSON.stringify(runAction.mock.calls)).not.toMatch(/\.txt|private content/);
        await user.type(search, 'x');
        await user.click(screen.getByRole('button', { name: 'Clear filters' }));
        expect(screen.getAllByRole('listitem')).toHaveLength(2);
    });

    it('keeps originals behind a confirmation and clears the whole queue only on consent', async () => {
        const { queue, user, input } = setup();
        await user.upload(input, file('a.txt'));
        await user.click(screen.getByRole('button', { name: /ZIP originals/ }));
        expect(screen.getByRole('dialog').textContent).toMatch(/private data/);
        await user.click(screen.getByTestId('confirm-dialog-cancel'));
        expect(queue.snapshot().summary.count).toBe(1);
        await user.click(screen.getByRole('button', { name: 'Clear queue' }));
        await user.click(within(screen.getByRole('dialog')).getByTestId('confirm-dialog-confirm'));
        expect(queue.snapshot().summary.count).toBe(0);
    });

    it('does not open a file picker or start an action on the editing canvas', async () => {
        const { queue, user, runAction, input } = setup('edit');
        await user.upload(input, file('example.txt'));
        expect(queue.snapshot().summary.count).toBe(0);
        expect(runAction).not.toHaveBeenCalled();
    });
});
