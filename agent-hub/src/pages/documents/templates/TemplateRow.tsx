// One template as a calm row: the glyph of what it makes, its name, one line of what it is for, who may use it and
// when it changed; "Use" and, where there is something to do with it, the menu. One wrapper per kind of template
// says what goes in the row (a library template, one of the person's Word templates, a built-in one).

import { Download, PencilLine, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import type { WordTemplate } from '@/api/queries/wordTemplates';
import { FileKindMark, NameMatch, type FileKind } from '@/components/files/fileParts';
import { rowTarget } from '@/components/files/rowKeys';
import useRelativeTime from '@/hooks/useRelativeTime';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Menu, type MenuItem } from '@/ui/Menu';
import type { Starter } from '../documentQueries';
import { useDocTypeLabel } from '../library/labels';
import { useRowActions, useRowMetaParts } from '../library/libraryRowParts';
import type { LibraryListProps } from '../library/LibraryList';
import { fieldCountOf, type TemplateItem, type TemplateOutput, type TemplateRow as LibraryTemplateRowData } from './templateOutputs';

const GLYPH: Record<TemplateOutput, FileKind> = { pdf: 'pdf', word: 'word', pptx: 'presentation' };

interface RowProps {
    item: TemplateItem;
    purpose: string;
    /** Who may use it and when it changed, already joined. */
    meta: string;
    query: string;
    busy?: boolean;
    onUse: () => void;
    menu: MenuItem[];
    /** A box to file it together with others (the page's filing bar), on the templates the person owns. */
    select?: { checked: boolean; any: boolean; onChange: (checked: boolean) => void; label: string };
}

function TemplateRow({ item, purpose, meta, query, busy = false, onUse, menu, select }: RowProps) {
    const { t } = useTranslation();
    return (
        <li data-testid={`template-row-${item.id}`} data-output={item.output}
            className="group/row relative flex min-h-[60px] items-center gap-3 rounded-[var(--ui-radius-md)] px-2 py-2 hover:bg-[var(--ui-bg-subtle)] pointer-coarse:min-h-16">
            {select && (
                // Beside the row on a wide screen, so the rows stay in line; the box shows on hover and on focus, and
                // stays while anything is selected.
                <span className={cx('absolute left-0 top-1/2 -translate-x-[calc(100%+4px)] -translate-y-1/2 max-sm:static max-sm:translate-x-0 max-sm:translate-y-0',
                    !select.any && 'opacity-0 focus-within:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100 max-sm:hidden')}>
                    <Checkbox checked={select.checked} aria-label={select.label} onChange={(e) => select.onChange(e.target.checked)} />
                </span>
            )}
            <FileKindMark kind={GLYPH[item.output]} />
            <div className="min-w-0 flex-1">
                <p className={cx('m-0 truncate font-medium text-[var(--ui-text)] max-sm:line-clamp-2 max-sm:whitespace-normal', TEXT_MD)} title={item.name}>
                    <NameMatch name={item.name} query={query} />
                </p>
                {purpose && <p className={cx('m-0 truncate text-[var(--ui-text-muted)] max-sm:whitespace-normal', TEXT_SM)} title={purpose}>{purpose}</p>}
                {meta && <p className={cx('m-0 truncate text-[var(--ui-text-muted)] max-sm:whitespace-normal', TEXT_XS)}>{meta}</p>}
            </div>
            <Button size="sm" onClick={onUse} disabled={busy} aria-label={t('documents_templates.use_label', 'Use {name}', { name: item.name })} data-testid={`template-use-${item.id}`} {...rowTarget}>
                {t('documents_templates.use', 'Use')}
            </Button>
            {menu.length > 0
                ? <Menu items={menu} label={t('documents_templates.actions', 'More actions for {name}', { name: item.name })} />
                : <span aria-hidden="true" className="size-[var(--ui-height-control)] shrink-0 pointer-coarse:size-[var(--ui-height-control-touch)]" />}
        </li>
    );
}

