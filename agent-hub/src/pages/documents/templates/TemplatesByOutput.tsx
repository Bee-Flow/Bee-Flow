// The Templates tab of Documents, in the look of the Documents tab: its toolbar (the search, the sort, list or grid),
// chips for what a template makes (PDF, Word, PowerPoint) with their glyphs and counts and one for the text blocks,
// then the templates as rows or as cards with a picture, the built-ins last under one quiet heading. A click shows a
// template read-only on the right, in the same panel as a document, with one action: "Make a document" makes the
// reader's own document from it and shows it in Documents, where "Edit" lets Bee fill it in the regular chat; a Word
// template opens its form instead. Editing the template itself is in the menu. "New template" (the page header's
// button opens it: openNewTemplate) asks first what it should make.

import { useEffect, useState, type ReactNode } from 'react';
import type { WordTemplate } from '@/api/queries/wordTemplates';
import useTranslation from '@/hooks/useTranslation';
import { useViewport } from '@/hooks/useViewport';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { Skeleton } from '@/ui/Skeleton';
import type { LibraryRow } from '../documentQueries';
import { useLibraryLayout, type LibraryLayout } from '../library/LibraryControls';
import type { LibraryListProps } from '../library/LibraryList';
import { OverviewToolbar } from '../overview/OverviewToolbar';
import type { OverviewLayout } from '../overview/useOverviewFilters';
import NewTemplateDialog from './NewTemplateDialog';
import TemplateChips, { type TemplateChip } from './TemplateChips';
import TemplateGrid from './TemplateGrid';
import TemplateList, { type TemplateViewContext } from './TemplateList';
import { useTemplateMenu } from './templateMenu';
import type { TemplateOutput, TemplateSort } from './templateOutputs';
import TemplatePanel, { useTemplateViewer, type TemplateViewer } from './TemplatePanel';
import { useTemplateLabels } from './useTemplateLabels';
import { useTemplateList, type TemplateList as Templates } from './useTemplateList';
import { useTemplateUse, type TemplateActs } from './useTemplateUse';
import { useTemplateWords } from './templateWords';
import WordFieldsHelp from './WordFieldsHelp';
import WordFillDialog from './WordFillDialog';
import WordTemplateEditDialog from './WordTemplateEditDialog';

/** Templates show as a list or a grid. */
const TEMPLATE_LAYOUTS: readonly OverviewLayout[] = ['list', 'grid'];

const NEW_TEMPLATE_EVENT = 'beeflow:new-template';

/** "New template" from outside the tab (the page header): the tab asks what the template should make. */
export function openNewTemplate(): void {
    window.dispatchEvent(new Event(NEW_TEMPLATE_EVENT));
}

const SORTS: readonly TemplateSort[] = ['updated', 'name'];

export interface TemplatesByOutputProps {
    /** The templates, or the text blocks (a chip of this tab). */
    kind: 'template' | 'section';
    onKind: (kind: 'template' | 'section') => void;
    /** The library's rows of that kind, as the page lists them. */
    list: LibraryListProps;
    locale: string;
    /** The search text, as typed. */
    query: string;
    onQuery: (query: string) => void;
    sort: TemplateSort;
    onSort: (sort: TemplateSort) => void;
    /** The text blocks, as the library draws them, in the layout chosen here. */
    textBlocks: (layout: LibraryLayout) => ReactNode;
    /** A document was made from a template: Documents shows it. */
    onMade: (doc: LibraryRow) => void;
}

function Problem({ text, onRetry }: { text: string; onRetry: () => void }) {
    const { t } = useTranslation();
    return (
        <p role="alert" className={cx('m-0 flex flex-wrap items-center gap-2', TEXT_SM)}>
            {text}<Button size="sm" variant="ghost" onClick={onRetry}>{t('documents_templates.retry', 'Try again')}</Button>
        </p>
    );
}

