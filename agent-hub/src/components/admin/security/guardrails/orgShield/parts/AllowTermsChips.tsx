import { Eye, X } from 'lucide-react';
import React, { useId } from 'react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Switch } from '@/ui/fields';
import AddRow from './AddRow';
import RiskNote from './RiskNote';

/**
 * "Never hidden": the never-redact list, the mirror image of the org's own
 * kinds of data.
 *
 * ── Why this is the most dangerous control on the page ────────────────────
 * Everything else here makes the shield redact MORE. This one makes it redact
 * LESS, permanently. So the copy is not decoration: an admin has to be able
 * to predict exactly what a term will and will not exempt, or they will
 * allowlist "Shell" and quietly unredact a client called "Shell Advies BV".
 *
 * Matching is exact on the NORMALISED form (case, punctuation and whitespace
 * stripped) and never a substring; the card says so in those words. The
 * admin's own entries apply in every category, the shipped list only to
 * company names (server/core/dlp/allowTerms.js), and the card says that too.
 *
 * The card is neutral, as designed, so a one-line warning keeps the risk in
 * view. Not licence-gated: the server accepts these on every plan.
 */

/**
 * Size of the shipped list, `PUBLIC_ORGANISATIONS` in
 * server/core/dlp/publicOrgs.js. The API does not serve it, so it is kept
 * here like the other places that name it; change them together.
 */
const PUBLIC_ORGS_COUNT = 221;

/**
 * Mirror of `normaliseAllowValue` in server/core/dlp/allowTerms.js.
 *
 * Duplicated rather than imported because that module is CommonJS and
 * server-only. `orgShield.allowterms` tests the server side; the client test
 * uses the same fixtures so the two cannot drift unnoticed.
 */
export function normaliseAllowValue(value: unknown): string {
    return String(value || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

interface AllowTermsChipsProps {
    terms: string[];
    onChange: (terms: string[]) => void;
    publicOrgs: boolean;
    onChangePublicOrgs: (on: boolean) => void;
    readOnly: boolean;
    t: TranslateFn;
}

/** One line of the card: a label (and a sub-line) left, a figure right. */
function Row({ label, sub, figure, children }: { label: string; sub?: string; figure: React.ReactNode; children?: React.ReactNode }) {
    return (
        <div className="flex items-center justify-between gap-3 py-2.5 border-t border-[var(--ui-border)]">
            <div className="min-w-0">
                <div className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{label}</div>
                {sub && <div className={cx('text-[var(--ui-text-subtle)]', TEXT_SM)}>{sub}</div>}
            </div>
            <div className="flex items-center gap-3 shrink-0">
                <span className={cx('font-semibold tabular-nums text-[var(--ui-text)]', TEXT_MD)}>{figure}</span>
                {children}
            </div>
        </div>
    );
}

function Chips({ terms, readOnly, onRemove, t }: { terms: string[]; readOnly: boolean; onRemove: (i: number) => void; t: TranslateFn }) {
    return (
        <ul className="flex flex-wrap gap-1.5 list-none p-0 m-0 pb-1">
            {terms.map((term, i) => (
                <li key={`${term}-${i}`}>
                    <span className={cx('inline-flex items-center gap-1 pl-2 pr-0.5 py-0.5 rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text)]', TEXT_XS)}>
                        {term}
                        {!readOnly && (
                            <IconButton
                                icon={X}
                                size="sm"
                                onClick={() => onRemove(i)}
                                label={t('admin.shield_allow_remove', 'Remove {term}', { term })}
                            />
                        )}
                    </span>
                </li>
            ))}
        </ul>
    );
}

function AllowTermsChips({ terms: rawTerms, onChange, publicOrgs: rawPublic, onChangePublicOrgs, readOnly, t }: AllowTermsChipsProps) {
    const titleId = useId();
    const terms = rawTerms || [];
    const publicOrgs = rawPublic !== false;
    const add = (raw: string) => {
        const key = normaliseAllowValue(raw);
        if (!key) return t('admin.shield_allow_err_empty', 'Enter a name or word.');
        if (raw.length > 120) return t('admin.shield_allow_err_long', 'Keep it under 120 characters.');
        // Without this, adding "Coca-Cola" when "coca cola" is already listed
        // is a silent no-op the admin has no way to see.
        if (terms.some(existing => normaliseAllowValue(existing) === key)) {
            return t('admin.shield_allow_err_duplicate', 'That one is already on the list (upper and lower case, spaces and punctuation do not matter).');
        }
        onChange([...terms, raw]);
        return null;
    };
    const publicTitle = t('admin.shield_allow_public_title', 'Always allow well-known companies');

    return (
        <section
            aria-labelledby={titleId}
            className="flex flex-col gap-3 px-4 py-4 rounded-[var(--ui-radius-lg)] border bg-[var(--ui-bg-surface)] border-[var(--ui-border)]"
        >
            <h3 id={titleId} className={cx('m-0 flex items-center gap-2 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                <Eye className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                {t('admin.shield_posture_allowlist', 'Never hidden')}
            </h3>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('shield_data.never_desc', 'Left visible to the AI on purpose. Your own exceptions apply in every category; the well-known list applies to company names. Matches are exact: “Shell” does not cover “Shell Advies BV”.')}
            </p>
            <div>
                <Row
                    label={t('shield_data.never_public_label', 'Well-known companies')}
                    sub={t('shield_data.never_public_sub', 'Google, Microsoft, Shell … maintained by Bee Flow')}
                    figure={publicOrgs ? PUBLIC_ORGS_COUNT : <span className="font-normal text-[var(--ui-text-subtle)]">{t('shield_data.never_public_off', 'Off')}</span>}
                >
                    <Switch
                        checked={publicOrgs}
                        onChange={onChangePublicOrgs}
                        disabled={readOnly}
                        label={publicTitle}
                    />
                </Row>
                <Row label={t('shield_data.never_own_label', 'Your own exceptions')} figure={terms.length} />
                {terms.length > 0 && (
                    <Chips terms={terms} readOnly={readOnly} onRemove={i => onChange(terms.filter((_, idx) => idx !== i))} t={t} />
                )}
            </div>
            {!readOnly && (
                <AddRow
                    onAdd={add}
                    placeholder={t('shield_data.never_add_placeholder', 'Add a name that should stay visible')}
                    addLabel={t('admin.shield_allow_add', 'Add')}
                />
            )}
            <RiskNote tone="warning">
                {t('shield_data.never_warn', 'These reach the AI as written. Add only names that are not personal data.')}
            </RiskNote>
        </section>
    );
}

export default AllowTermsChips;
