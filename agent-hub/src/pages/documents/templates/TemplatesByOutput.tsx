// The Templates tab of Documents, sorted by what a template makes: "Makes a PDF" (the designed templates and the
// built-in quote, invoice, letter, …), "Makes a Word file" (the person's Word templates: their own .docx with
// fields, filled in with its layout kept) and "Makes a PowerPoint" (deck templates). A group shows when it has
// templates, or when the person may add one there. "Use" starts the fill of that kind; "New template" asks first
// what it should make (the page header's button opens it: openNewTemplate). The page's filter field narrows all three
// groups; a long list also gets a chip per output.
// Text blocks keep their own view.
//
// The page mounts this in place of TemplatesView and hands it the same props: the library rows it lists (already
// narrowed by the page's own filters), the built-in templates' search text (null while another filter is set, which
// the built-ins and the Word templates never meet) and what to do with a built-in one.

import { useEffect, useRef, useState } from 'react';
import type { WordTemplate } from '@/api/queries/wordTemplates';
import { useRowKeys } from '@/components/files/rowKeys';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { onRovingKeyDown } from '@/ui/rovingFocus';
import { chipClass } from '../overview/OverviewToolbar';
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

const NEW_TEMPLATE_EVENT = 'beeflow:new-template';

/** "New template" from outside the tab (the page header): the tab asks what the template should make. */
export function openNewTemplate(): void {
    window.dispatchEvent(new Event(NEW_TEMPLATE_EVENT));
}

/** One row of chips, as the Documents tab's type chips: All, then each output; one Tab stop, the arrow keys between them. */
function OutputChips({ g }: { g: Groups }) {
    const { t } = useTranslation();
    const ids: Array<TemplateOutput | 'all'> = ['all', ...OUTPUTS.filter((o) => g.canAdd[o] || g.groups[o].length > 0)];
    const current = g.output ?? 'all';
    const choose = (id: TemplateOutput | 'all') => g.setOutput(id === 'all' ? null : id);
    return (
        <div role="radiogroup" aria-label={t('documents_templates.filter_label', 'Show templates that make')} className="flex min-w-0 gap-2 overflow-x-auto pb-1">
            {ids.map((id) => (
                <button key={id} type="button" role="radio" aria-checked={current === id} tabIndex={current === id ? 0 : -1} data-roving
                    onClick={() => choose(id)} onKeyDown={(e) => onRovingKeyDown(e, ids, current, choose)} className={chipClass(current === id)}>
                    {id === 'all' ? t('documents_templates.all', 'All') : t(...groupTitleKey(id))}
                </button>
            ))}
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
            {g.long && g.output && <Button size="sm" variant="ghost" onClick={g.clear}>{t('documents_templates.all', 'All')}</Button>}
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
    useEffect(() => {
        const onNew = () => setAdding({ initial: null });
        window.addEventListener(NEW_TEMPLATE_EVENT, onNew);
        return () => window.removeEventListener(NEW_TEMPLATE_EVENT, onNew);
    }, []);
    const wordActs = { onEdit: setEditing, onDownload: acts.download, onDelete: (tpl: WordTemplate) => { void acts.askDelete(tpl); } };
    return (
        <div ref={root} className="flex flex-col gap-5" data-testid="templates-by-output">
            {g.long && <OutputChips g={g} />}
            {acts.failure && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{acts.failure}</p>}
            {list.status === 'error' && <Problem text={t('documents_templates.load_failed', 'The templates could not be loaded.')} onRetry={list.onRetry} />}
            {g.word.isError && <Problem text={t('documents_templates.load_word_failed', 'Your Word templates could not be loaded.')} onRetry={() => { void g.word.refetch(); }} />}
            {g.loading && !g.items.length ? <Skeleton variant="rows" count={6} /> : g.shown.map((o) => (
                <TemplateGroup key={o} output={o} items={g.groups[o]} list={list} query={g.searched} busy={acts.busy} word={wordActs}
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
