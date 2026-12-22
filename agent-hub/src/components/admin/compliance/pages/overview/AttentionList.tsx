import React, { useId, useState } from 'react';
import { ArrowUpRight, ChevronDown, CircleAlert } from 'lucide-react';
import { useTranslation, type TranslateParams } from '@/hooks/useTranslation';
import { toneOfCheckStatus, glyphOfCheckStatus } from '@/components/shared/statusTone';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { toneInkClass } from '../../shared/toneClasses';
import StatusPill from '../../shared/StatusPill';
import ArticleRef from '../../shared/ArticleRef';
import SeverityTag from '../../shared/SeverityTag';
import VerificationChip, { VERIFICATION_KINDS } from '../../shared/VerificationChip';
import { complianceActionPath, resolveTarget } from '../../data/actions';
import type { FrameworkTag } from '../framework/checkSort';

/** The action an attention item offers: an auto-fix, or a link to the fix. */
export interface AttentionAction {
    type: string;
    label?: string | null;
    label_key?: string | null;
    count?: number | null;
    target?: string;
}

/** What the row draws beside its title. */
export interface AttentionMeta {
    related_check_ids?: string[];
    frameworks?: Array<FrameworkTag | null> | null;
    severity?: string | null;
    verification?: string | null;
    detail?: string | null;
    subject_count?: number | null;
    link?: string;
}

/** One row of GET /attention. */
export interface AttentionItem {
    id: string;
    code?: string;
    check_id?: string;
    title?: string;
    titleKey?: string | null;
    status: string;
    severity?: string | null;
    action?: AttentionAction | null;
    meta?: AttentionMeta | null;
}

/**
 * AttentionList — the "Needs attention" card on the Overview (artboard 1a,
 * PLAN-FRONTEND C6).
 *
 *   attention   GET /attention body | null  → { items, total, complete }
 *   items       attention.items | null (null = not loaded / failed → one tertiary line, never an empty list)
 *   failed      the read failed (renders the same line)
 *   onAutoFix(checkId)   core.autoFix — called only after the inline confirm step
 *   autoFixingId         core.autoFixingId
 *   navigate(sectionId, subId?, tab?) / onNavigate(path)   hub callbacks; an action path outside the hub goes to onNavigate
 *   limit                rows shown before "Show all {n}" (default 5)
 *
 * The whole to-do list lives here: the first `limit` rows, then ONE toggle
 * that expands the rest inline, each row with its own action. A link that
 * opened the first item's framework used to stand in for "all" and never
 * listed the items of the other frameworks together. Rows the server did not
 * send (`total` beyond `items`, the request is capped at 50) are named in one
 * line at the end, never silently dropped.
 */
interface AttentionListProps {
    attention?: { total?: number | null } | null;
    items?: AttentionItem[] | null;
    failed?: boolean;
    onAutoFix?: (checkId: string | undefined) => void;
    autoFixingId?: string | null;
    navigate?: (sectionId: string, subId?: string, tab?: string) => void;
    onNavigate?: (path: string) => void;
    limit?: number;
    className?: string;
    testId?: string;
}

