// The pieces around a message's body: the sender tile, the guardrail warning,
// the feedback form, and the privacy line and actions under a user message.
// Split out of MessageItem without a change in behaviour.
import { Bot, Pencil } from 'lucide-react';
import type { ClipboardEvent } from 'react';
import type { ChatMessage } from './messageTypes';
import PrivacyLine from './PrivacyLine';
import { findTurnTokenMap, messageTextOf, normaliseScanWarnings } from './privacyLine';
import { isImageAvatar, resolveAvatarSrc } from '@/utils/agentAvatar';
import { TokenisedBadge } from './jsChildren';
import FilePicturesBadge from '../filePictures/FilePicturesBadge';
import { turnFilePictureRows } from '@/hooks/useChatEngine/filePictureRows';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import useTranslation from '@/hooks/useTranslation';

type Translate = (key: string, fallback?: string | Record<string, unknown>, params?: Record<string, unknown>) => string;

/**
 * C9 — the assistant's sender tile. It sits BESIDE the answer, not above it:
 * it marks the left edge of the column the answer stands in and lets the text
 * itself run without a bubble.
 *
 * One tile, two fillings. When the turn carries its own agent (multi-agent:
 * `respondingAgentAvatar`) that is its face; otherwise the bot icon. Before
 * C9 that agent face sat in a second, smaller circle ABOVE the bubble — two
 * avatars for one speaker. The name does stay there, since a name is not an
 * avatar. User and tool messages get no tile: the bubble on the right and the
 * full-width card already say who is speaking. Neither does an answer of Bee
 * itself (GUI review 2026-11-30: a robot tile on every answer cost 38 px of
 * text width and said nothing): `hasAgentFace` keeps the tile for an agent
 * that has a face of its own.
 */
/** What a chat with Bee itself used to carry as its "avatar" while it streamed. */
const BEE_CHAT_GLYPH = '💬';

export function hasAgentFace(avatar?: string | null): boolean {
    return !!avatar && avatar !== BEE_CHAT_GLYPH;
}

/** The reading type of a message's text: the person's own bubble, an answer (16 px, app.css .chat-answer), a tool's output. */
export function proseClass(isUser: boolean, isTool: boolean): string {
    if (isUser) return 'bubble-user-prose';
    return isTool ? '' : 'chat-answer';
}

export function AssistantAvatar({ avatar }: { avatar?: string | null }) {
    return (
        <div
            data-testid="assistant-avatar"
            aria-hidden="true"
            className="w-[26px] h-[26px] rounded-lg flex-shrink-0 grid place-items-center overflow-hidden text-[13px] leading-none select-none [background:color-mix(in_srgb,var(--type-ai)_14%,transparent)] [color:var(--type-ai)]!"
        >
            {isImageAvatar(avatar) ? (
                <img src={resolveAvatarSrc(avatar) as string} alt="" className="w-full h-full object-cover" />
            ) : avatar ? avatar : <Bot className="w-3.5 h-3.5" />}
        </div>
    );
}

/** A message the guardrail is about to redact or delete. */
function GuardrailWarning({ msg, t }: { msg: ChatMessage; t: Translate }) {
    return (
        <div className="mb-3 px-4 py-3 rounded-xl bg-red-600 border-2 border-red-400 text-white text-sm font-semibold flex items-center gap-3 shadow-lg" data-testid="msg-guardrail-warning">
            <span className="text-xl">🛡️</span>
            <div>
                <div className="font-bold">
                    {msg.willRedact ? t('chat.guardrail_content_violation') : t('chat.guardrail_message_violation')}
                </div>
                <div className="text-xs text-white/70 mt-0.5">
                    {msg.willRedact
                        ? t('chat.guardrail_will_redact', { seconds: msg.deleteIn || 5 })
                        : t('chat.guardrail_will_delete', { seconds: msg.deleteIn || 5 })
                    }
                </div>
            </div>
        </div>
    );
}

