/**
 * "What happens to this meeting" — the outputs bar under the tag row
 * (Bee Flow Builder redesign, Sep 2026, Track M2).
 *
 * A meeting note is not an endpoint. Its summary is collected into knowledge
 * bases by tag, automations run on it the moment it is ready, and notebooks hold
 * copies. All of that is invisible from the note itself, which is where
 * somebody decides to add a tag, change one, or delete the whole thing.
 *
 * ── ONE DERIVATION, THREE SURFACES ──────────────────────────────────
 * The rows here are the SAME rows the Used-by tab lists and the delete
 * confirmation shows, from the one `useUsage('meeting', id)` fetch that
 * MeetingDetail already makes. Not a second request and not a second
 * opinion: a bar that says a knowledge base collects this meeting while the
 * delete dialog says nothing depends on it is worse than either being
 * absent.
 *
 * ── ONLY WHEN SOMETHING USES THE MEETING ────────────────────────────
 * The bar appears only when at least one thing really uses the meeting. On
 * every other meeting a member read system words they never asked for ("Not
 * checked: notebooks", "Nothing picks this meeting up yet") in a warning
 * colour. The caution itself stays where it matters: the delete confirmation
 * and the Used by tab still say "could not check X" before anything goes.
 * With rows on screen, what could not be checked is still said, so a partial
 * list never reads as a complete one.
 *
 * ── WHY A AUTOMATION WITH NO FILTER READS AS "EVERY MEETING" ───────────
 * `triggerBus/filters.js` has no meeting-notes matcher yet, so the only
 * meeting-notes filters that fire today are the empty one and the DSL
 * `expr` form. The server marks the first kind with `unfiltered: true` and
 * this bar says so. That is not a placeholder — it is what those automations
 * do.
 */
import { AlertTriangle, ArrowUpRight } from 'lucide-react';
import { useMemo } from 'react';
import { kindColorVar, kindIcon } from '@/components/shared/kindColors';
import { isForeignRow, kindLabelFor, usageHref, usageKind } from '@/components/shared/UsedByTab';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { UsageRow } from '@/hooks/useUsage';

interface MeetingOutputsBarProps {
    rows?: UsageRow[] | null;
    unchecked?: string[];
    error?: string | null;
    currentUserId?: string | null;
    onNavigate?: ((href: string) => void) | null;
    className?: string;
}

interface OutputChipProps {
    row: UsageRow;
    currentUserId: string | null;
    onNavigate: ((href: string) => void) | null;
    t: TranslateFn;
}

/**
 * The rows worth putting in a one-line bar, in a stable order so the chips do
 * not reshuffle between two loads of the same meeting. Knowledge bases first
 * (they change what colleagues can ask), then automations, then notebooks.
 */
const ORDER: readonly (string | null)[] = Object.freeze(['kb', 'automation', 'notebook']);

export function orderRows(rows: UsageRow[] | null | undefined) {
    if (!Array.isArray(rows)) return [];
    return rows
        .filter(r => r && typeof r === 'object')
        .map((row, i) => ({ row, i }))
        .sort((a, b) => {
            const ka = ORDER.indexOf(usageKind(a.row));
            const kb = ORDER.indexOf(usageKind(b.row));
            // An unknown kind sorts last rather than first — `indexOf` returns
            // -1, which would otherwise put the thing we understand least at
            // the front of the bar.
            const sa = ka === -1 ? ORDER.length : ka;
            const sb = kb === -1 ? ORDER.length : kb;
            return sa - sb || a.i - b.i;
        })
        .map(({ row }) => row);
}

