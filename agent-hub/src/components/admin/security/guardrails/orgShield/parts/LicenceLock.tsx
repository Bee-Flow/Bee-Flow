import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';

interface LicenceLockProps {
    children?: ReactNode;
    upgradeUrl?: string | null;
    t: TranslateFn;
}

/**
 * "This is an Enterprise feature" + the upgrade link.
 *
 * There were five near-identical copies of this sentence on the page, each
 * with its own emoji, its own wrapper and its own fallback URL. One component
 * so a change to the wording or the link lands everywhere at once.
 */
function LicenceLock({ children, upgradeUrl, t }: LicenceLockProps) {
    return (
        <p className={cx('m-0 flex items-start gap-1.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
            <Lock className="size-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
                {children}{' '}
                <a
                    href={upgradeUrl || 'https://beeflow.nl/pricing'}
                    target="_blank"
                    rel="noreferrer"
                    className={cx('rounded-[var(--ui-radius-sm)] text-[var(--ui-accent-ink)] underline underline-offset-2', FOCUS_RING)}
                >
                    {t('license.upgrade_at_beeflow', 'Upgrade at beeflow.nl')}
                </a>
            </span>
        </p>
    );
}

export default LicenceLock;
