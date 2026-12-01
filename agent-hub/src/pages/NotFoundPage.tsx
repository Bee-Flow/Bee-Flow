import { Compass } from 'lucide-react';
import { MISSING_CHAT_PATH } from '@/authedApp/appRoutes';
import useTranslation from '@/hooks/useTranslation';
import { useLocation } from '@/router/history';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';

/** An address the app has no page for, or a chat that is gone: what happened, and the way home. */
export default function NotFoundPage({ onNavigate }: { onNavigate: (page: string) => void }) {
    const { t } = useTranslation();
    const chat = useLocation().pathname === MISSING_CHAT_PATH;
    const title = chat ? t('more_menu.not_found.chat_title', 'This chat no longer exists') : t('more_menu.not_found.title', 'This page does not exist');
    const message = chat
        ? t('more_menu.not_found.chat_text', 'It was deleted, or it is not yours to open. Your other chats are in the menu.')
        : t('more_menu.not_found.text', 'The address may be mistyped, or the page was moved or removed.');
    return (
        <div className="h-full overflow-y-auto bg-[var(--ui-bg-surface)]" data-testid="not-found-page">
            <h1 className="sr-only">{title}</h1>
            <EmptyState
                icon={Compass}
                title={title}
                message={message}
                action={<Button variant="primary" onClick={() => onNavigate('agents')} data-testid="not-found-home">{t('more_menu.not_found.home', 'Go to the start')}</Button>}
            />
        </div>
    );
}
