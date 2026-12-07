/**
 * A library row's menu (./OverviewRow.tsx menuItemsOf): its Open does what a click on the row does, so a file opens
 * on the right in the file viewer, never in the designed-document editor.
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MenuItem } from '@/ui/Menu';
import type { LibraryRow } from '../documentQueries';
import { libraryItem, type LibraryItem } from './overviewItems';
import { menuItemsOf, type RowContext } from './OverviewRow';
import { useFileMenu, useRowMenu, withFileItems } from './rowMenu';

const FILE: LibraryRow = { id: 'f1', userId: 'me', name: 'Brief.docx', docType: 'file', file: { format: 'docx', family: 'word', version: 2, size: 10 } };
const DOC: LibraryRow = { id: 'd1', userId: 'me', name: 'Quote', docType: 'document' };

function setUp(ctxExtra: Partial<RowContext> = {}) {
    const menus = renderHook(() => ({ menu: useRowMenu(), fileMenu: useFileMenu() })).result.current;
    const files = { open: vi.fn(), askBee: vi.fn(), download: vi.fn(), convert: vi.fn() };
    const onOpen = vi.fn();
    const ctx: RowContext = { me: 'me', people: {}, query: '', acts: {}, rights: { me: 'me' }, onOpen, files, ...ctxExtra };
    const itemsOf = (item: LibraryItem): MenuItem[] => menuItemsOf(item, ctx, { ...menus, open: () => ctx.onOpen(item), edit: 'Open in editor', editInChat: 'Edit' });
    return { files, onOpen, itemsOf, ctx };
}

const pick = (items: MenuItem[], id: string) => {
    const item = items.find((i) => i.id === id);
    if (!item) throw new Error(`no ${id} item`);
    item.onSelect();
};

describe('a library row\'s Open', () => {
    it('opens a file in the file viewer, as a click on its row does', () => {
        const { files, onOpen, itemsOf } = setUp();
        const item = libraryItem(FILE);
        pick(itemsOf(item), 'open');
        expect(files.open).toHaveBeenCalledWith(item, null);
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('opens a file of a project\'s Library in the file viewer too, through the project\'s own menu', () => {
        const projectOpen = vi.fn();
        const s = setUp();
        s.ctx.menuOf = (item) => withFileItems([{ id: 'open', label: 'Open', onSelect: () => projectOpen(item.id) }, { id: 'pin', label: 'Pin', onSelect: () => undefined }], item.row, s.files, (_k, f) => (typeof f === 'string' ? f : ''));
        const item = libraryItem(FILE);
        pick(s.itemsOf(item), 'open');
        expect(s.files.open).toHaveBeenCalledWith(item, null);
        expect(projectOpen).not.toHaveBeenCalled();
    });

    it('still opens a Bee Flow document in its editor', () => {
        const { files, onOpen, itemsOf } = setUp();
        const item = libraryItem(DOC);
        pick(itemsOf(item), 'open');
        expect(onOpen).toHaveBeenCalledWith(item);
        expect(files.open).not.toHaveBeenCalled();
    });
});
