// What the overview lists, whatever it is: a library row, a document whose text matched the search, a file from one
// of the person's chats or a picture from one. Every item has a name, a family and when it last changed, so the
// list orders, groups and folds them the same way.
import type { SearchHit } from '@/api/queries/shellSearch';
import type { LibraryRow } from '../documentQueries';
import type { ChatItem, PictureItem } from './chatItems';
import { familyOfDocType, familyOfRow, type Family } from './families';

interface ItemBase { id: string; name: string; family: Family; updatedAt?: string | null }

export interface LibraryItem extends ItemBase { source: 'library'; row: LibraryRow }
export interface TextItem extends ItemBase { source: 'text'; hit: SearchHit }

export type OverviewItem = LibraryItem | TextItem | ChatItem | PictureItem;

export const libraryItem = (row: LibraryRow): LibraryItem => ({
    source: 'library', id: row.id, name: row.name, family: familyOfRow(row), updatedAt: row.updatedAt ?? null, row,
});

export const textItem = (hit: SearchHit): TextItem => ({
    source: 'text', id: `text:${hit.id}`, name: hit.name || '', family: familyOfDocType(hit.docType || ''), updatedAt: hit.updatedAt ?? null, hit,
});