const EMPTY: Record<TemplateOutput, { text: [string, string]; add: [string, string] }> = {
    pdf: { text: ['documents_templates.empty.pdf', 'No templates of your own that make a PDF yet.'], add: ['documents_templates.add.pdf', 'New PDF template'] },
    word: { text: ['documents_templates.empty.word', 'No Word templates yet. Upload a Word file with fields and it is filled in exactly as you made it.'], add: ['documents_templates.add.word', 'Upload a Word file'] },
    pptx: { text: ['documents_templates.empty.pptx', 'No templates of your own that make a PowerPoint yet.'], add: ['documents_templates.add.pptx', 'New PowerPoint template'] },
};

/** Nothing to show: what the search did not find, or an output with no templates yet and how to start one. */
function Nothing({ searched, output, onAdd }: { searched: string; output: TemplateOutput | null; onAdd: (output: TemplateOutput | null) => void }) {
    const { t } = useTranslation();
    const line = cx('m-0 flex flex-wrap items-center gap-3 px-2 py-3 text-[var(--ui-text-muted)]', TEXT_SM);
    if (searched) return <p className={line} data-testid="templates-no-matches">{t('documents_templates.no_matches', 'No template matches “{query}”.', { query: searched })}</p>;
    const empty = output ? EMPTY[output] : null;
    return (
        <p className={line} data-testid="templates-empty">
            {empty ? t(...empty.text) : t('documents_templates.load_failed', 'The templates could not be loaded.')}
            {empty && <Button size="sm" variant="secondary" onClick={() => onAdd(output)}>{t(...empty.add)}</Button>}
        </p>
    );
}

/** The list with a template open beside it: on a wide screen a column of rows and the panel; else the panel over all. */
function WithPanel({ panel, wide, children }: { panel: ReactNode; wide: boolean; children: ReactNode }) {
    if (!panel) return <>{children}</>;
    if (!wide) return <>{children}{panel}</>;
    return (
        <div className="grid min-w-0 grid-cols-[360px_minmax(0,1fr)] border-t border-[var(--ui-border)]" data-testid="templates-with-panel">
            <div className="min-w-0 overflow-y-auto border-r border-[var(--ui-border)] pr-3 pt-2 lg:max-h-[calc(100dvh-140px)]">{children}</div>
            <div className="sticky top-0 h-[calc(100dvh-140px)] min-w-0">{panel}</div>
        </div>
    );
}

interface BodyProps { g: Templates; list: LibraryListProps; layout: LibraryLayout; ctx: TemplateViewContext; panel: ReactNode; wide: boolean; output: TemplateOutput | null; onAdd: (output: TemplateOutput | null) => void }

/** The templates, or why there are none, with the one open on the right beside them. */
function Body({ g, list, layout, ctx, panel, wide, output, onAdd }: BodyProps) {
    const { t } = useTranslation();
    if (g.loading && !g.sections.length) return <Skeleton variant="rows" count={6} />;
    // Beside an open template the list is a narrow column of names, always rows.
    const shown = layout === 'grid' && !panel ? <TemplateGrid sections={g.sections} ctx={ctx} /> : <TemplateList sections={g.sections} ctx={ctx} />;
    return (
        <>
            {list.status === 'error' && <Problem text={t('documents_templates.load_failed', 'The templates could not be loaded.')} onRetry={list.onRetry} />}
            {g.word.isError && <Problem text={t('documents_templates.load_word_failed', 'Your Word templates could not be loaded.')} onRetry={() => { void g.word.refetch(); }} />}
            {g.sections.length ? <WithPanel panel={panel} wide={wide}>{shown}</WithPanel> : <Nothing searched={g.searched} output={output} onAdd={onAdd} />}
        </>
    );
}

/** "New template" from the page header (or an empty output): which output, if one was already chosen. */
function useAdding() {
    const [adding, setAdding] = useState<{ initial: TemplateOutput | null } | null>(null);
    useEffect(() => {
        const onNew = () => setAdding({ initial: null });
        window.addEventListener(NEW_TEMPLATE_EVENT, onNew);
        return () => window.removeEventListener(NEW_TEMPLATE_EVENT, onNew);
    }, []);
    return { adding, add: (initial: TemplateOutput | null) => setAdding({ initial }), done: () => setAdding(null) };
}

