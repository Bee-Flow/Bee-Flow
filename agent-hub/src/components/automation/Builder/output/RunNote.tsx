import { Check, CircleAlert, Filter, Rows3 } from 'lucide-react';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { runNoteOf, type RunNote as RunNoteData } from './perItem';
import { isPagedResponse } from './envelope';
import { routeNoteOf, routeSentence, type RouteContext } from './routeNote';

/** The plain run sentence: "Ran 4 times · all worked", "Ran 64 times · 60 didn't work". */
function summary(note: RunNoteData, t: TranslateFn): string {
    if (note.skipped) {
        return t('automation_actions.items.counts', '{done} succeeded · {skipped} skipped · {failed} failed',
            { done: note.ran - note.skipped - note.failed, skipped: note.skipped, failed: note.failed });
    }
    return note.failed > 0
        ? t('automations.output.each_some_failed', "Ran {count} times · {failed} didn't work", { count: note.ran, failed: note.failed })
        : note.ran === 1
            ? t('automations.output.each_one_worked', 'Ran once · it worked')
            : t('automations.output.each_all_worked', 'Ran {count} times · all worked', { count: note.ran });
}

function sentenceOf(note: RunNoteData, t: TranslateFn): string {
    const head = summary(note, t);
    if (note.cappedAt == null || note.total == null) return head;
    const capped = t('automations.output.each_capped', 'Stopped at the limit: {done} of {total} done', { done: note.cappedAt, total: note.total });
    return `${head} · ${capped}`;
}

function RouteLine({ value, route }: { value: unknown; route: RouteContext }) {
    const { t } = useTranslation();
    const note = routeNoteOf(value, route);
    if (!note) return null;
    const text = routeSentence(note, route.unit, t, route.flatten ?? null);
    return (
        <span data-testid="output-route-note" className="inline-flex items-center gap-1 min-w-0 text-[var(--text-tertiary)]" title={text}>
            {note.kind === 'flatten'
                ? <Rows3 size={12} aria-hidden className="shrink-0" />
                : <Filter size={12} aria-hidden className="shrink-0" />}
            <span className="truncate">{text}</span>
        </span>
    );
}

/**
 * How a step that ran once per item went, in one muted line, in place of the
 * Iterations / Succeeded / Failed numbers. Renders nothing for a value
 * without those numbers (a Loop container, an ordinary list). Inline, so the
 * large view's footer can hold it in its own sentence.
 *
 * Given `route` (the step works through a list as a Condition), it says what
 * the Condition kept or how it split the list instead, and nothing for an
 * output without those numbers. For a flatten it says how many rows it made
 * from how many items ("Made 64 rows from 4 messages.").
 */
export default function RunNote({ value, route = null }: { value: unknown; route?: RouteContext | null }) {
    if (route) return <RouteLine value={value} route={route} />;
    return <PerItemLine value={value} />;
}

function PerItemLine({ value }: { value: unknown }) {
    const { t } = useTranslation();
    if (isPagedResponse(value)) {
        const { itemCount: records, pageCount: pages } = value;
        return <span className="text-[var(--text-tertiary)]">{pages === 1
            ? t('automation_actions.pages.single', '{records} records · 1 page · Complete', { records })
            : t('automation_actions.pages.counts', '{records} records · {pages} pages · Complete', { records, pages })}</span>;
    }
    const note = runNoteOf(value);
    if (!note) return null;
    const broke = note.failed > 0 || !!note.skipped;
    const Icon = broke ? CircleAlert : Check;
    return (
        <span
            data-testid="output-run-note"
            className={`inline-flex items-center gap-1 min-w-0 ${broke ? 'text-[var(--error)]' : 'text-[var(--text-tertiary)]'}`}
        >
            <Icon size={12} aria-hidden className="shrink-0" />
            <span className="truncate">{sentenceOf(note, t)}</span>
        </span>
    );
}
