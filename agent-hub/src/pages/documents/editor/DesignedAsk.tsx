// "Ask Bee" beside a designed document or a presentation: the question, what
// Bee may change, and the answers so far. A change comes back as a proposal
// the reader reviews and applies (DocumentWorkspacePanel).

import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import { BeeStart } from './BeePanel';

type AskMode = 'design' | 'content' | 'applicability';

export interface DesignedAskProps {
    isDeck: boolean;
    busy: boolean;
    history: Array<{ role: string; content: string }>;
    /** Settles when the proposal is there (or failed: the panel says why). */
    onAsk: (message: string, mode: AskMode) => Promise<unknown>;
}

const FIELD = cx('w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 py-2 text-[var(--ui-text)]', TEXT_MD, FOCUS_RING);

export default function DesignedAsk({ isDeck, busy, history, onAsk }: DesignedAskProps) {
    const { t } = useTranslation();
    const [message, setMessage] = useState('');
    const [mode, setMode] = useState<AskMode>('content');
    const ask = (text: string) => {
        if (!text.trim()) return;
        void onAsk(text, mode).then((answered) => { if (answered) setMessage(''); });
    };
    const prompts = isDeck
        ? [t('documents_editor.bee.deck_shorter', 'Keep every slide to three points'), t('documents_editor.bee.deck_closing', 'Add a closing slide with the next steps')]
        : [t('documents_editor.bee.designed_shorter', 'Make the text shorter'), t('documents_editor.bee.designed_formal', 'Make the tone more formal')];
    return (
        <div className="flex flex-col gap-3" data-testid="designed-ask">
            {history.length === 0
                ? <BeeStart intro={t('documents_editor.bee.designed_start', 'Say what to change and Bee makes a proposal: you see it first and apply it yourself. Start with:')} prompts={prompts} onPick={ask} disabled={busy} />
                : (
                    <div className="flex flex-col gap-2" role="log" aria-label={t('documents_editor.bee.conversation', 'Conversation')}>
                        {history.map((m, i) => (
                            <p key={i} className={cx('m-0 whitespace-pre-wrap break-words rounded-[var(--ui-radius-lg)] px-3 py-2 text-[var(--ui-text)]', TEXT_MD, m.role === 'user' ? 'self-end bg-[var(--ui-bg-subtle)]' : 'self-start px-0')}>{m.content}</p>
                        ))}
                    </div>
                )}
            <textarea className={FIELD} rows={4} value={message} onChange={(e) => setMessage(e.target.value)}
                aria-label={t('documents_editor.bee.designed_label', 'What should Bee change?')}
                placeholder={t('documents_editor.bee.designed_label', 'What should Bee change?')} />
            <select className={FIELD} value={mode} onChange={(e) => setMode(e.target.value as AskMode)} aria-label={t('documents.workspace.assistant_mode', 'What Bee may change')}>
                <option value="content">{isDeck ? t('documents_editor.bee.mode_slides', 'Slides and text') : t('documents_editor.bee.mode_content', 'Text and layout')}</option>
                <option value="design">{isDeck ? t('documents.workspace.look_only', 'Look only') : t('documents.workspace.design_only', 'Design only')}</option>
                {!isDeck && <option value="applicability">{t('documents.workspace.suggest_applicable_sections', 'Suggest applicable sections')}</option>}
            </select>
            <Button variant="primary" busy={busy} disabled={!message.trim() || busy} onClick={() => ask(message)}>{t('documents_editor.bee.designed_send', 'Show me a proposal')}</Button>
        </div>
    );
}