/** The dialogs of the tab: a new template, how Word fields are written, a Word template's form and its editor. */
function Dialogs({ acts, adding, canWord, editing, onEdited }: { acts: TemplateActs; adding: ReturnType<typeof useAdding>; canWord: boolean; editing: WordTemplate | null; onEdited: () => void }) {
    const [helpOpen, setHelpOpen] = useState(false);
    const shown = adding.adding;
    return (
        <>
            {shown && (
                <NewTemplateDialog key={shown.initial || 'any'} open onClose={adding.done} canAdd={{ pdf: true, word: canWord, pptx: true }} initial={shown.initial} busy={acts.busy}
                    onStart={(o) => { void acts.start(o).then(adding.done); }} onUploaded={adding.done} onHelp={() => setHelpOpen(true)} />
            )}
            <WordFieldsHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
            <WordFillDialog template={acts.filling} onClose={acts.closeFill} />
            <WordTemplateEditDialog template={editing} onClose={onEdited} />
            {acts.confirmDialog}
        </>
    );
}

/** The panel of the template open on the right, if one is. */
function panelOf(viewer: TemplateViewer, ctx: TemplateViewContext, acts: TemplateActs, wide: boolean): ReactNode {
    const item = viewer.viewed;
    if (!item) return null;
    return <TemplatePanel viewer={viewer} item={item} line={ctx.words(item).panel} menu={ctx.menu} acts={acts} page={ctx.page(item)} fullScreen={!wide} />;
}

/** The chip on: an output, All, or the text blocks; choosing one moves between the templates and the text blocks. */
function useChip(props: TemplatesByOutputProps) {
    const [output, setOutput] = useState<TemplateOutput | null>(null);
    const templates = props.kind === 'template';
    const chip: TemplateChip = templates ? output ?? 'all' : 'section';
    const choose = (next: TemplateChip) => {
        if (next === 'section') { props.onKind('section'); return; }
        setOutput(next === 'all' ? null : next);
        if (!templates) props.onKind('template');
    };
    return { output: templates ? output : null, chip, choose, templates };
}

export default function TemplatesByOutput(props: TemplatesByOutputProps) {
    const { list, locale, query, sort } = props;
    const [layout, setLayout] = useLibraryLayout();
    const chips = useChip(props);
    const g = useTemplateList({ list, locale, query, sort, output: chips.output, enabled: chips.templates });
    const acts = useTemplateUse({ list, locale, onMade: props.onMade });
    const viewer = useTemplateViewer();
    const [editing, setEditing] = useState<WordTemplate | null>(null);
    const adding = useAdding();
    const wide = useViewport().isDesktop;
    const pageOf = useTemplateLabels(chips.templates);
    const ctx: TemplateViewContext = {
        words: useTemplateWords({ me: list.currentUserId, people: list.people }), menu: useTemplateMenu({ list, acts, onEditWord: setEditing }),
        onOpen: viewer.open, page: (item) => pageOf(item.source === 'library' ? item.row.id : item.id), query: g.searched, currentId: viewer.viewed?.id ?? null, list,
    };
    const panel = panelOf(viewer, ctx, acts, wide);
    // With a template open beside the list on a wide screen, the toolbar and the chips make room, as on Documents.
    const bare = !!panel && wide && chips.templates;
    const f = { query, setQuery: props.onQuery, sort, setSort: (s: string) => props.onSort(s === 'name' ? 'name' : 'updated'), layout, setLayout: (next: OverviewLayout) => setLayout(next === 'list' ? 'list' : 'grid'), layouts: TEMPLATE_LAYOUTS };
    return (
        <div className="flex min-w-0 flex-col gap-3" data-testid="templates-by-output">
            {!bare && <OverviewToolbar f={f} sorts={SORTS} />}
            {!bare && <TemplateChips value={chips.chip} onChange={chips.choose} counts={g.counts} word={g.wordOn} />}
            {acts.failure && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{acts.failure}</p>}
            {chips.templates
                ? <Body g={g} list={list} layout={layout} ctx={ctx} panel={panel} wide={wide} output={chips.output} onAdd={adding.add} />
                : props.textBlocks(layout)}
            <Dialogs acts={acts} adding={adding} canWord={g.wordOn} editing={editing} onEdited={() => setEditing(null)} />
        </div>
    );
}
