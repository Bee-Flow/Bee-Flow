// The Templates tab's chips, in the look of the Documents tab's type chips: All, then what a template makes (PDF,
// Word, PowerPoint), each with its glyph and how many there are, and last the text blocks, the pieces reused inside
// documents and templates. One Tab stop; the arrow keys move between them.

import { useQuery } from '@tanstack/react-query';
import { TextQuote } from 'lucide-react';
import { FileKindMark } from '@/components/files/fileParts';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_XS } from '@/ui/cx';
import { onRovingKeyDown } from '@/ui/rovingFocus';
import { docKeys } from '../documentQueries';
import { listDocumentsPage } from '../documentsApi';
import { kindOfFamily } from '../overview/families';
import { chipClass } from '../overview/OverviewToolbar';
import { familyLabel } from '../overview/overviewWords';
import { FAMILY_OF_OUTPUT, OUTPUTS, type TemplateOutput } from './templateOutputs';

export type TemplateChip = 'all' | TemplateOutput | 'section';

/** How many text blocks the reader has (the list's total, asked for one row). */
function useTextBlockCount(): number | undefined {
    return useQuery({
        queryKey: [...docKeys.all, 'overview-count', 'text-blocks'],
        queryFn: async () => (await listDocumentsPage({ kind: 'section', limit: 1, offset: 0 })).total,
        staleTime: 30_000,
        retry: false,
    }).data;
}

function Glyph({ id }: { id: TemplateChip }) {
    if (id === 'all') return null;
    if (id === 'section') return <TextQuote aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ui-text-muted)]" strokeWidth={2} />;
    return <FileKindMark kind={kindOfFamily(FAMILY_OF_OUTPUT[id])} small inked />;
}

export default function TemplateChips({ value, onChange, counts, word }: {
    value: TemplateChip;
    onChange: (chip: TemplateChip) => void;
    /** Per output and All; null where they are not known (while the text blocks are shown). */
    counts: Record<TemplateOutput | 'all', number> | null;
    /** The Word chip, only for whoever has Word templates. */
    word: boolean;
}) {
    const { t } = useTranslation();
    const textBlocks = useTextBlockCount();
    const ids: TemplateChip[] = ['all', ...OUTPUTS.filter((o) => o !== 'word' || word), 'section'];
    const labelOf = (id: TemplateChip): string => {
        if (id === 'section') return t('doc_redesign.text_blocks', 'Text blocks');
        return familyLabel(id === 'all' ? 'all' : FAMILY_OF_OUTPUT[id], t);
    };
    const countOf = (id: TemplateChip): number | undefined => (id === 'section' ? textBlocks : counts?.[id]);
    return (
        <div role="radiogroup" aria-label={t('documents_overview.types', 'Type')} data-testid="templates-chips"
            className="flex min-w-0 items-center gap-2 overflow-x-auto pb-1 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]">
            {ids.map((id) => {
                const on = value === id;
                const count = countOf(id);
                return (
                    <button key={id} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} data-roving data-testid={`templates-chip-${id}`}
                        onClick={() => onChange(id)} onKeyDown={(e) => onRovingKeyDown(e, ids, value, onChange)} className={chipClass(on)}>
                        <Glyph id={id} />
                        {labelOf(id)}
                        {/* The count's room is there before the count, so the chips do not move when it arrives. */}
                        <span className={cx('min-w-[2ch] text-center tabular-nums', TEXT_XS, on ? 'opacity-80' : 'text-[var(--ui-text-muted)]')}>{typeof count === 'number' ? count : ''}</span>
                    </button>
                );
            })}
        </div>
    );
}
