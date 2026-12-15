import { SearchField } from '@/ui/fields';
import { useState, useRef } from 'react';
import { CopyPlus, ScanText, Plus, Ruler, BookmarkPlus } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { Sheet, Region, Template, Word } from './types';
import { Control } from './controls';
import { rectangle, readTemplates } from './regions';

interface DetailProps {
    sheet: Sheet;
    edit?: (regions: Region[]) => void;
    showText: boolean;
    template: Template[];
    save?: () => void;
    apply?: () => number;
}

const coords = (word: Word) => [word.x, word.y, word.width, word.height].map(n => (n * 100).toFixed(2) + '%').join(' · ');
function RecognizedText({ sheet, edit }: Pick<DetailProps, 'sheet' | 'edit'>) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [limit, setLimit] = useState(50);
    const matches = sheet.words.filter(w => w.text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    function mark(word: Word) {
        const { x, y, width, height } = word;
        const box = rectangle(x - .002, y - .002, x + width + .002, y + height + .002);
        if (box) edit?.([...sheet.regions, { ...box, kind: 'manual' }]);
    }
    const label = t('studio_files.search_text', 'Search page text');
    return <details className="min-w-0 flex-1 text-xs">
        <summary className="cursor-pointer py-2 font-medium">
            <ScanText className="mx-1 inline" size={14} />{t('studio_files.text', 'Page text')} ({sheet.words.length})
        </summary>
        <SearchField label={label} value={query} onChange={value => { setQuery(value); setLimit(50); }} wrapperClassName="mb-1" />
        <p className="text-[var(--text-secondary)]">{t('studio_files.position', 'Left · top · width · height')}</p>
        <ul className="mt-1 max-h-52 divide-y divide-[var(--border-default)] overflow-y-auto overscroll-contain">
            {matches.slice(0, limit).map((w, index) => <li className="flex items-center justify-between gap-1 py-1" key={index}>
                <span className="min-w-0 break-words"><bdi>{w.text}</bdi>
                    <span className="block text-[11px] tabular-nums text-[var(--text-secondary)]">{coords(w)}</span>
                </span>
                {edit && <Control intent="bare" onClick={() => mark(w)} hint={t('studio_files.mark', 'Mark text')}><Plus size={15} /></Control>}
            </li>)}
            {matches.length > limit && <li><Control onClick={() => setLimit(limit + 50)}>{t('studio_files.next_words', 'Show more')}</Control></li>}
        </ul>
    </details>;
}

function CoordinateInput({ sheet, edit }: Pick<DetailProps, 'sheet' | 'edit'>) {
    const { t } = useTranslation();
    const [bad, setBad] = useState(false);
    const labels = [
        ['x', t('studio_files.left', 'Left')], ['y', t('studio_files.top', 'Top')],
        ['width', t('studio_files.width', 'Width')], ['height', t('studio_files.height', 'Height')],
    ];
    const group = useRef<HTMLDivElement>(null);
    function add() {
        if (!group.current) return;
        const inputs = Array.from(group.current.querySelectorAll('input'));
        if (!inputs.every(n => n.reportValidity())) return;
        try {
            const values = inputs.map(n => [n.dataset.key, n.valueAsNumber / 100]);
            const [box] = readTemplates([Object.fromEntries(values)]);
            edit?.([...sheet.regions, { ...box, kind: 'manual' }]);
            setBad(false);
        } catch { setBad(true); }
    }
    return <details className="min-w-0 flex-1 text-xs">
        <summary className="cursor-pointer py-2 font-medium">
            <Ruler className="mx-1 inline" size={14} />{t('studio_files.coordinates', 'Enter coordinates (%)')}
        </summary>
        <div className="flex flex-wrap items-end gap-2" ref={group}>
            {labels.map(([name, label]) => <label key={name} className="flex min-w-16 flex-1 flex-col gap-1">{label}
                <input type="number" step="any" data-key={name} min="0" max="100"
                    className="w-full rounded-md border border-[var(--border-default)] bg-transparent px-1 py-2" />
            </label>)}
            <Control onClick={add}>{t('studio_files.add_region', 'Add region')}</Control>
        </div>
        {bad && <div role="alert">{t('studio_files.bad_box', 'Use a non-empty region within the page.')}</div>}
    </details>;
}

function TemplateActions({ sheet, save, apply, template }: DetailProps) {
    const { t } = useTranslation();
    const [message, setMessage] = useState('');
    if (!save || !apply) return null;
    return <div className="flex flex-wrap items-center gap-1 py-1 text-xs">
        <Control disabled={!sheet.regions.some(r => r.kind === 'manual')} intent="bare" onClick={() => {
            save();
            setMessage(t('studio_files.saved', 'Manual regions saved for this session.'));
        }}>
            <BookmarkPlus size={15} />{t('studio_files.save_template', 'Save manual regions')}
        </Control>
        {!!template.length && <Control intent="bare" onClick={() => {
            setMessage(t('studio_files.applied', 'Regions added to this page · {count}', { count: apply() }));
        }}>
            <CopyPlus size={15} />{t('studio_files.apply_template', 'Apply saved regions ({count})', { count: template.length })}
        </Control>}
        <span role="status">{message}</span>
    </div>;
}

export default function PageDetails(props: DetailProps) {
    return <div className="border-t border-[var(--border-default)] px-3 py-1">
        <div className="flex flex-wrap items-start gap-x-4">
            {props.showText && !!props.sheet.words.length && <RecognizedText {...props} />}
            {props.edit && <CoordinateInput {...props} />}
        </div>
        <TemplateActions {...props} />
    </div>;
}
