import type React from 'react';
import { Send } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Checkbox, FIELD } from '@/ui/fields';
import { FOCUS_RING_INSET, TEXT_MD, TEXT_SM, TEXT_XS, cx } from '@/ui/cx';
import type { useSupportReplyComposer } from './useSupportInboxActions';

/** The reply box under the conversation, with the canned-response picker and the internal-note switch. */
export default function SupportReplyComposer({ composer }: { composer: ReturnType<typeof useSupportReplyComposer> }) {
    const { t } = useTranslation();
    const { reply, setReply, internalNote, setInternalNote, sending, cannedResponses, showCanned, setShowCanned, sendReply, insertCanned } = composer;
    return (
        <div className="relative border-t border-[var(--ui-border)] px-5 py-3">
            {showCanned && cannedResponses.length > 0 && (
                <div className="absolute bottom-full left-5 right-5 z-10 mb-1 max-h-56 overflow-y-auto rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-1 shadow-[var(--ui-shadow-float)]">
                    {cannedResponses.map(c => (
                        <button
                            key={c.id}
                            type="button"
                            onClick={() => insertCanned(c)}
                            className={cx('block w-full rounded-[var(--ui-radius-md)] px-3 py-2 text-left text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]', FOCUS_RING_INSET, TEXT_MD)}
                        >
                            <div className="flex items-center gap-2 font-medium">{c.title}{c.shortcut && <span className={cx('font-normal text-[var(--ui-text-subtle)]', TEXT_XS)}>{c.shortcut}</span>}</div>
                            <div className={cx('line-clamp-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{c.body}</div>
                        </button>
                    ))}
                </div>
            )}
            <textarea
                rows={3}
                value={reply}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setReply(e.target.value)}
                onKeyDown={(e: React.KeyboardEvent<HTMLTextAreaElement>) => {
                    // Open the canned picker when "/" is typed on an empty line.
                    if (e.key === '/' && !reply.trim()) setShowCanned(true);
                    if (e.key === 'Escape') setShowCanned(false);
                }}
                placeholder={internalNote ? t('support.inbox_composer_note_placeholder', 'Internal note (only visible to staff)…') : t('support.inbox_composer_reply_placeholder', 'Reply to the customer…  (type / for templates)')}
                className={cx(FIELD, 'h-auto w-full resize-y py-2')}
            />
            <div className="mt-2 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                    <label className={cx('flex cursor-pointer items-center gap-2 text-[var(--ui-text)]', TEXT_MD)}>
                        <Checkbox checked={internalNote} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setInternalNote(e.target.checked)} />
                        {t('support.support_inbox_internal_note_2', 'Internal note')}
                    </label>
                    {cannedResponses.length > 0 && (
                        <Button variant="ghost" size="sm" onClick={() => setShowCanned(v => !v)}>{t('support.support_inbox_templates', 'Templates')}</Button>
                    )}
                </div>
                <Button variant="primary" icon={Send} onClick={sendReply} disabled={sending || !reply.trim()}>
                    {sending ? t('support.inbox_composer_sending', 'Sending…') : (internalNote ? t('support.inbox_composer_save_note', 'Save note') : t('support.inbox_composer_send_reply', 'Send reply'))}
                </Button>
            </div>
        </div>
    );
}
