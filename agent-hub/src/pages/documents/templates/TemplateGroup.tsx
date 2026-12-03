// One group of the Templates tab: what the templates in it make, one line on what that means, and the templates as
// rows; an empty group says so and offers to start one.

import { Plus } from 'lucide-react';
import type { WordTemplate } from '@/api/queries/wordTemplates';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import type { LibraryListProps } from '../library/LibraryList';
import type { TemplateItem, TemplateOutput } from './templateOutputs';
import { BuiltinTemplateRow, LibraryTemplateRow, WordTemplateRow } from './TemplateRow';

const TEXT: Record<TemplateOutput, { title: [string, string]; hint: [string, string]; empty: [string, string]; add: [string, string] }> = {
    pdf: {
        title: ['documents_templates.group.pdf', 'Makes a PDF'],
        hint: ['documents_templates.group_hint.pdf', 'Laid out in your house style, such as a quote, invoice or letter.'],
        empty: ['documents_templates.empty.pdf', 'No templates of your own that make a PDF yet.'],
        add: ['documents_templates.add.pdf', 'New PDF template'],
    },
    word: {
        title: ['documents_templates.group.word', 'Makes a Word file'],
        hint: ['documents_templates.group_hint.word', 'Your own Word file with fields. Filled in, it keeps its own layout exactly.'],
        empty: ['documents_templates.empty.word', 'No Word templates yet. Upload a Word file with fields and it is filled in exactly as you made it.'],
        add: ['documents_templates.add.word', 'Upload a Word file'],
    },
    pptx: {
        title: ['documents_templates.group.pptx', 'Makes a PowerPoint'],
        hint: ['documents_templates.group_hint.pptx', 'Slides in your house style, downloaded as PowerPoint.'],
        empty: ['documents_templates.empty.pptx', 'No templates of your own that make a PowerPoint yet.'],
        add: ['documents_templates.add.pptx', 'New PowerPoint template'],
    },
};

/** The key and English text of a group's name ("Makes a PDF"), for its heading and its chip. */
export const groupTitleKey = (output: TemplateOutput): [string, string] => TEXT[output].title;

interface WordActions { onEdit: (t: WordTemplate) => void; onDownload: (t: WordTemplate) => void; onDelete: (t: WordTemplate) => void }

export interface TemplateGroupProps {
    output: TemplateOutput;
    items: TemplateItem[];
    list: LibraryListProps;
    query: string;
    busy: boolean;
    onUse: (item: TemplateItem) => void;
    /** Start a template of this output; absent where the person may not. */
    onAdd?: () => void;
    word: WordActions;
}

function Row({ item, props }: { item: TemplateItem; props: TemplateGroupProps }) {
    const { list, query, busy, onUse, word } = props;
    const use = () => onUse(item);
    if (item.source === 'library') return <LibraryTemplateRow item={item} row={item.row} list={list} query={query} busy={busy} onUse={use} />;
    if (item.source === 'builtin') return <BuiltinTemplateRow item={item} starter={item.starter} query={query} busy={busy} onUse={use} />;
    const tpl = item.template;
    return <WordTemplateRow item={item} template={tpl} query={query} onUse={use} onEdit={() => word.onEdit(tpl)} onDownload={() => word.onDownload(tpl)} onDelete={() => word.onDelete(tpl)} />;
}

export default function TemplateGroup(props: TemplateGroupProps) {
    const { output, items, onAdd } = props;
    const { t } = useTranslation();
    const text = TEXT[output];
    const id = `templates-group-${output}`;
    return (
        <section aria-labelledby={id} className="flex flex-col gap-1" data-testid={id}>
            <h2 id={id} className="m-0 text-[length:var(--ui-text-md)] font-semibold text-[var(--ui-text)]">{t(...text.title)}</h2>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t(...text.hint)}</p>
            {items.length ? (
                <ul className="m-0 mt-1 flex list-none flex-col p-0">{items.map((item) => <Row key={item.id} item={item} props={props} />)}</ul>
            ) : (
                <div className={cx('mt-1 flex flex-wrap items-center gap-3 rounded-[var(--ui-radius-md)] border border-dashed border-[var(--ui-border)] px-3 py-3 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${id}-empty`}>
                    <span className="min-w-0 flex-1">{t(...text.empty)}</span>
                    {onAdd && <Button size="sm" icon={Plus} onClick={onAdd}>{t(...text.add)}</Button>}
                </div>
            )}
        </section>
    );
}