export default function MeetingOutputsBar({
    rows,
    unchecked = [],
    error = null,
    currentUserId = null,
    onNavigate = null,
    className = '',
}: MeetingOutputsBarProps) {
    const { t } = useTranslation();
    const list = useMemo(() => orderRows(rows), [rows]);
    const pending = rows === null || rows === undefined;
    const kinds = Array.isArray(unchecked) ? unchecked.filter(k => typeof k === 'string') : [];

    // Nothing (yet) uses this meeting: no bar. The delete dialog and the Used by tab keep the caution.
    if (pending || list.length === 0) return null;

    const kindNames = kinds.map(k => kindLabelFor(t, k, 2)).join(', ');
    // One quiet line. What could not be checked comes FIRST, so an incomplete
    // list is never read as a complete one; the full sentence is its tooltip.
    return (
        <div className={`flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-[var(--text-tertiary)] ${className}`} data-testid="meeting-outputs">
            <span>{t('meetings.outputs_title', 'What happens to this meeting')}</span>
            {error && (
                <span role="status" className="inline-flex items-center gap-1 text-[var(--warning-ink)]"
                    title={t('meetings.outputs_error', 'Could not check what happens to this meeting — this list may be incomplete.')}>
                    <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                    {t('meetings.outputs_error_short', 'Could not check everything')}
                </span>
            )}
            {kinds.length > 0 && (
                <span role="status" className="inline-flex items-center gap-1 text-[var(--warning-ink)]" data-testid="meeting-outputs-unchecked"
                    title={t('meetings.outputs_unchecked', 'Could not check {kinds}, so something may be missing from this list.', { kinds: kindNames })}>
                    <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                    {t('meetings.outputs_unchecked_short', 'Not checked: {kinds}', { kinds: kindNames })}
                </span>
            )}
            <div className="contents" role="list" aria-label={t('meetings.outputs_title', 'What happens to this meeting')}>
                {list.map((row, i) => (
                    <OutputChip
                        key={`${usageKind(row)}:${row.id ?? i}:${row.siteLabel ?? ''}`}
                        row={row}
                        currentUserId={currentUserId}
                        onNavigate={onNavigate}
                        t={t}
                    />
                ))}
            </div>
        </div>
    );
}

/** Icon + colour for a kind, resolved together — the shape UsedByTab uses. */
function kindVisual(kind: string | null) {
    return { Icon: kindIcon(kind), color: kindColorVar(kind) };
}

/**
 * One chip. The navigation rule is UsedByTab's, deliberately re-used rather
 * than re-decided: a row owned by somebody else is PLAIN TEXT that says whose
 * it is, because a colleague's automation has no page this account can open and
 * a link that lands on nothing is worse than no link.
 */
function OutputChip({ row, currentUserId, onNavigate, t }: OutputChipProps) {
    const kind = usageKind(row);
    const { Icon, color } = kindVisual(kind);
    const href = usageHref(row);
    const foreign = isForeignRow(row, currentUserId);
    const navigable = !foreign && typeof onNavigate === 'function' && !!href;
    const label = kindLabelFor(t, kind, 1);
    const title = row.title
        || (foreign
            ? t('usage.someone_elses_kind', 'Someone else’s {kind}', { kind: label })
            : t('usage.untitled_kind', 'Untitled {kind}', { kind: label }));
    // The server sends a flag or a NUMBER, never a sentence: an English label
    // minted on the server arrives untranslated in every locale.
    //
    // `lineCount` is what tells two chips for the same knowledge base apart —
    // one because it collects everything with this tag, one because somebody
    // filed lines from this transcript into it (M4). Without it they would be
    // two identical chips making two different claims.
    const detail = row.unfiltered
        ? t('meetings.outputs_every_meeting', 'on every meeting')
        : Number.isInteger(row.lineCount) && (row.lineCount as number) > 0
            ? (row.lineCount === 1
                ? t('meetings.extracted_lines', '{count} knowledge line', { count: row.lineCount })
                : t('meetings.extracted_lines_plural', '{count} knowledge lines', { count: row.lineCount }))
            : (row.siteLabel || null);

    const body = (
        <>
            {Icon && <Icon style={{ width: 11, height: 11, flexShrink: 0, color }} aria-hidden="true" />}
            <span className="truncate max-w-[160px]">{title}</span>
            {detail && <span className="truncate max-w-[120px] text-[var(--text-tertiary)]">· {detail}</span>}
            {navigable && <ArrowUpRight className="w-2.5 h-2.5 text-[var(--text-tertiary)]" aria-hidden="true" />}
        </>
    );

    const chip = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-secondary)]';

    return navigable ? (
        <button
            type="button"
            role="listitem"
            data-testid="meeting-output-chip"
            onClick={() => onNavigate(href)}
            className={`${chip} hover:bg-[var(--bg-tertiary)] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-primary)]`}
        >
            {body}
        </button>
    ) : (
        <span
            role="listitem"
            data-testid="meeting-output-chip"
            className={chip}
        >
            {body}
        </span>
    );
}
