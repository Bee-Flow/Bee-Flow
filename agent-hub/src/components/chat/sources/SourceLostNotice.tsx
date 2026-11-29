/**
 * The notice in the conversation at the point where a file stopped being
 * usable, with the way back: add it again.
 */
import { Upload } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { CHAT_COLUMN } from '../chatColumn';

export interface SourceLostNoticeProps {
    names: readonly string[];
    /** Opens the composer's file picker; no button without it (a read-only chat). */
    onAddAgain?: (() => void) | null;
}

export default function SourceLostNotice({ names, onAddAgain = null }: SourceLostNoticeProps) {
    const { t } = useTranslation();
    if (names.length === 0) return null;
    const message = names.length === 1
        ? t('chat_state.lost_one', '{name} can no longer be used in this chat.', { name: names[0] })
        : t('chat_state.lost_many', '{names} can no longer be used in this chat.', { names: names.join(', ') });
    return (
        <div className={`mx-auto w-full ${CHAT_COLUMN} overflow-hidden rounded-[var(--ui-radius-md)]`} data-testid="source-lost-notice">
            <Banner
                tone="warning"
                message={message}
                action={onAddAgain ? <Button size="sm" icon={Upload} onClick={onAddAgain}>{t('chat_state.add_again', 'Add again')}</Button> : undefined}
            />
        </div>
    );
}
