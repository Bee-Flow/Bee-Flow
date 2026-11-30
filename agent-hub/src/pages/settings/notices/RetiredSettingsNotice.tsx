import { useState } from 'react';
import { apiRequest } from '@/api/typedRequest';
import { useTranslation } from '@/hooks/useTranslation';
import { Toast } from '@/ui/Toast';
import { logger } from '@/utils/logger';
import { scopedKey } from '@/utils/scopedStorage';

/** The parts of the signed-in person this notice reads (from /auth/user). */
export interface RetiredSettingsUser {
    id?: string;
    /** Simple Mode was on when it was retired (the stored value is kept, read by nothing else). */
    retiredSimpleMode?: boolean;
    retiredSettingsNoticeSeen?: boolean;
}

/** Did this member keep their sidebar chats per agent (the retired chat-history setting)? */
function hadChatHistoryPerAgent(userId: string | undefined): boolean {
    if (!userId) return false;
    try {
        return localStorage.getItem(scopedKey(userId, 'chatHistoryMode')) === 'per-agent';
    } catch {
        return false;
    }
}

/**
 * Once, anywhere in the app: a member who had Simple Mode on, or kept their
 * sidebar chats per agent, is told those settings are gone and what they
 * have now. Dismissing it tells the server the notice was seen, so it does
 * not come back on another device. The stored choices themselves are kept.
 */
export function RetiredSettingsNotice({ user }: { user: RetiredSettingsUser | null | undefined }) {
    const { t } = useTranslation();
    const [hidden, setHidden] = useState(false);
    const simpleMode = !!user?.retiredSimpleMode;
    const perAgent = hadChatHistoryPerAgent(user?.id);
    if (hidden || !user || user.retiredSettingsNoticeSeen || (!simpleMode && !perAgent)) return null;

    const message = [
        simpleMode && t('member_settings.notice_simple_mode', 'Simple Mode is gone: the navigation is short for everyone now, and your organisation can hide places it does not use.'),
        perAgent && t('member_settings.notice_chat_history', 'The sidebar shows your recent chats; all your chats are in Chats.'),
    ].filter(Boolean).join(' ');

    const seen = () => {
        setHidden(true);
        apiRequest('POST /ai/user-settings', {
            init: { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ retiredSettingsNoticeSeen: true }) },
        }).catch((err: unknown) => { logger.debug('retired-settings notice: not saved, shown again next time', err); });
    };
    return <Toast message={message} onDismiss={seen} />;
}
