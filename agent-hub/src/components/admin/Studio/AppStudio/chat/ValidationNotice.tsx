import { CircleAlert, Wrench } from 'lucide-react';
import { plainLine } from './conversationCopy';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';

/** One validation record: a bare string, or the validator's object. */
type IssueRecord = string | { hint?: unknown; message?: unknown; code?: unknown; nodeId?: unknown } | null | undefined;

export interface IssueGroup {
    text: string;
    detail: string;
    count: number;
    /** The first record of the group — the one the Fix button acts on. */
    rec: IssueRecord;
}

function issueSummary(code: string, t: TranslateFn | null | undefined) {
    if (!t) return '';
    if (code === 'variable.unused') return t('studio_conversation.unused_value', 'One of the values set up for this app is not in use yet.');
    if (code === 'action.unreachable') return t('studio_conversation.unused_action', 'An action still needs a button or another way to start it.');
    return '';
}

/** Keep the diagnostic for the targeted repair, never for a disclosure or tooltip. */
function issueLines(rec: IssueRecord, t: TranslateFn | null | undefined): { text: string; detail: string } {
    const record = typeof rec === 'string' ? { message: rec } : rec;
    const hint = plainLine(record?.hint);
    const message = typeof record?.message === 'string' ? record.message : '';
    const code = typeof record?.code === 'string' ? record.code : '';
    const fallback = t ? t('studio_apps_edit.chat.issue_fallback', 'Something here needs attention') : 'Something here needs attention';
    return { text: issueSummary(code, t) || hint || plainLine(message) || fallback, detail: message || code };
}

function issueNodeId(rec: IssueRecord): string | null {
    return (rec && typeof rec === 'object' && typeof rec.nodeId === 'string') ? rec.nodeId : null;
}

/**
 * The records grouped by what they SAY. Four relation inputs on one missing
 * table are one line with ×4 (2026-09-13: the same sentence four times, then
 * "+20 more"), never four lines. The first record of a group is the one the
 * Fix button acts on.
 */
export function groupIssues(records: unknown, t?: TranslateFn | null): IssueGroup[] {
    const groups = new Map<string, IssueGroup>();
    for (const rec of (Array.isArray(records) ? records : []) as IssueRecord[]) {
        const { text, detail } = issueLines(rec, t);
        const key = `${text}\u0000${detail}`;
        const g = groups.get(key);
        if (g) g.count += 1;
        else groups.set(key, { text, detail, count: 1, rec });
    }
    return [...groups.values()];
}

interface ValidationNoticeProps {
    validation: { errors?: unknown; warnings?: unknown } | null | undefined;
    running: boolean;
    onFix: ((message: string, nodeId: string | null) => void) | null;
    /** One ask to repair every issue at once. */
    onFixAll?: (() => void) | null;
    disabled?: boolean;
}

function IssueRow({ g, running, onFix, disabled }: { g: IssueGroup; running: boolean; onFix: ValidationNoticeProps['onFix']; disabled: boolean }) {
    const { t } = useTranslation();
    return (
        <li className="flex items-start gap-2 text-xs leading-5 text-[var(--text-primary)]">
            <span className="min-w-0 flex-1 py-1">{g.text}</span>
            {g.count > 1 && <span className="py-1 tabular-nums" data-testid="app-issue-count"
                title={t('app_studio.builder.validation.times', '{n} places', { n: g.count })}>×{g.count}</span>}
            {!running && onFix && (
                <button type="button" disabled={disabled} onClick={() => onFix(g.detail || g.text, issueNodeId(g.rec))}
                    className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-2 font-medium text-[var(--ui-warning)] hover:bg-[var(--bg-tertiary)] disabled:opacity-40">
                    <Wrench size={13} aria-hidden />{t('app_studio.builder.validation.fix', 'Fix')}
                </button>
            )}
        </li>
    );
}

function NoticeHeader({ n, running, onFixAll, disabled }: { n: number; running: boolean; onFixAll: (() => void) | null; disabled: boolean }) {
    const { t } = useTranslation();
    let text: string;
    if (running) text = n === 1 ? t('app_studio.builder.validation.fixing_one', 'The AI is fixing 1 issue…') : t('app_studio.builder.validation.fixing', 'The AI is fixing {n} issues…', { n });
    else text = n === 1 ? t('app_studio.builder.validation.to_review_one', '1 issue to review') : t('app_studio.builder.validation.to_review', '{n} issues to review', { n });
    return (
        <div className="flex items-center gap-2 text-xs font-medium text-[var(--ui-warning)]">
            <CircleAlert size={15} aria-hidden className="shrink-0" />
            <span className="min-w-0 flex-1">{text}</span>
            {!running && onFixAll ? (
                <button
                    type="button"
                    disabled={disabled}
                    onClick={onFixAll}
                    className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-[var(--ui-warning)] hover:bg-[var(--bg-tertiary)] disabled:opacity-40"
                >
                    <Wrench className="h-3 w-3" aria-hidden="true" />
                    {t('app_studio.builder.validation.fix_all', 'Fix all')}
                </button>
            ) : null}
        </div>
    );
}

/**
 * Compact amber list of the latest validation records. While the stream is
 * running the AI is actively repairing them, so lead with that; otherwise each
 * issue gets a per-issue "Fix" button that asks the AI to repair just that one
 * (scoped to its node when the record carries a nodeId).
 */
export default function ValidationNotice({ validation, running, onFix, onFixAll = null, disabled = false }: ValidationNoticeProps) {
    const { t } = useTranslation();
    const errors: unknown[] = Array.isArray(validation?.errors) ? validation.errors : [];
    // A half-built screen often has declared fields that the next step
    // connects. Only show those suggestions on the resulting design.
    const warnings: unknown[] = !running && Array.isArray(validation?.warnings) ? validation.warnings : [];
    if (!errors.length && !warnings.length) return null;

    const groups = groupIssues([...errors, ...warnings], t);
    const n = errors.length;

    return (
        <div className="max-h-[22dvh] shrink-0 overflow-y-auto overscroll-contain border-t border-[var(--border-default)] bg-[color-mix(in_srgb,var(--ui-warning)_6%,transparent)] px-3 py-2">
            {n > 0 && <NoticeHeader n={n} running={running} onFixAll={onFixAll} disabled={disabled} />}
            <ul className="mt-1 flex flex-col gap-0.5">
                {groups.map((g, i) => (
                    <IssueRow key={i} g={g} running={running} onFix={onFix} disabled={disabled} />
                ))}
            </ul>
        </div>
    );
}
