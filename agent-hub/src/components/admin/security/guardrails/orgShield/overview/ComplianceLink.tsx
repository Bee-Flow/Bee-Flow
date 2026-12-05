import { ArrowUpRight, CircleCheck, Scale, TriangleAlert } from 'lucide-react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { useLocaleFormat, localeFormat } from '@/hooks/useLocaleFormat';

/**
 * "Linked to Compliance" — the two framework checks this document drives.
 *
 * Saving the shield emits `DLP_CONFIG_CHANGED`, which re-runs the GDPR Art. 32
 * check and the ISO A.8.11/A.8.12 check straight away instead of waiting for
 * the six-hourly sweep. The Compliance Center's own fix text points back
 * here, so the link exists in both directions.
 *
 * Deliberately NOT a live fetch. The Compliance Hub is separately licensed,
 * and an Overview that blocks on it (or shows an error box on a plan without
 * it) would be worse than one that states the relationship and links out. The
 * pass/attention state comes from the shield state itself, which is the same
 * input those checks read.
 */

/**
 * "28 Sep 2026, 15:48" in the language on screen (useLocaleFormat: British
 * English or Dutch, never the browser's US default); the raw value if it does
 * not parse.
 */
export function formatChanged(updatedAt: string | number, appLocale: string | null = null): string {
    return localeFormat(appLocale).dateTime(updatedAt) || String(updatedAt);
}

interface Props {
    f: { enabled: boolean; piiCategories?: string[] };
    updatedAt?: string | number | null;
    updatedBy?: string | null;
    onOpen?: () => void;
    t: TranslateFn;
}

export default function ComplianceLink({ f, updatedAt, updatedBy, onOpen, t }: Props) {
    const fmt = useLocaleFormat();
    // Mirrors what the Art. 32 "Data Loss Prevention active" check asks: is
    // the shield on, and is it actually looking for anything?
    const dlpFullyActive = !!f.enabled && (f.piiCategories?.length || 0) > 0;
    const rows = [
        {
            id: 'gdpr',
            ok: dlpFullyActive,
            label: dlpFullyActive
                ? t('admin.shield_compliance_dlp_ok', 'Data-loss prevention active')
                : t('admin.shield_compliance_dlp_partial', 'Data-loss prevention only partly active'),
            ref: 'GDPR Art. 32',
        },
        // Logging runs whether or not content scanning does — the minimal
        // egress row is always written.
        { id: 'iso', ok: true, label: t('admin.shield_compliance_logging', 'Logging & monitoring'), ref: 'ISO A.8.11 / A.8.12' },
    ];

    return (
        <section
            aria-labelledby="org-shield-compliance"
            className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-surface)] border border-[var(--ui-border)] p-4 flex flex-col gap-2"
        >
            <div className="flex items-center gap-2">
                <Scale className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <h4 id="org-shield-compliance" className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    {t('shield_overview.compliance_title', 'Linked to Compliance')}
                </h4>
            </div>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('shield_overview.compliance_desc', 'Saving here re-runs these checks in the Compliance Center.')}
            </p>

            {rows.map(row => {
                const Icon = row.ok ? CircleCheck : TriangleAlert;
                return (
                    <button
                        key={row.id}
                        type="button"
                        onClick={() => onOpen?.()}
                        className={cx('-mx-2 flex items-center gap-3 px-2 py-2 text-left rounded-[var(--ui-radius-md)] hover:bg-[var(--ui-bg-hover)]', FOCUS_RING)}
                    >
                        <Icon
                            className={cx('size-4 shrink-0', row.ok ? 'text-[var(--success-ink)]' : 'text-[var(--warning-ink)]')}
                            aria-hidden="true"
                        />
                        <span className="flex-1 min-w-0">
                            <span className={cx('block font-medium text-[var(--ui-text)] truncate', TEXT_MD)} title={row.label}>{row.label}</span>
                            <span className={cx('block text-[var(--ui-text-muted)] font-mono', TEXT_XS)}>{row.ref}</span>
                            {/* The state in words too, so it is not carried by the icon's colour alone. */}
                            <span className="sr-only">
                                {` · ${row.ok ? t('admin.shield_compliance_ok', 'in order') : t('admin.shield_compliance_attention', 'needs attention')}`}
                            </span>
                        </span>
                        <ArrowUpRight className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                    </button>
                );
            })}

            {/* Who last changed this policy. `updatedBy` is a user id on the
                document; the server does not hydrate it to a name, so the id
                is what we show rather than inventing one. */}
            {updatedAt && (
                <p className={cx('m-0 pt-2 text-[var(--ui-text-muted)] border-t border-[var(--ui-border)]', TEXT_XS)}>
                    {t('admin.shield_last_changed', 'Last changed {when}', { when: formatChanged(updatedAt, fmt.locale) })}
                    {updatedBy ? ` · ${updatedBy}` : ''}
                </p>
            )}
        </section>
    );
}
