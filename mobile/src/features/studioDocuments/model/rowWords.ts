/**
 * How the library names a row, in the web overview's words
 * (pages/documents/overview/overviewWords.ts): what it is, where it lives,
 * and where it came from when that says something (a chat). The phone keeps
 * them on one line under the name.
 */

import type { TranslateFn } from '@/core/i18n';

import type { Family } from './families';
import { familyOfRow } from './families';
import { docTypeLabel } from './format';
import type { Place, StudioDocumentRow } from './types';

export function familyLabel(t: TranslateFn, family: Family | null): string {
    switch (family) {
        case 'word':
            return t('documents_overview.family.word', 'Word');
        case 'excel':
            return t('documents_overview.family.excel', 'Excel');
        case 'powerpoint':
            return t('documents_overview.family.powerpoint', 'PowerPoint');
        case 'pdf':
            return t('documents_overview.family.pdf', 'PDF');
        case 'image':
            return t('documents_overview.family.image', 'Pictures');
        case 'notebook':
            return t('documents_overview.family.notebook', 'Notebooks');
        default:
            return t('documents_overview.family.all', 'All');
    }
}

export function placeLabel(t: TranslateFn, place: Place): string {
    if (place === 'mine') return t('documents_overview.place.mine', 'Mine');
    if (place === 'shared') return t('documents_overview.place.shared', 'Shared with me');
    if (place === 'projects') return t('documents_overview.place.projects', 'In projects');
    return t('documents_overview.place.all', 'All');
}

type Row = Pick<StudioDocumentRow, 'docType' | 'kind' | 'file' | 'userId' | 'projectId' | 'visibility'>;

/** What a row is: a file by its family, a Bee Flow kind by its plain name. */
export function kindWord(t: TranslateFn, row: Row): string {
    if (row.kind === 'template') return t('doc_library.kind_template', 'Template');
    if (row.kind === 'section') return t('doc_redesign.text_block', 'Text block');
    switch (row.docType) {
        case 'file': {
            const family = familyOfRow(row);
            return family === 'image' ? t('documents_overview.kind.picture', 'Picture') : familyLabel(t, family);
        }
        case 'page':
            return t('documents_overview.kind.text', 'Bee Flow text');
        case 'spreadsheet':
            return t('documents_overview.kind.sheet', 'Bee Flow sheet');
        case 'presentation':
            return t('documents_overview.kind.presentation', 'Bee Flow presentation');
        case 'notebook':
            return t('documents.type.notebook', 'Notebook');
        default:
            return row.docType === 'document' ? t('documents_overview.kind.designed', 'Designed document') : docTypeLabel(t, row.docType);
    }
}

/** Where a row lives: a project, shared with the reader, shared by them, or private. */
export function whereWord(t: TranslateFn, row: Row, me: string | null): string {
    if (row.projectId) return t('documents_overview.where.project', 'In a project');
    if (me && row.userId && row.userId !== me) return t('documents_overview.where.shared_with_me', 'Shared with me');
    if (row.visibility === 'team') return t('documents_overview.where.colleagues', 'Shared with colleagues');
    return t('documents_overview.where.private', 'Private');
}

/** "Word · Private · From chat ‘Q3 plan’": the one line under a row's name. */
export function rowLine(t: TranslateFn, row: Row, me: string | null): string {
    const parts = [kindWord(t, row), whereWord(t, row, me)];
    const origin = row.file?.origin;
    if (origin?.kind === 'conversation') {
        const title = origin.conversationTitle || t('documents_overview.origin.untitled_chat', 'Untitled chat');
        parts.push(t('documents_overview.origin.from_chat', 'From chat ‘{title}’', { title }));
    }
    return parts.join(' · ');
}
