import { Ban, Eye, OctagonAlert, ShieldCheck, UserCheck, Users } from 'lucide-react';
import { Fragment } from 'react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { isGuardDown, type GuardStatus, type OverviewFields } from './types';

/**
 * "What your people see" — the org-wide choices that every member meets in a
 * chat, rendered as that chat: the action (placeholders or stopped), the
 * reveal panel ("Show what was sent") and, when it is on, the last check.
 *
 * A preview, not an illustration: every line follows the form as edited,
 * unsaved edits included. Flip the action and the sentence changes; switch
 * the reveal panel off and its line disappears.
 *
 * The sample is fictional and hard-coded on purpose — it must never be a real
 * message from this organisation, on a screen whose whole subject is that
 * real messages are not shown to people who should not see them.
 */

/** The placeholders of the fictional sentence, in the slots the translated sentence names. */
const SAMPLE_TOKENS_BY_SLOT: Readonly<Record<string, string>> = {
    '{email}': '[email_1]',
    '{name}': '[name_1]',
    '{iban}': '[iban_1]',
};

/** How many details the sample replaces — counted, so the heading cannot drift from the sentence. */
const SAMPLE_TOKENS = Object.keys(SAMPLE_TOKENS_BY_SLOT).length;

/**
 * The fictional sentence in the reader's language, split so each placeholder
 * can be drawn as one. The translation keeps the slots ({email}, {name},
 * {iban}) wherever its grammar puts them.
 */
function sampleParts(t: TranslateFn): ReadonlyArray<{ text: string } | { token: string }> {
    const sentence = t('security_access.shield_preview_sample', 'Send the policy to {email} for {name}, IBAN {iban}.');
    const parts: Array<{ text: string } | { token: string }> = [];
    let rest = sentence;
    while (rest) {
        const next = Object.keys(SAMPLE_TOKENS_BY_SLOT)
            .map(slot => ({ slot, at: rest.indexOf(slot) }))
            .filter(hit => hit.at >= 0)
            .sort((x, y) => x.at - y.at)[0];
        if (!next) { parts.push({ text: rest }); break; }
        if (next.at > 0) parts.push({ text: rest.slice(0, next.at) });
        parts.push({ token: SAMPLE_TOKENS_BY_SLOT[next.slot] });
        rest = rest.slice(next.at + next.slot.length);
    }
    return parts;
}

/** A placeholder as the chat draws it: a quiet theme chip. */
function Placeholder({ children }: { children: string }) {
    return (
        <span className={cx('px-1 py-px rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text)] font-semibold whitespace-nowrap', TEXT_XS)} data-testid="shield-preview-placeholder">
            {children}
        </span>
    );
}

function ChatPreview({ tokenising, transparency, t }: { tokenising: boolean; transparency: boolean; t: TranslateFn }) {
    return (
        <div className="rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-3 flex flex-col gap-2">
            {tokenising ? (
                <p className={cx('m-0 flex items-center gap-1.5 flex-wrap', TEXT_XS)}>
                    <ShieldCheck className="size-3.5 text-[var(--success-ink)]" aria-hidden="true" />
                    <span className="font-semibold text-[var(--success-ink)]">
                        {t('shield_overview.preview_replaced', '{n} details replaced', { n: SAMPLE_TOKENS })}
                    </span>
                    <span className="text-[var(--ui-text-muted)]">{t('shield_overview.preview_replaced_tail', 'before this went to the AI')}</span>
                </p>
            ) : (
                <p className={cx('m-0 flex items-center gap-1.5 font-semibold text-[var(--error-ink)]', TEXT_XS)}>
                    <Ban className="size-3.5" aria-hidden="true" />
                    {t('privacy.action_blocked', 'Blocked')}
                </p>
            )}
            <p className={cx('m-0 px-3 py-2.5 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-surface)] text-[var(--ui-text)] leading-[22px]', TEXT_MD)}>
                {tokenising
                    ? sampleParts(t).map((part, i) => ('token' in part
                        ? <Placeholder key={i}>{part.token}</Placeholder>
                        : <Fragment key={i}>{part.text}</Fragment>))
                    : t('admin.shield_preview_blocked_body',
                        'The message never reaches the AI. The person is told it contained personal data and is asked to rewrite it.')}
            </p>
            {/* The reveal panel's audience, stated where the choice shows. */}
            {transparency && (
                <div className={cx('flex items-center justify-between gap-2 flex-wrap text-[var(--ui-text-muted)]', TEXT_XS)}>
                    <span className="inline-flex items-center gap-1">
                        <Eye className="size-3" aria-hidden="true" />
                        {t('shield_overview.preview_reveal', 'Click to reveal')}
                    </span>
                    <span className="text-[var(--warning-ink)]">{t('shield_overview.preview_audience', 'anyone in this conversation')}</span>
                </div>
            )}
        </div>
    );
}

