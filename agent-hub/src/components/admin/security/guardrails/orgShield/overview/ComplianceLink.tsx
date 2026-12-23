import { Button } from '@/ui/Button';

import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { useLocaleFormat, localeFormat } from '@/hooks/useLocaleFormat';

/**
 * "28 Sep 2026, 15:48" in the language on screen (useLocaleFormat: British
 * English or Dutch, never the browser's US default); the raw value if it does
 * not parse.
 */
export function formatChanged(updatedAt: string | number, appLocale: string | null = null): string {
    return localeFormat(appLocale).dateTime(updatedAt) || String(updatedAt);
}

interface Props {
    updatedAt?: string | number | null;
    updatedBy?: string | null;
    onOpen?: () => void;
    t: TranslateFn;
}

export default function ComplianceLink({ updatedAt, updatedBy, onOpen, t }: Props) {
    const fmt = useLocaleFormat();
    // A draft cannot predict evidence, active frameworks or findings.
    // Only the hub may present a verdict. Do not fetch it for this panel.
    if (!onOpen && !updatedAt) return null;
    return (
        <section className={onOpen ? 'rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-surface)] border border-[var(--ui-border)] p-4 flex flex-col gap-2' : undefined}>
            {onOpen && (
                <>
                    <h4 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                        {t('shield_overview.compliance_title', 'Linked to Compliance')}
                    </h4>
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('privacy_compliance.link_explanation', 'Compliance checks use your saved policy and aggregate activity from the past 30 days. Open the latest results to see what needs attention.')}
                    </p>
                    <Button variant="secondary" className="self-start" onClick={onOpen}>
                        {t('privacy_compliance.open_results', 'View compliance results')}
                    </Button>
                </>
            )}
            {/* Who last changed this policy. `updatedBy` is a user id on the
                document; the server does not hydrate it to a name, so the id
                is what we show rather than inventing one. */}
            {updatedAt && (
                <p className={cx('m-0 text-[var(--ui-text-muted)] [overflow-wrap:anywhere]', onOpen && 'pt-2 border-t border-[var(--ui-border)]', TEXT_XS)}>
                    {t('admin.shield_last_changed', 'Last changed {when}', { when: formatChanged(updatedAt, fmt.locale) })}
                    {updatedBy ? ` · ${updatedBy}` : ''}
                </p>
            )}
        </section>
    );
}