/**
 * Copy the selection without the bubble's background colours, so a pasted
 * answer does not carry the chat's theme into a document.
 */
export function copyWithoutBackground(e: ClipboardEvent) {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    const frag = range.cloneContents();
    const wrapper = document.createElement('div');
    wrapper.appendChild(frag);
    wrapper.querySelectorAll<HTMLElement>('*').forEach(el => {
        el.style.removeProperty('background-color');
        el.style.removeProperty('background');
    });
    wrapper.style.removeProperty('background-color');
    wrapper.style.removeProperty('background');
    e.clipboardData.setData('text/html', wrapper.innerHTML);
    e.clipboardData.setData('text/plain', sel.toString());
    e.preventDefault();
}

export interface FeedbackFormProps {
    t: Translate;
    feedbackComment: string;
    setFeedbackComment: (v: string) => void;
    includeConversation: boolean;
    setIncludeConversation: (v: boolean) => void;
    /** False in an incognito chat: the conversation never goes along. */
    canIncludeConversation?: boolean;
    handleFeedbackSubmit: () => void;
    handleFeedbackSkip: () => void;
    /** The last send did not arrive. */
    submitError?: boolean;
    sending?: boolean;
    /** After a thumbs down: report the problem to the organisation's administrator instead. */
    onReport?: () => void;
}

/** The optional comment after a thumbs up/down. */
export function FeedbackForm(p: FeedbackFormProps) {
    const { t } = p;
    return (
        <div className="mt-2 p-3 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] animate-fade-in">
            <textarea
                value={p.feedbackComment}
                onChange={(e) => p.setFeedbackComment(e.target.value)}
                placeholder={t('chat.msg.feedback_placeholder', 'Any additional feedback? (optional)')}
                className="w-full text-xs p-2 rounded-md bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] resize-none focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
                rows={2}
            />
            {p.canIncludeConversation !== false && <label className="flex items-center gap-2 mt-2 cursor-pointer select-none">
                <input
                    type="checkbox"
                    checked={p.includeConversation}
                    onChange={(e) => p.setIncludeConversation(e.target.checked)}
                    className="w-3.5 h-3.5 rounded accent-[var(--accent-primary)] cursor-pointer"
                />
                <span className="text-[11px] text-[var(--text-secondary)]">
                    {t('chat.msg.feedback_include', 'Include conversation')} <span className="text-[var(--text-tertiary)]">{t('chat.msg.feedback_include_hint', '— helps us reproduce the issue')}</span>
                </span>
            </label>}
            {p.onReport && (
                <button
                    type="button"
                    onClick={p.onReport}
                    className="mt-2 block text-[11px] underline text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    data-testid="feedback-report-problem"
                >
                    {t('trust.feedback_report_link', 'Something not working? Report it to your administrator')}
                </button>
            )}
            {p.submitError && (
                <p role="alert" className="mt-2 text-[11px] text-[var(--error-ink)]" data-testid="feedback-not-sent">
                    {t('trust.feedback_not_sent', 'Not sent. Check your connection and try again.')}
                </p>
            )}
            <div className="flex items-center gap-2 mt-2">
                <button
                    onClick={p.handleFeedbackSubmit}
                    disabled={p.sending}
                    className="px-3 py-1 text-[11px] font-semibold rounded-md bg-[var(--accent-primary)] text-white hover:brightness-110 transition-all disabled:opacity-60"
                >
                    {t('chat.msg.feedback_submit', 'Submit')}
                </button>
                <button
                    onClick={p.handleFeedbackSkip}
                    className="px-3 py-1 text-[11px] font-medium rounded-md text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] transition-colors"
                >
                    {t('chat.msg.feedback_skip', 'Skip')}
                </button>
            </div>
        </div>
    );
}

