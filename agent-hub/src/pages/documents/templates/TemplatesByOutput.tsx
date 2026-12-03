// The Templates tab of Documents, sorted by what a template makes: "Makes a PDF" (the designed templates and the
// built-in quote, invoice, letter, …), "Makes a Word file" (the person's Word templates: their own .docx with
// fields, filled in with its layout kept) and "Makes a PowerPoint" (deck templates). A group shows when it has
// templates, or when the person may add one there. "Use" starts the fill of that kind; "New template" asks first
// what it should make. A long list gets a search field and a chip per output. Text blocks keep their own view.
//
// The page mounts this in place of TemplatesView and hands it the same props: the library rows it lists (already
// narrowed by the page's own filters), the built-in templates' search text (null while another filter is set, which
// the built-ins and the Word templates never meet) and what to do with a built-in one.

import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import type { WordTemplate } from '@/api/queries/wordTemplates';
import { useRowKeys } from '@/components/files/rowKeys';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { SearchField } from '@/ui/fields';
import { FilterChip } from '@/ui/FilterChip';
import { Skeleton } from '@/ui/Skeleton';
import TemplatesView, { type TemplatesViewProps } from '../library/TemplatesView';
import NewTemplateDialog from './NewTemplateDialog';
import TemplateGroup, { groupTitleKey } from './TemplateGroup';
import { OUTPUTS, type TemplateOutput } from './templateOutputs';
import { useTemplateGroups } from './useTemplateGroups';
import { useTemplateUse } from './useTemplateUse';
import WordFieldsHelp from './WordFieldsHelp';
import WordFillDialog from './WordFillDialog';
import WordTemplateEditDialog from './WordTemplateEditDialog';

type Groups = ReturnType<typeof useTemplateGroups>;

function Toolbar({ g, onNew }: { g: Groups; onNew: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-wrap items-center gap-2">
            {g.long && <SearchField value={g.query} onChange={g.setQuery} label={t('documents_templates.search', 'Search templates')} wrapperClassName="w-full sm:w-72" data-testid="templates-search" />}
            {g.long && (
                <div role="group" aria-label={t('documents_templates.filter_label', 'Show templates that make')} className="flex flex-wrap gap-1">
                    <FilterChip label={t('documents_templates.all', 'All')} selected={!g.output} onChange={() => g.setOutput(null)} />
                    {OUTPUTS.map((o) => <FilterChip key={o} label={t(...groupTitleKey(o))} selected={g.output === o} onChange={(on) => g.setOutput(on ? o : null)} />)}
                </div>
            )}
            <span className="ml-auto"><Button icon={Plus} onClick={onNew} data-testid="templates-new">{t('documents_templates.new', 'New template')}</Button></span>
        </div>
    );
}

function Problem({ text, onRetry }: { text: string; onRetry: () => void }) {
    const { t } = useTranslation();
    return (
        <p role="alert" className={cx('m-0 flex flex-wrap items-center gap-2', TEXT_SM)}>
            {text}<Button size="sm" variant="ghost" onClick={onRetry}>{t('documents_templates.retry', 'Try again')}</Button>
        </p>
    );
}

function NoMatches({ g }: { g: Groups }) {
    const { t } = useTranslation();
    return (
        <p className={cx('m-0 flex flex-wrap items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="templates-no-matches">
            {t('documents_templates.no_matches', 'No template matches “{query}”.', { query: g.searched })}
            {g.long && (g.query || g.output) && <Button size="sm" variant="ghost" onClick={g.clear}>{t('documents_templates.clear', 'Clear search')}</Button>}
        </p>
    );
}

function OutputTemplates({ list, locale, onUseStarter, builtInQuery = '' }: TemplatesViewProps) {
    const { t } = useTranslation();
    const g = useTemplateGroups({ list, locale, builtInQuery });
    const acts = useTemplateUse({ list, locale, onUseStarter });
    const [adding, setAdding] = useState<{ initial: TemplateOutput | null } | null>(null);
    const [helpOpen, setHelpOpen] = useState(false);
    const [editing, setEditing] = useState<WordTemplate | null>(null);
    const root = useRef<HTMLDivElement>(null);
    useRowKeys(root, true);
    const wordActs = { onEdit: setEditing, onDownload: acts.download, onDelete: (tpl: WordTemplate) => { void acts.askDelete(tpl); } };
    return (
        <div ref={root} className="flex flex-col gap-5" data-testid="templates-by-output">
            <Toolbar g={g} onNew={() => setAdding({ initial: null })} />
            {acts.failure && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{acts.failure}</p>}
            {list.status === 'error' && <Problem text={t('documents_templates.load_failed', 'The templates could not be loaded.')} onRetry={list.onRetry} />}
            {g.word.isError && <Problem text={t('documents_templates.load_word_failed', 'Your Word templates could not be loaded.')} onRetry={() => { void g.word.refetch(); }} />}
            {g.loading && !g.items.length ? <Skeleton variant="rows" count={6} /> : g.shown.map((o) => (
                <TemplateGroup key={o} output={o} items={g.groups[o]} list={list} query={g.query} busy={acts.busy} word={wordActs}
                    onUse={acts.use} onAdd={g.canAdd[o] ? () => setAdding({ initial: o }) : undefined} />
            ))}
            {!g.loading && g.narrowed && g.shown.length === 0 && <NoMatches g={g} />}
            {adding && (
                <NewTemplateDialog key={adding.initial || 'any'} open onClose={() => setAdding(null)} canAdd={g.canAdd} initial={adding.initial} busy={acts.busy}
                    onStart={(o) => { void acts.start(o).then(() => setAdding(null)); }} onUploaded={() => setAdding(null)} onHelp={() => setHelpOpen(true)} />
            )}
            <WordFieldsHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
            <WordFillDialog template={acts.filling} onClose={acts.closeFill} />
            <WordTemplateEditDialog template={editing} onClose={() => setEditing(null)} />
            {acts.confirmDialog}
        </div>
    );
}

/** The tab's content: templates by what they make, or the text blocks. */
export default function TemplatesByOutput(props: TemplatesViewProps) {
    if (props.part === 'section') return <TemplatesView {...props} />;
    return <OutputTemplates {...props} />;
}