const join = (...parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(' · ');

function useFieldsText() {
    const { t } = useTranslation();
    return (count: number | null) => (count == null ? null : count === 1 ? t('documents_templates.fields_one', '1 field') : t('documents_templates.fields', '{count} fields', { count }));
}

/** A template of the library (the person's own, or shared with them): its menu is the library's, with Edit first. */
export function LibraryTemplateRow({ item, row, list, query, busy, onUse }: {
    item: TemplateItem; row: LibraryTemplateRowData; list: LibraryListProps; query: string; busy?: boolean; onUse: () => void;
}) {
    const { t } = useTranslation();
    const typeLabel = useDocTypeLabel();
    const parts = useRowMetaParts(row, list);
    const actions = useRowActions(row, list);
    const mayEdit = !row.managed && (row.userId === list.currentUserId || list.orgAdmin === true);
    const selectable = !list.archivedView && !row.managed && row.userId === list.currentUserId;
    const checked = list.selection.includes(row.id);
    const select = selectable ? {
        checked, any: list.selection.length > 0, label: t('documents.library.select', 'Select {name}', { name: row.name }),
        onChange: (on: boolean) => list.onSelect(on ? [...list.selection, row.id] : list.selection.filter((x) => x !== row.id)),
    } : undefined;
    const edit: MenuItem = mayEdit
        ? { id: 'edit', label: t('documents_templates.edit', 'Edit'), icon: PencilLine, onSelect: () => list.onOpen(row) }
        : { id: 'view', label: t('documents_templates.view', 'View'), icon: SquareArrowOutUpRight, onSelect: () => list.onOpen(row) };
    return (
        <TemplateRow item={item} query={query} busy={busy} onUse={onUse} menu={[edit, ...actions]} select={select}
            purpose={typeLabel(row.docType)}
            meta={join(parts.home, parts.owner, parts.when && t('documents_templates.changed', 'changed {when}', { when: parts.when }))} />
    );
}

/** One of the person's own Word templates: Edit (name, instructions, knowledge), the Word file itself, Delete. */
export function WordTemplateRow({ item, template, query, onUse, onEdit, onDownload, onDelete }: {
    item: TemplateItem; template: WordTemplate; query: string; onUse: () => void; onEdit: () => void; onDownload: () => void; onDelete: () => void;
}) {
    const { t } = useTranslation();
    const rel = useRelativeTime();
    const fields = useFieldsText();
    const when = rel(template.updatedAt || template.createdAt);
    const menu: MenuItem[] = [
        { id: 'edit', label: t('documents_templates.edit', 'Edit'), icon: PencilLine, onSelect: onEdit },
        { id: 'download', label: t('documents_templates.download_original', 'Download the Word file'), icon: Download, onSelect: onDownload },
        { id: 'delete', label: t('documents_templates.delete', 'Delete'), icon: Trash2, danger: true, onSelect: onDelete },
    ];
    return (
        <TemplateRow item={item} query={query} onUse={onUse} menu={menu}
            purpose={template.description?.trim() || join(t('documents_templates.purpose.word', 'Word file'), fields(fieldCountOf(item)))}
            meta={join(t('documents_templates.who.only_you', 'Only you'), when && t('documents_templates.changed', 'changed {when}', { when }))} />
    );
}

/** A built-in template: the same for everyone; "Use" makes the person's own document from it. */
export function BuiltinTemplateRow({ item, starter, query, busy, onUse }: { item: TemplateItem; starter: Starter; query: string; busy?: boolean; onUse: () => void }) {
    const { t } = useTranslation();
    const fields = useFieldsText();
    const typeLabel = useDocTypeLabel();
    return (
        <TemplateRow item={item} query={query} busy={busy} onUse={onUse} menu={[]}
            purpose={typeLabel(starter.docType) === item.name ? '' : typeLabel(starter.docType)}
            meta={join(t('documents_templates.who.standard', 'Standard in Bee Flow'), fields(fieldCountOf(item)))} />
    );
}
