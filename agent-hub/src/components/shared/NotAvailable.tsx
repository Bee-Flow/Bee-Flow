import { Lock } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import EmptyState from './EmptyState';

interface NotAvailableProps {
    /** The page's own name, as the menu shows it ("Meetings", "Apps"). */
    feature: string;
    /** Where "Back to chat" goes; no button without it. */
    onBack?: () => void;
}

/**
 * A page the person reached (a link, a bookmark) but that is not switched on
 * for them: what it is, who can change that, and the way back. Never a bare
 * "Access Denied", which reads as an error or as being caught doing something.
 */
export default function NotAvailable({ feature, onBack }: NotAvailableProps) {
    const { t } = useTranslation();
    return (
        <div role="status" className="h-full">
            <EmptyState
                icon={<Lock className="w-10 h-10" aria-hidden="true" />}
                title={<h2 className="m-0 text-lg font-semibold">{t('shell_nav.not_available_title', '{feature} is not available to you', { feature })}</h2>}
                description={t('shell_nav.not_available_body', 'Your organisation has not switched this on for you. Ask your administrator if you need it.')}
                action={onBack ? { label: t('shell_nav.back_to_chat', 'Back to chat'), onClick: onBack } : undefined}
            />
        </div>
    );
}
