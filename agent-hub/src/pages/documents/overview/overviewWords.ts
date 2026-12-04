// The overview's words in one place: the type chips, a row's type ("Word", "Bee Flow text"), where a row lives,
// where it came from, the period and sort choices and the time groups.
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { useProjectsQuery } from '@/api/queries/projects';
import type { LibraryRow, People } from '../documentQueries';
import { useDocTypeLabel } from '../library/labels';
import type { Family } from './families';
import type { Period, TimeGroup } from './rowGroups';
import type { OverviewSort, Place } from './useOverviewFilters';

export function familyLabel(family: Family | 'all', t: TranslateFn): string {
    switch (family) {
        case 'word': return t('documents_overview.family.word', 'Word');
        case 'excel': return t('documents_overview.family.excel', 'Excel');
        case 'powerpoint': return t('documents_overview.family.powerpoint', 'PowerPoint');
        case 'pdf': return t('documents_overview.family.pdf', 'PDF');
        case 'image': return t('documents_overview.family.image', 'Pictures');
        case 'notebook': return t('documents_overview.family.notebook', 'Notebooks');
        default: return t('documents_overview.family.all', 'All');
    }
}

/** The type of one file in a row: its family, a picture in the singular ("Picture", not the chip's "Pictures"). */
export function fileKindLabel(family: Family, t: TranslateFn): string {
    return family === 'image' ? t('documents_overview.kind.picture', 'Picture') : familyLabel(family, t);
}

export function placeLabel(place: Place, t: TranslateFn): string {
    switch (place) {
        case 'mine': return t('documents_overview.place.mine', 'Mine');
        case 'shared': return t('documents_overview.place.shared', 'Shared with me');
        case 'projects': return t('documents_overview.place.projects', 'In projects');
        default: return t('documents_overview.place.all', 'All');
    }
}

export function periodLabel(period: Period, t: TranslateFn): string {
    switch (period) {
        case 'today': return t('documents_overview.period.today', 'Today');
        case 'week': return t('documents_overview.period.week', 'This week');
        case 'month': return t('documents_overview.period.month', 'This month');
        case 'year': return t('documents_overview.period.year', 'This year');
        default: return t('documents_overview.period.any', 'Any time');
    }
}

export function sortLabel(sort: OverviewSort, t: TranslateFn): string {
    if (sort === 'name') return t('documents_overview.sort.name', 'Name');
    if (sort === 'created') return t('documents_overview.sort.created', 'Created');
    if (sort === 'oldest') return t('documents_overview.sort.oldest', 'Oldest change first');
    return t('documents_overview.sort.updated', 'Last changed');
}

export function groupLabel(group: TimeGroup, t: TranslateFn): string {
    if (group === 'today') return t('documents_overview.group.today', 'Today');
    if (group === 'week') return t('documents_overview.group.week', 'This week');
    return t('documents_overview.group.earlier', 'Earlier');
}

/** A Bee Flow kind under its plain name: what it is, not what it downloads as. */
export function useKindLabel() {
    const { t } = useTranslation();
    const typeLabel = useDocTypeLabel();
    return (row: Pick<LibraryRow, 'docType' | 'kind' | 'sourceCount'>): { kind: string; detail: string | null } => {
        if (row.kind === 'template') return { kind: t('doc_library.kind_template', 'Template'), detail: null };
        if (row.kind === 'section') return { kind: t('doc_redesign.text_block', 'Text block'), detail: null };
        switch (row.docType) {
            case 'page': return { kind: t('documents_overview.kind.text', 'Bee Flow text'), detail: null };
            case 'spreadsheet': return { kind: t('documents_overview.kind.sheet', 'Bee Flow sheet'), detail: null };
            case 'presentation': return { kind: t('documents_overview.kind.presentation', 'Bee Flow presentation'), detail: null };
            case 'notebook': return { kind: t('documents.type.notebook', 'Notebook'), detail: row.sourceCount === 1 ? t('documents.notebook.source_one', '1 source') : t('documents.notebook.sources', '{count} sources', { count: row.sourceCount || 0 }) };
            // A laid-out document keeps its own type ("Quote") beside the plain name.
            default: return { kind: t('documents_overview.kind.designed', 'Designed document'), detail: row.docType === 'document' ? null : typeLabel(row.docType) };
        }
    };
}

