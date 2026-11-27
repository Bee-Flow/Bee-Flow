import { AlertTriangle, RotateCcw, Send, Shuffle } from 'lucide-react';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Menu } from '@/ui/Menu';
import { nOf } from '@/utils/plural';
import { TIER_META, tierI18nKey } from '../../licensing/tierMeta';

/**
 * A turn that ended in an error, in the member's words.
 *
 * The card says what happened ("Bee could not answer") and what to do next
 * ("Try again", "Report to my administrator"). The technical text the server
 * sent (a provider name, a status code, a JSON body) and the reference stay
 * behind a closed "Details" line: they are for the administrator, and a member
 * who reads "mistral API error 401" learns nothing except that something is
 * broken in a way they cannot judge.
 *
 * Account problems (a monthly limit, a suspended or cancelled subscription) are
 * already written for people by the server, so their text stays visible under
 * their own title; retrying them only fails again, so they offer the report.
 * A turn that stopped AFTER some of its actions ran says how far it got and
 * offers no "Try again": that would carry out those actions a second time.
 */
export type ChatErrorKind = 'service' | 'account' | 'afterActions';

const ACCOUNT_WORDS = ['limit', 'subscription', 'suspended', 'cancelled'];

/** Which card an error text gets. `afterActions` wins: the turn did part of its work. */
export function chatErrorKind(text: string, afterActions: boolean): ChatErrorKind {
    if (afterActions) return 'afterActions';
    return ACCOUNT_WORDS.some((w) => text.includes(w)) ? 'account' : 'service';
}

/**
 * The title of an account problem, per kind. The ternary picks the KEY, not the
 * sentence: a translation that only replaced the English could not keep these
 * apart. There is deliberately no "Chat" + "type" branch (BFSF-184): it matched
 * every relayed provider error and titled a prefill 400 "Chat Agent Limit
 * Reached".
 */
function accountTitle(text: string): { key: string; en: string } {
    if (text.includes('suspended')) return { key: 'chat.msg.err_sub_suspended', en: 'Subscription Suspended' };
    if (text.includes('cancelled')) return { key: 'chat.msg.err_sub_cancelled', en: 'Subscription Cancelled' };
    if (text.includes('message limit')) return { key: 'chat.msg.err_message_limit', en: 'Monthly Message Limit Reached' };
    if (text.includes('token limit')) return { key: 'chat.msg.err_token_limit', en: 'Monthly Token Limit Reached' };
    if (text.includes('cost limit')) return { key: 'chat.msg.err_cost_limit', en: 'Monthly Cost Limit Reached' };
    return { key: 'chat.msg.err_sub_limit', en: 'Subscription Limit Reached' };
}

/** A model tier a failed answer can be tried again on. */
interface RetryTierChoice { id: string; label: string }

/** The tiers the retry menu offers (the same ones as under an answer), in that order: Auto, and every one that has a model. */
const RETRY_KEYS = ['auto', 'fast', 'thinking', 'writer', 'pro'];
function retryTierChoices(modelTiers: Record<string, { modelId?: string }> | undefined, t: TranslateFn): RetryTierChoice[] {
    return RETRY_KEYS
        .filter(id => TIER_META[id] && (id === 'auto' || !!modelTiers?.[id]?.modelId))
        .map(id => ({ id, label: t(tierI18nKey(id), TIER_META[id].label) }));
}

/**
 * What the card's buttons do under one message: regenerate this answer, on
 * the same tier or on another one, and report it. Only an answer has them.
 */
export function errorCardActions(isAssistant: boolean, idx: number, onRetry: ((idx: number, tierKey?: string) => void) | undefined, onReport: () => void, modelTiers?: Record<string, { modelId?: string }>) {
    if (!isAssistant) return { onRetry: null, onReport: null, onRetryTier: null, modelTiers: undefined };
    return { onRetry: onRetry ? () => onRetry(idx) : null, onReport, onRetryTier: onRetry ? (tierKey: string) => onRetry(idx, tierKey) : null, modelTiers };
}

export interface ChatErrorCardProps {
    /** The error as the server sent it: shown as is for an account problem, behind "Details" otherwise. */
    text: string;
    afterActions: boolean;
    completedToolCount?: number;
    errorRef?: string | null;
    onRetry?: (() => void) | null;
    /** "Try with another model": regenerate on the tier chosen; offered when there is more than one. */
    onRetryTier?: ((tierKey: string) => void) | null;
    modelTiers?: Record<string, { modelId?: string }>;
    onReport?: (() => void) | null;
    t: TranslateFn;
}

