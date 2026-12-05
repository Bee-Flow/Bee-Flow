import { OctagonAlert } from 'lucide-react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

/**
 * The load failed, so every field would hold a constructor default, not this
 * org's configuration. Saying so, and rendering no form and no Save, is the
 * fix: the page used to show "shield off, no categories" indistinguishably
 * from a real answer, with Save live, and one click wrote that blank config
 * over the org's real one.
 */
function ShieldLoadError({ status, t }: { status: number; t: TranslateFn }) {
    return (
        <div className="p-6">
            <div
                role="alert"
                className="flex items-start gap-3 p-4 rounded-[var(--ui-radius-lg)] border border-[var(--ui-danger)] bg-[var(--ui-danger-soft)]"
            >
                <OctagonAlert className="size-5 shrink-0 text-[var(--error-ink)]" aria-hidden="true" />
                <div>
                    <span className={cx('font-semibold block text-[var(--error-ink)]', TEXT_MD)}>
                        {t('admin.shield_load_failed', 'Could not load these settings')}
                    </span>
                    <span className={cx('block mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {status === 403
                            ? t('admin.shield_load_failed_403', 'You do not have access to this organisation\'s privacy settings.')
                            : t('admin.shield_load_failed_desc', 'The current configuration could not be read, so nothing can be changed here safely. Saving is disabled — reload the page to try again.')}
                    </span>
                    <div className="flex gap-2 pt-3">
                        <Button size="sm" onClick={() => window.location.reload()}>
                            {t('admin.shield_reload', 'Reload')}
                        </Button>
                    </div>
                </div>
            </div>
        </div>
    );
}

export default ShieldLoadError;