export default function AttentionList({
    attention = null, items = null, failed = false, onAutoFix, autoFixingId = null,
    navigate, onNavigate, limit = 5, className = '', testId = 'attention-list',
}: AttentionListProps) {
    const { t } = useTranslation();
    const [confirmId, setConfirmId] = useState<string | null>(null);
    const [expanded, setExpanded] = useState(false);
    const listId = useId();

    const all = Array.isArray(items) ? items : null;
    const canExpand = !!all && all.length > limit;
    const list = all ? (expanded || !canExpand ? all : all.slice(0, limit)) : null;
    const total = attention?.total ?? (all ? all.length : null);
    const elsewhere = all && typeof total === 'number' ? Math.max(0, total - all.length) : 0;

    const runAction = (item: AttentionItem) => {
        const action = item.action;
        if (!action) return;
        if (action.type === 'auto_fix') {
            if (confirmId !== item.id) { setConfirmId(item.id); return; }
            setConfirmId(null);
            onAutoFix?.(item.code ?? item.check_id);
            return;
        }
        const path = complianceActionPath(action);
        if (!path) return;
        const target = resolveTarget(path);
        if (target) navigate?.(target.section, target.id, target.tab);
        else onNavigate?.(path);
    };

    return (
        <section
            className={cx('flex flex-col rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4', className)}
            data-testid={testId}
            aria-label={t('compliance.ovw_attention_title', 'Needs attention')}
        >
            <header className="flex flex-wrap items-center gap-2">
                <CircleAlert className={cx('size-4 shrink-0', toneInkClass('warning'))} aria-hidden />
                <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('compliance.ovw_attention_title', 'Needs attention')}</h3>
                {total != null && total > 0 ? <StatusPill tone="warning" testId={`${testId}-count`}>{total}</StatusPill> : null}
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('compliance.ovw_attention_order', 'failing first, then by severity')}</span>
            </header>

            {list === null ? (
                // Before the first response the list is null with failed:false —
                // saying "could not read" there tells the DPO the card is broken
                // on every first paint. Its two siblings in this column already
                // split the two states; this one now does too.
                <p className={cx('m-0 mt-3 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-unavailable`}>
                    {failed
                        ? t('compliance.ovw_unavailable', 'Could not read the attention list right now.')
                        : t('compliance.ovw_attention_loading', 'Reading what needs attention…')}
                </p>
            ) : list.length === 0 ? (
                <p className={cx('m-0 mt-3 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-empty`}>
                    {t('compliance.ovw_attention_empty', 'Nothing needs attention — every check passes or is not applicable.')}
                </p>
            ) : (
                <ul id={listId} className="m-0 mt-2 list-none p-0" data-testid={`${testId}-rows`}>
                    {list.map(item => (
                        <AttentionRow
                            key={item.id}
                            item={item}
                            confirming={confirmId === item.id}
                            busy={autoFixingId != null && autoFixingId === (item.code ?? item.check_id)}
                            onAction={() => runAction(item)}
                            onOpenSubject={item.meta?.link && onNavigate
                                ? () => { const p = complianceActionPath({ type: 'navigate', target: item.meta?.link }); if (p) onNavigate(p); }
                                : null}
                            onCancel={() => setConfirmId(null)}
                            t={t}
                            testId={`${testId}-row`}
                        />
                    ))}
                </ul>
            )}

            {list && list.length > 0 && (canExpand || elsewhere > 0) ? (
                <footer className={cx('mt-1 flex flex-col items-start gap-1 border-t border-[var(--ui-border)] pt-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {elsewhere > 0 && (expanded || !canExpand) ? (
                        <p className="m-0" data-testid={`${testId}-elsewhere`}>
                            {t('compliance.ovw_more_elsewhere', '{n} more on the framework pages', { n: elsewhere })}
                        </p>
                    ) : null}
                    {canExpand ? (
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setExpanded(v => !v)}
                            aria-expanded={expanded}
                            aria-controls={listId}
                            className="-mx-3"
                            data-testid={`${testId}-toggle`}
                        >
                            {expanded
                                ? t('compliance.ovw_show_fewer', 'Show fewer')
                                : t('compliance.ovw_show_all', 'Show all {n}', { n: all.length })}
                            <ChevronDown aria-hidden className={cx('size-4 transition-transform', expanded && 'rotate-180')} />
                        </Button>
                    ) : null}
                </footer>
            ) : null}
        </section>
    );
}

const ACTION_FALLBACK: Readonly<Partial<Record<string, string>>> = Object.freeze({
    auto_fix: 'Auto-fix',
    open_fix: 'Open fix',
    navigate: 'Open',
});

export function actionLabel(action: AttentionAction | null | undefined, t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string) {
    if (!action) return null;
    if (action.label) return action.label;
    const fallback = ACTION_FALLBACK[action.type] || ACTION_FALLBACK.navigate;
    const base = action.label_key ? t(action.label_key, fallback) : t(`compliance.ovw_act_${action.type in ACTION_FALLBACK ? action.type : 'navigate'}`, fallback);
    if (action.type === 'auto_fix' && (action.count ?? 0) > 0) return t('compliance.ovw_act_auto_fix_n', '{label} · {n}', { label: base, n: action.count });
    return base;
}

interface AttentionRowProps {
    item: AttentionItem;
    confirming: boolean;
    busy: boolean;
    onAction: () => void;
    onOpenSubject: (() => void) | null;
    onCancel: () => void;
    t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string;
    testId: string;
}

function AttentionRow({ item, confirming, busy, onAction, onOpenSubject, onCancel, t, testId }: AttentionRowProps) {
    const tone = toneOfCheckStatus(item.status);
    const Glyph = glyphOfCheckStatus(item.status);
    const refs = Array.isArray(item.meta?.frameworks) ? item.meta.frameworks : [];
    const severity = item.meta?.severity || item.severity;
    const verification = item.meta?.verification;
    const detail = item.meta?.detail;
    // A per-source check collapses into one item; it says how many subjects.
    const affected = Number(item.meta?.subject_count) > 1 ? Number(item.meta?.subject_count) : null;
    const label = actionLabel(item.action, t);
    const showSeverity = (item.status === 'fail' || item.status === 'warn') && !!severity;
    // Separators sit BETWEEN the parts that exist: a register item has no
    // verification kind and an item may have no refs, so a fixed sequence of
    // dots left leading, trailing and double '·' behind.
    const parts = [
        refs.length ? <ArticleRef key="refs" refs={refs} max={2} /> : null,
        showSeverity ? <SeverityTag key="severity" severity={severity} tone="neutral" /> : null,
        !!verification && VERIFICATION_KINDS.includes(verification) ? <VerificationChip key="verification" verification={verification} minimal /> : null,
        affected ? <span key="affected" data-testid={`${testId}-affected`}>{t('compliance.attention_subjects', '{n} affected', { n: affected })}</span> : null,
    ].filter(Boolean) as React.JSX.Element[];

    return (
        <li className="grid grid-cols-[18px_1fr_auto] items-start gap-2.5 border-t border-[var(--ui-border)] py-2.5 first:border-t-0" data-testid={testId} data-status={item.status} data-id={item.id}>
            {React.createElement(Glyph, { className: cx('mt-0.5 size-4', toneInkClass(tone)), 'aria-hidden': true })}
            <div className="min-w-0">
                <div className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{item.titleKey ? t(item.titleKey, item.title) : item.title}</div>
                {parts.length ? (
                    <div className={cx('mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[var(--ui-text-muted)]', TEXT_XS)} data-testid={`${testId}-meta`}>
                        {parts.map((part, i) => (
                            <React.Fragment key={part.key}>{i > 0 ? <Dot /> : null}{part}</React.Fragment>
                        ))}
                    </div>
                ) : null}
                {detail || onOpenSubject ? (
                    <div className={cx('mt-0.5 flex flex-wrap items-baseline gap-x-2 text-[var(--ui-text-muted)]', TEXT_XS)} data-testid={`${testId}-detail`}>
                        {detail ? <span className="min-w-0">{detail}</span> : null}
                        {onOpenSubject ? (
                            <button type="button" onClick={onOpenSubject} className={cx('inline-flex items-center gap-0.5 rounded-[var(--ui-radius-sm)] font-medium text-[var(--ui-text)] hover:underline', FOCUS_RING)} data-testid={`${testId}-open-subject`}>
                                {t('compliance.attention_open_subject', 'Open')} <ArrowUpRight className="size-3" aria-hidden />
                            </button>
                        ) : null}
                    </div>
                ) : null}
            </div>
            {label ? (
                confirming ? (
                    <div className="flex items-center gap-1.5 self-center" data-testid={`${testId}-confirm`}>
                        <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('compliance.ovw_autofix_confirm', 'Apply the fix?')}</span>
                        <Button variant="primary" size="sm" onClick={onAction} data-testid={`${testId}-confirm-yes`}>
                            {t('common.confirm', 'Confirm')}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={onCancel} data-testid={`${testId}-confirm-no`}>
                            {t('common.cancel', 'Cancel')}
                        </Button>
                    </div>
                ) : (
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={onAction}
                        busy={busy}
                        className="self-center"
                        data-testid={`${testId}-action`}
                        data-action={item.action?.type}
                    >
                        {label}
                    </Button>
                )
            ) : <span />}
        </li>
    );
}

function Dot() {
    return <span aria-hidden className="text-[var(--ui-text-subtle)]">·</span>;
}