function cardTitle(kind: ChatErrorKind, p: ChatErrorCardProps): string {
    if (kind === 'afterActions') {
        return nOf(p.t, 'chat.msg.stopped_after_actions', p.completedToolCount, 'Stopped after 1 action', 'Stopped after {count} actions');
    }
    if (kind === 'account') {
        const title = accountTitle(p.text);
        return p.t(title.key, title.en);
    }
    return p.t('trust_ui.chat_error.title', 'Bee could not answer');
}

function cardBody(kind: ChatErrorKind, p: ChatErrorCardProps): string {
    if (kind === 'account') return p.text;
    if (kind === 'afterActions') {
        return p.t('trust_ui.chat_error.after_actions_body', 'The steps above were carried out. Bee stopped before it could finish.');
    }
    return p.t('trust_ui.chat_error.service_body', 'Something went wrong on our side while Bee was answering. This is not caused by your question.');
}

/** "Try with another model", over the tiers that have a model; nothing while there is only one. */
function RetryOtherModel({ t, modelTiers, onRetryTier }: { t: TranslateFn; modelTiers?: Record<string, { modelId?: string }>; onRetryTier: (tierKey: string) => void }) {
    const tiers = retryTierChoices(modelTiers, t);
    if (tiers.length < 2) return null;
    return (
        <span data-testid="chat-error-retry-tier" className="contents">
            <Menu
                label={t('trust_ui.chat_error.try_other_model', 'Try with another model')}
                icon={Shuffle}
                button={{ variant: 'secondary', size: 'sm' }}
                items={tiers.map(({ id, label }) => ({ id, label, onSelect: () => onRetryTier(id) }))}
            />
        </span>
    );
}

const ACTION_BTN = 'inline-flex items-center gap-1.5 min-h-9 px-3 rounded-lg text-[13px] font-medium transition-colors '
    + 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]';

export default function ChatErrorCard(p: ChatErrorCardProps) {
    const { t, text, errorRef } = p;
    const kind = chatErrorKind(text, p.afterActions);
    // The technical text is only hidden when the visible body does not already say it.
    const technical = kind === 'account' ? '' : text;
    const ref = typeof errorRef === 'string' && errorRef ? errorRef : null;
    const showDetails = !!technical || !!ref;
    const tone = kind === 'account'
        ? 'border-[color-mix(in_srgb,var(--warning)_45%,transparent)] bg-[color-mix(in_srgb,var(--warning)_8%,var(--bg-primary))]'
        : 'border-[color-mix(in_srgb,var(--error)_40%,transparent)] bg-[color-mix(in_srgb,var(--error)_6%,var(--bg-primary))]';
    const iconTone = kind === 'account' ? 'text-[var(--warning-ink)]' : 'text-[var(--error-ink)]';
    return (
        <div role="alert" className={`not-prose rounded-xl border p-3.5 ${tone}`} data-testid="chat-error-card" data-kind={kind}>
            <div className="flex items-start gap-2.5">
                <AlertTriangle className={`w-4 h-4 mt-0.5 flex-shrink-0 ${iconTone}`} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[var(--text-primary)]">{cardTitle(kind, p)}</p>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--text-secondary)] break-words">{cardBody(kind, p)}</p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        {kind === 'service' && p.onRetry && (
                            <button
                                type="button"
                                onClick={p.onRetry}
                                className={`${ACTION_BTN} bg-[var(--accent-primary)] text-[var(--accent-primary-fg,#fff)] hover:bg-[var(--accent-primary-hover)]`}
                                data-testid="chat-error-retry"
                            >
                                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                                {t('trust_ui.chat_error.try_again', 'Try again')}
                            </button>
                        )}
                        {kind === 'service' && p.onRetryTier && <RetryOtherModel t={t} modelTiers={p.modelTiers} onRetryTier={p.onRetryTier} />}
                        {p.onReport && (
                            <button
                                type="button"
                                onClick={p.onReport}
                                className={`${ACTION_BTN} border border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]`}
                                data-testid="error-report-open"
                            >
                                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                                {t('trust_ui.chat_error.report', 'Report to my administrator')}
                            </button>
                        )}
                    </div>
                    {showDetails && (
                        <details className="mt-2.5 group" data-testid="chat-error-details">
                            <summary className="cursor-pointer select-none text-[12px] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] rounded focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]">
                                {t('trust_ui.chat_error.details', 'Details')}
                            </summary>
                            <div className="mt-1.5 space-y-1 text-[12px] text-[var(--text-tertiary)]">
                                {ref && <p title={ref}>{t('trust.reference', 'Reference: {ref}', { ref: ref.slice(0, 8) })}</p>}
                                {technical && <p className="font-mono break-all whitespace-pre-wrap">{technical}</p>}
                            </div>
                        </details>
                    )}
                </div>
            </div>
        </div>
    );
}
