import { Eye, EyeOff, ShieldAlert } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { localeFormat } from '@/hooks/useLocaleFormat';
import { Button } from '@/ui/Button';
import { AlertBanner } from '../kit';
import { NOTE_BOX as BOX, NOTE_DETAIL as DETAIL, NOTE_ICON as ICON, NOTE_TITLE as TITLE } from '../kitClasses';

export interface QualityRevealBannerProps {
    /** The admin asked for names (the click is page-local and resets on leaving). */
    revealed: boolean;
    /** The server answered with names. */
    shown: boolean;
    /** The reveal was refused because the access audit log could not record it. */
    auditFailed: boolean;
    /** When the revealed answer arrived (epoch ms). */
    revealedAt: number | null;
    scopeLabel: string;
    loading: boolean;
    onReveal: () => void;
    onHide: () => void;
}

/** The reveal's moment in the app's language (`locale`: resolvedLocale), not the browser's. */
function fTime(ms: number | null, locale: string | null | undefined): string {
    if (!ms) return '';
    return localeFormat(locale).dateTime(ms);
}

/**
 * The privacy state of the Quality lists, above them, as the Adoption people
 * table shows it: names hidden (with the one-click reveal), names shown (what
 * the audit log recorded, and the way back), or the reveal refused because the
 * audit log could not record it.
 */
export function QualityRevealBanner({ revealed, shown, auditFailed, revealedAt, scopeLabel, loading, onReveal, onHide }: QualityRevealBannerProps) {
    const { t, resolvedLocale } = useTranslation();
    if (auditFailed) {
        return (
            <AlertBanner severity="red" icon={ShieldAlert}
                title={t('org.quality_people_audit_failed_title', 'Names not revealed')}
                message={t('org.quality_people_audit_failed', 'The access audit log could not record the reveal, so nothing is shown. Try again later.')}
                ctaLabel={t('org.quality_people_back', 'Back to pseudonyms')} onCta={onHide} />
        );
    }
    if (revealed && shown) {
        return (
            <div className={BOX} role="status">
                <Eye className={ICON} strokeWidth={1.75} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                    <p className={TITLE}>{t('org.quality_people_revealed_title', 'Names shown · recorded in the access audit log')}</p>
                    <p className={DETAIL}>
                        {t('org.quality_people_revealed_detail', 'Entry “usage_quality_people_revealed” · you · {time} · {scope}. Names stay visible until you leave this page.', { time: fTime(revealedAt, resolvedLocale), scope: scopeLabel })}
                    </p>
                </div>
                <Button variant="secondary" size="sm" icon={EyeOff} onClick={onHide}>{t('org.quality_people_hide', 'Hide names')}</Button>
            </div>
        );
    }
    return (
        <div className={BOX}>
            <EyeOff className={ICON} strokeWidth={1.75} aria-hidden="true" />
            <div className="min-w-0 flex-1">
                <p className={TITLE}>{t('org.quality_people_hidden_title', 'Names are hidden')}</p>
                <p className={DETAIL}>
                    {t('org.quality_people_hidden_detail', 'Each person is a stable pseudonym, the same one the Adoption tab uses. Revealing names is recorded in the access audit log with your name, the time and the period in use.')}
                </p>
            </div>
            <Button variant="secondary" size="sm" icon={Eye} onClick={onReveal} disabled={revealed && loading}>
                {revealed && loading ? t('org.quality_people_revealing', 'Revealing…') : t('org.quality_people_reveal', 'Reveal names')}
            </Button>
        </div>
    );
}
