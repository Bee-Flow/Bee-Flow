import { Eye, EyeOff, ShieldAlert } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { localeFormat } from '@/hooks/useLocaleFormat';
import { Button } from '@/ui/Button';
import { AlertBanner } from '../kit';
import { NOTE_BOX, NOTE_DETAIL as DETAIL, NOTE_ICON as ICON, NOTE_TITLE as TITLE } from '../kitClasses';
import type { PeopleTableProps } from './PeopleTable';

const BOX = `mb-3 ${NOTE_BOX}`;

type BannerProps = Pick<PeopleTableProps, 'view' | 'revealed' | 'auditFailed' | 'revealedAt' | 'scopeLabel' | 'onReveal' | 'onHide' | 'loading'>;

/** The reveal's moment in the app's language (`locale`: resolvedLocale), not the browser's. */
function fTime(ms: number | null, locale: string | null | undefined): string {
    if (!ms) return '';
    return localeFormat(locale).dateTime(ms);
}

/**
 * The privacy state of the people table, above it: names hidden (with the
 * one-click reveal), names shown (what the audit log recorded, and the way
 * back), or the reveal refused because the audit log could not record it.
 */
export function PeopleBanner({ view, revealed, auditFailed, revealedAt, scopeLabel, onReveal, onHide, loading }: BannerProps) {
    const { t, resolvedLocale } = useTranslation();
    if (auditFailed) {
        return (
            <div className="mb-3">
                <AlertBanner severity="red" icon={ShieldAlert}
                    title={t('adoption.people_audit_failed_title', 'Names not revealed')}
                    message={t('adoption.people_audit_failed', 'The access audit log could not record the reveal, so nothing is shown. Try again later.')}
                    ctaLabel={t('adoption.people_back', 'Back to pseudonyms')} onCta={onHide} />
            </div>
        );
    }
    if (revealed && view?.reveal) {
        return (
            <div className={BOX} role="status">
                <Eye className={ICON} strokeWidth={1.75} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                    <p className={TITLE}>{t('adoption.people_revealed_title', 'Names shown · recorded in the access audit log')}</p>
                    <p className={DETAIL}>
                        {t('adoption.people_revealed_detail', 'Entry “usage_adoption_people_revealed” · you · {time} · {scope}. Names stay visible until you leave this page.', { time: fTime(revealedAt, resolvedLocale), scope: scopeLabel })}
                    </p>
                </div>
                <Button variant="secondary" size="sm" icon={EyeOff} onClick={onHide}>{t('adoption.people_hide', 'Hide names')}</Button>
            </div>
        );
    }
    return (
        <div className={BOX}>
            <EyeOff className={ICON} strokeWidth={1.75} aria-hidden="true" />
            <div className="min-w-0 flex-1">
                <p className={TITLE}>{t('adoption.people_hidden_title', 'Names are hidden')}</p>
                <p className={DETAIL}>
                    {t('adoption.people_hidden_detail', 'Each row is a stable pseudonym. Revealing names is recorded in the access audit log with your name, the time and the filter in use.')}
                </p>
            </div>
            <Button variant="secondary" size="sm" icon={Eye} onClick={onReveal} disabled={revealed && loading}>
                {revealed && loading ? t('adoption.people_revealing', 'Revealing…') : t('adoption.people_reveal', 'Reveal names')}
            </Button>
        </div>
    );
}