/** The last check as the person meets it — only while it is on. Off is a review item now. */
function LastCheckPreview({ mode, t }: { mode: string; t: TranslateFn }) {
    let body: string;
    if (mode === 'auto_redact') body = t('admin.shield_preview_dlp_redact', 'Nobody is interrupted — findings are hidden and the message goes.');
    else if (mode === 'block') body = t('admin.shield_preview_dlp_block', 'The message is stopped before it reaches a model outside your organisation.');
    else body = t('admin.shield_preview_dlp_ask', 'On a model outside your organisation, the person is shown what was found and chooses.');
    return (
        <div className="rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] px-3 py-2.5 flex flex-col gap-1.5">
            <p className={cx('m-0 flex items-center gap-1.5 font-semibold text-[var(--ui-text)]', TEXT_SM)}>
                <UserCheck className="size-3.5" aria-hidden="true" />
                {t('dlp.review_title', 'Check this before it goes to the AI')}
            </p>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{body}</p>
            {mode === 'ask' && (
                <div className="flex gap-1.5 flex-wrap pt-0.5">
                    {[t('dlp.action_block', 'Block'), t('dlp.action_allow', 'Send anyway'), t('dlp.action_redact', 'Redact and send')].map(label => (
                        <span key={label} className={cx('font-medium px-2 py-0.5 rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] text-[var(--ui-text-muted)]', TEXT_XS)}>
                            {label}
                        </span>
                    ))}
                </div>
            )}
        </div>
    );
}

interface Props {
    f: Pick<OverviewFields, 'piiAction' | 'showRawPayload' | 'dlpEnabled' | 'dlpMode'>;
    guard: GuardStatus | null;
    t: TranslateFn;
}

export default function WhatPeopleSee({ f, guard, t }: Props) {
    const tokenising = f.piiAction === 'tokenize';
    const transparency = tokenising && !!f.showRawPayload;
    const dlpMode = f.dlpEnabled ? (f.dlpMode || 'ask') : null;
    return (
        <section
            aria-labelledby="org-shield-people-see"
            className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-surface)] border border-[var(--ui-border)] p-4 flex flex-col gap-3"
        >
            <div className="flex items-center gap-2">
                <Users className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <h4 id="org-shield-people-see" className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    {t('admin.shield_preview_title', 'What your people see')}
                </h4>
            </div>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('shield_overview.preview_desc', 'How a chat looks with your current settings.')}
            </p>
            <ChatPreview tokenising={tokenising} transparency={transparency} t={t} />
            {dlpMode && <LastCheckPreview mode={dlpMode} t={t} />}
            {/* The claim rule, at the one moment it is load-bearing: while the
                scanner is down the chat must NOT say "protected". */}
            {isGuardDown(guard) && (
                <div className="flex gap-2 items-start rounded-[var(--ui-radius-md)] bg-[var(--ui-danger-soft)] px-3 py-2">
                    <OctagonAlert className="size-4 shrink-0 mt-0.5 text-[var(--error-ink)]" aria-hidden="true" />
                    <p className={cx('m-0 text-[var(--ui-text)]', TEXT_SM)}>
                        {t('admin.shield_preview_guard_down',
                            'While the detection service is down the chat says the protection is temporarily unavailable and the message is not sent. It never says “protected”.')}
                    </p>
                </div>
            )}
        </section>
    );
}