/** "In {project}" by the project's name when the reader's projects list it, else "In a project". */
export function useProjectWhere() {
    const { t } = useTranslation();
    const projects = useProjectsQuery('workspace').data;
    return (projectId: string): string => {
        const name = projects?.find((p) => p.id === projectId)?.name;
        return name ? t('documents_overview.where.in_project', 'In {name}', { name }) : t('documents_overview.where.project', 'In a project');
    };
}

/** Where a library row lives, in a person's words: a project by its name. */
export function useWhereLabel(me: string | null) {
    const { t } = useTranslation();
    const inProject = useProjectWhere();
    return (row: Pick<LibraryRow, 'userId' | 'projectId' | 'audience' | 'visibility'>): string => {
        if (row.projectId) return inProject(row.projectId);
        if (me && row.userId !== me) return t('documents_overview.where.shared_with_me', 'Shared with me');
        if (row.audience === 'organisation') return t('documents_overview.where.office', 'Shared with the office');
        if (row.audience === 'restricted' || row.visibility === 'team') return t('documents_overview.where.colleagues', 'Shared with colleagues');
        return t('documents_overview.where.private', 'Private');
    };
}

/** Where a library row came from: made by the reader, or shared by somebody (by name when known). */
export function useOriginLabel(me: string | null, people: People) {
    const { t } = useTranslation();
    return (row: Pick<LibraryRow, 'userId' | 'docType' | 'file'>): string => {
        // A file was added, kept from a chat or started empty; a Bee Flow kind was made.
        if (!me || row.userId === me) {
            const origin = row.file?.origin;
            if (origin?.kind === 'conversation') return t('documents_overview.origin.from_chat', 'From chat ‘{title}’', { title: origin.conversationTitle || t('documents_overview.origin.untitled_chat', 'Untitled chat') });
            // A new file nobody has changed yet says so; once changed it is the person's own.
            if (origin?.kind === 'blank') return (row.file?.version ?? 1) <= 1 ? t('documents_overview.version.blank', 'Started empty') : t('documents_overview.origin.made_by_you', 'Made by you');
            return row.docType === 'file' ? t('chat_sources.added_by_you', 'Added by you') : t('documents_overview.origin.made_by_you', 'Made by you');
        }
        const name = people[row.userId]?.name;
        return name ? t('documents_overview.origin.shared_by', 'Shared by {name}', { name }) : t('documents_overview.origin.shared_colleague', 'Shared by a colleague');
    };
}

/**
 * Where a row came from, only when that says something: from a chat, or shared by somebody. "Added by you" and "Made
 * by you" would stand on nearly every row, so the quiet line leaves them out (null).
 */
export function useNotedOrigin(me: string | null, people: People) {
    const origin = useOriginLabel(me, people);
    return (row: Pick<LibraryRow, 'userId' | 'docType' | 'file'>): string | null => {
        const mine = !me || row.userId === me;
        const said = row.file?.origin?.kind === 'conversation' || (row.file?.origin?.kind === 'blank' && (row.file?.version ?? 1) <= 1);
        return mine && !said ? null : origin(row);
    };
}

/** The Bee Flow copy inside a file's row, by its kind: "Also as a Bee Flow text", "… sheet", "… presentation". */
export function alsoAsLabel(docType: string, t: TranslateFn): string {
    if (docType === 'spreadsheet') return t('documents_overview.row.also_sheet', 'Also as a Bee Flow sheet');
    if (docType === 'presentation') return t('documents_overview.row.also_presentation', 'Also as a Bee Flow presentation');
    return t('documents_overview.row.also_text', 'Also as a Bee Flow text');
}
