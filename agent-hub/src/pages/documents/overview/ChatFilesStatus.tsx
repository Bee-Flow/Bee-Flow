// How the files from the person's chats are doing, above the list: a quiet line while they load, a one-line banner
// when they could not be read (with Try again; with Unlock when this session holds no encryption key), and at the
// end of the list the way to the files of older chats. The library rows stay whatever happens here.
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import EncryptionUnlock, { isKeyUnavailable } from '../library/EncryptionUnlock';
import type { ChatOverview } from './useChatOverview';

export function ChatFilesBanner({ chat }: { chat: ChatOverview }) {
    const { t } = useTranslation();
    const [unlocking, setUnlocking] = useState(false);
    const { chats } = chat;
    if (!chat.shown) return null;
    if (chats.loading) {
        return <p role="status" className={cx('m-0 px-2 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="chat-files-loading">{t('documents_overview.chats.loading', 'Loading the files from your chats…')}</p>;
    }
    if (!chats.error) return null;
    const locked = isKeyUnavailable(chats.error);
    return (
        <div role="alert" className={cx('flex flex-wrap items-center gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border-strong)] px-4 py-2.5 text-[var(--ui-text)]', TEXT_SM)} data-testid="chat-files-failed">
            <span className="min-w-0 flex-1">
                {locked ? t('documents_overview.chats.locked', 'Unlock to see the files from your chats.') : t('documents_overview.chats.failed', 'Your files from chats could not be loaded.')}
            </span>
            {locked
                ? <Button size="sm" variant="secondary" onClick={() => setUnlocking(true)}>{t('documents_overview.chats.unlock', 'Unlock')}</Button>
                : <Button size="sm" variant="secondary" onClick={chats.retry}>{t('documents.retry', 'Try again')}</Button>}
            <EncryptionUnlock open={unlocking} onClose={() => setUnlocking(false)} onUnlocked={() => { setUnlocking(false); chats.retry(); }} />
        </div>
    );
}

export function OlderChats({ chat }: { chat: ChatOverview }) {
    const { t } = useTranslation();
    if (!chat.shown || !chat.chats.more) return null;
    return (
        <div className="flex justify-center">
            <Button variant="ghost" size="sm" busy={chat.chats.loadingMore} onClick={chat.chats.loadOlder} data-testid="chat-files-older">
                {t('documents_overview.chats.older', 'Also show files from older chats')}
            </Button>
        </div>
    );
}