/**
 * PII / DLP — visible confirmation that the user's message had sensitive
 * values replaced with placeholders before reaching the LLM.
 * `dlpRedactedCount` is set by the DLP path, `piiTokenizedCount` by the legacy
 * Azure-PII path; take the max.
 *
 * C7: the line shows the placeholder ITSELF where the token map is there (it
 * lands on the ANSWER, hence the look-ahead in allMessages) and says honestly
 * that it cannot show it where the map is missing. The blue "N items
 * redacted" pill is gone with that: it was the counter form — a claim
 * without evidence.
 *
 * Amber "scan incomplete" warnings surface any large upload whose unscanned
 * part was passed unredacted (fail_open) — never silent. The pill stays
 * clickable beside the line, BUT the line carries the pass-through itself too
 * (`scanIncomplete`): "the real value stayed here" next to half a check is a
 * reassurance about something that was not measured, and the line is the
 * sentence people read. `normaliseScanWarnings` reads an unknown shape as "we
 * do not know", never as "there was nothing".
 */
export function UserPrivacyRow({ msg, allMessages, idx, t }: { msg: ChatMessage; allMessages: ChatMessage[]; idx: number; t: Translate }) {
    const scanWarnings = normaliseScanWarnings(msg.piiScanWarnings);
    const count = Math.max(msg.dlpRedactedCount || 0, msg.piiTokenizedCount || 0);
    // Pages the AI saw as pictures, with what was covered: live on this message, stored with its answer.
    const pictureRows = turnFilePictureRows(allMessages, idx);
    if (!count && scanWarnings.length === 0 && pictureRows.length === 0) return null;
    return (
        <div data-testid="privacy-row" className="mt-1 mr-1 flex justify-end items-center gap-2 flex-wrap">
            <PrivacyLine
                count={count}
                messageText={messageTextOf(msg)}
                tokenMap={findTurnTokenMap(allMessages, idx)}
                scanIncomplete={scanWarnings.length > 0}
                t={t}
            />
            <TokenisedBadge warnings={scanWarnings} t={t} />
            <FilePicturesBadge rows={pictureRows} t={t} />
        </div>
    );
}

/** The edit pencil and the time under a user message. */
export function UserMessageMeta({ msg, canEdit, onEdit, t }: { msg: ChatMessage; canEdit: boolean; onEdit: () => void; t: Translate }) {
    const fmt = useLocaleFormat();
    return (
        // Out of the way until the message is under the pointer or the pencil has the focus.
        <div className="mt-1 text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)] flex items-center gap-1 mr-1 justify-end opacity-0 transition-opacity duration-[var(--ui-motion-fast)] group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100" data-testid="user-message-meta">
            {canEdit && (
                <button
                    onClick={onEdit}
                    className="grid size-7 place-items-center rounded-[var(--ui-radius-sm)] hover:bg-[var(--ui-bg-hover)] text-[var(--ui-text-subtle)] hover:text-[var(--ui-text)] transition-colors"
                    title={t('chat.msg.edit_message', 'Edit message')}
                    aria-label={t('chat.msg.edit_message', 'Edit message')}
                >
                    <Pencil className="size-3.5" />
                </button>
            )}
            {msg.timestamp && (
                <span>{fmt.time(msg.timestamp)}</span>
            )}
        </div>
    );
}

/** Above the bubble: the responding agent's name (multi-agent) and a guardrail warning. */
export function MessageHeader({ msg, isAssistant }: { msg: ChatMessage; isAssistant: boolean }) {
    const { t } = useTranslation();
    return (
        <>
            {/* Sender Info (multi-agent) — just the name; the face is in the tile. */}
            {isAssistant && msg.respondingAgentName && (
                <div className="flex items-center gap-1.5 ml-1 mb-1 text-xs text-[var(--text-secondary)] opacity-80">
                    <span className="font-medium">{msg.respondingAgentName}</span>
                </div>
            )}

            {msg.isGuardrailViolation && <GuardrailWarning msg={msg} t={t} />}
        </>
    );
}
