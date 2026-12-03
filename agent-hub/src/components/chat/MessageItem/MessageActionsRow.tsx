import { Copy, Check, ChevronDown, ThumbsUp, ThumbsDown, RefreshCw, Download, FileText, type LucideIcon } from 'lucide-react';
import type { RefObject } from 'react';
import ReactDOM from 'react-dom';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { TIER_META, inLanguage } from '../../licensing/tierMeta';
import type { ChatMessage } from './messageTypes';

interface RetryTierMeta {
    Icon?: LucideIcon;
    iconSrc?: string;
    emoji: string;
    label: string;
    desc: string;
}

export type RetryModelTiers = Record<string, { modelId?: string }>;

interface RetryTierMenuProps {
    idx: number;
    onRetry: (idx: number, tierKey?: string) => void;
    setShowRetryMenu: (open: boolean) => void;
    retryMenuRef: RefObject<HTMLDivElement | null>;
    retryMenuPos: { top: number; left: number };
    modelTiers: RetryModelTiers;
    t: TranslateFn;
}

/**
 * Assistant-message action bar (copy/export, feedback thumbs, retry) plus the
 * right-hand timestamp. Never under an error: the error card carries its own
 * actions (ChatErrorCard). Lifted verbatim out of MessageItem/index.jsx — every
 * piece of state and every ref still lives in MessageItem and is threaded down
 * as props.
 */

export const RetryTierMenu = ({ idx, onRetry, setShowRetryMenu, retryMenuRef, retryMenuPos, modelTiers, t }: RetryTierMenuProps) => {
    // Reuse TIER_META so the retry menu picks up the same
    // lucide icons and labels as the composer's tier picker.
    const RETRY_KEYS = ['auto', 'fast', 'thinking', 'writer', 'pro'];
    const RETRY_TIERS: Record<string, RetryTierMeta> = Object.fromEntries(
        RETRY_KEYS.map((k: string) => [k, (TIER_META as Record<string, RetryTierMeta>)[k]]).filter(([, m]: Array<string | RetryTierMeta>) => m)
            .map(([k, m]) => [k, inLanguage(t, k as string, m as RetryTierMeta)])
    );
    return ReactDOM.createPortal(
        <div
            ref={retryMenuRef}
            className="rounded-xl shadow-2xl z-[9999] animate-fade-in"
            style={{
                position: 'fixed',
                top: retryMenuPos.top,
                left: retryMenuPos.left,
                background: 'var(--bg-secondary)',
                border: '1px solid var(--border-default)',
                minWidth: '220px',
                boxShadow: '0 8px 32px rgba(0,0,0,0.3)',
                overflow: 'hidden',
            }}
        >
            <div className="px-3 py-2 border-b border-[var(--border-subtle)]">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">{t('chat.msg.retry_other_model', 'Retry with different model')}</span>
            </div>
            {Object.entries(RETRY_TIERS).map(([key, meta]: [string, RetryTierMeta]) => {
                const isConfigured = key === 'auto' || !!modelTiers[key]?.modelId;
                if (!isConfigured) return null;
                return (
                    <button
                        key={key}
                        onClick={() => { onRetry(idx, key); setShowRetryMenu(false); }}
                        className="w-full text-left px-3 py-2.5 transition-colors flex items-center gap-2.5 hover:bg-[var(--bg-tertiary)]"
                    >
                        <span className="w-6 flex items-center justify-center flex-shrink-0">
                            {meta.iconSrc ? (
                                <img src={meta.iconSrc} alt="" className="w-4 h-4 object-contain" />
                            ) : meta.Icon ? (
                                <meta.Icon className="w-4 h-4 text-[var(--text-secondary)]" />
                            ) : (
                                <span className="text-lg">{meta.emoji}</span>
                            )}
                        </span>
                        <div className="flex-1 min-w-0">
                            <div className="text-[13px] font-semibold text-[var(--text-primary)]">{meta.label}</div>
                            <div className="text-[11px] text-[var(--text-tertiary)]">
                                {meta.desc}
                            </div>
                        </div>
                    </button>
                );
            })}
        </div>,
        document.body
    );
};

interface MessageActionsRowProps {
    msg: ChatMessage;
    idx: number;
    allowCopy: boolean;
    copyMenuRef: RefObject<HTMLDivElement | null>;
    copied: boolean;
    copiedMd: boolean;
    handleCopy: () => void;
    handleCopyMarkdown: () => void;
    handleExportPdf: () => void;
    showCopyMenu: boolean;
    setShowCopyMenu: (open: boolean) => void;
    feedbackRating: string | null;
    feedbackSubmitted: boolean;
    handleThumbClick: (rating: string) => void;
    onRetry?: (idx: number, tierKey?: string) => void;
    retryMenuRef: RefObject<HTMLDivElement | null>;
    retryBtnRef: RefObject<HTMLButtonElement | null>;
    handleToggleRetryMenu: () => void;
    showRetryMenu: boolean;
    setShowRetryMenu: (open: boolean) => void;
    retryMenuPos: { top: number; left: number };
    modelTiers: RetryModelTiers;
}

const MessageActionsRow = ({
    msg,
    idx,
    allowCopy,
    copyMenuRef,
    copied,
    copiedMd,
    handleCopy,
    handleCopyMarkdown,
    handleExportPdf,
    showCopyMenu,
    setShowCopyMenu,
    feedbackRating,
    feedbackSubmitted,
    handleThumbClick,
    onRetry,
    retryMenuRef,
    retryBtnRef,
    handleToggleRetryMenu,
    showRetryMenu,
    setShowRetryMenu,
    retryMenuPos,
    modelTiers,
}: MessageActionsRowProps) => {
    const { t } = useTranslation();
    const fmt = useLocaleFormat();
    return (
    <div className="flex items-center justify-between mt-2">
        <div className="flex items-center gap-1">
            {/* Copy / Export dropdown */}
            {allowCopy && (
                <div className="relative flex items-center" ref={copyMenuRef}>
                    <button
                        onClick={() => {
                            // Quick action: copy on click
                            handleCopy();
                        }}
                        className="grid size-8 place-items-center hover:bg-[var(--ui-bg-hover)] rounded-[var(--ui-radius-md)] text-[var(--ui-text-subtle)] hover:text-[var(--ui-text)] transition-colors"
                        title={t('chat.copy', 'Copy')}
                        aria-label={t('chat.copy', 'Copy')}
                        data-testid="msg-copy-btn"
                    >
                        {copied || copiedMd ? <Check className="size-4 text-green-500" /> : <Copy className="size-4" />}
                    </button>
                    {msg.content && (
                        <button
                            onClick={() => setShowCopyMenu(!showCopyMenu)}
                            className="grid h-8 w-4 -ml-1 place-items-center rounded-[var(--ui-radius-sm)] hover:bg-[var(--ui-bg-hover)] text-[var(--ui-text-subtle)] hover:text-[var(--ui-text)] transition-colors"
                            title={t('chat.msg.more_export', 'More export options')}
                            aria-label={t('chat.msg.more_export', 'More export options')}
                            data-testid="msg-copy-more-btn"
                        >
                            <ChevronDown className="w-3 h-3" />
                        </button>
                    )}
                    {showCopyMenu && (
                        <div className="absolute bottom-full left-0 mb-1 rounded-lg shadow-xl overflow-hidden z-[100] animate-fade-in [background:var(--bg-secondary)] [border:1px_solid_var(--border-default)] min-w-[160px] [box-shadow:0_4px_16px_rgba(0,0,0,0.2)]"
                        >
                            <button
                                onClick={() => { handleCopy(); setShowCopyMenu(false); }}
                                className="w-full text-left px-3 py-2 text-xs flex items-center gap-2 hover:bg-[var(--bg-tertiary)] transition-colors text-[var(--text-primary)]"
                                data-testid="msg-copy-btn-menu"
                            >
                                <Copy className="size-4 opacity-60" />
                                {t('chat.copy', 'Copy')}
                            </button>
                            <button
                                onClick={() => { handleCopyMarkdown(); setShowCopyMenu(false); }}
                                className="w-full text-left px-3 py-2 text-xs flex items-center gap-2 hover:bg-[var(--bg-tertiary)] transition-colors text-[var(--text-primary)]"
                                data-testid="msg-copy-md-btn"
                            >
                                <FileText className="size-4 opacity-60" />
                                {t('chat.copy_markdown', 'Copy as Markdown')}
                            </button>
                            <div className="h-[1px] [background:var(--border-subtle)]" />
                            <button
                                onClick={() => { handleExportPdf(); setShowCopyMenu(false); }}
                                className="w-full text-left px-3 py-2 text-xs flex items-center gap-2 hover:bg-[var(--bg-tertiary)] transition-colors text-[var(--text-primary)]"
                                data-testid="msg-export-pdf-btn"
                            >
                                <Download className="size-4 opacity-60" />
                                {t('chat.msg.export_pdf', 'Export as PDF')}
                            </button>
                        </div>
                    )}
                </div>
            )}
            {/* Thumbs feedback */}
            <button
                onClick={() => handleThumbClick('up')}
                className={`grid size-8 place-items-center rounded-[var(--ui-radius-md)] transition-colors ${feedbackRating === 'up' ? 'text-green-500 bg-green-500/10' : 'text-[var(--ui-text-subtle)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)]'}`}
                title={t('chat.msg.thumbs_up', 'Good response')}
                aria-label={t('chat.msg.thumbs_up', 'Good response')}
                data-testid="msg-thumbs-up"
            >
                <ThumbsUp className="size-4" />
            </button>
            <button
                onClick={() => handleThumbClick('down')}
                className={`grid size-8 place-items-center rounded-[var(--ui-radius-md)] transition-colors ${feedbackRating === 'down' ? 'text-red-500 bg-red-500/10' : 'text-[var(--ui-text-subtle)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)]'}`}
                title={t('chat.msg.thumbs_down', 'Bad response')}
                aria-label={t('chat.msg.thumbs_down', 'Bad response')}
                data-testid="msg-thumbs-down"
            >
                <ThumbsDown className="size-4" />
            </button>
            {feedbackSubmitted && (
                <span className="text-[length:var(--ui-text-xs)] text-[var(--ui-success)] ml-1 font-medium">{t('chat.msg.feedback_thanks', 'Thanks!')}</span>
            )}

            {/* Retry button */}
            {onRetry && (
                <div className="relative ml-1" ref={retryMenuRef}>
                    <div className="flex items-center">
                        <button
                            onClick={() => onRetry(idx)}
                            className="grid size-8 place-items-center hover:bg-[var(--ui-bg-hover)] rounded-[var(--ui-radius-md)] text-[var(--ui-text-subtle)] hover:text-[var(--ui-text)] transition-colors"
                            title={t('chat.msg.retry', 'Retry response')}
                            aria-label={t('chat.msg.retry', 'Retry response')}
                            data-testid="msg-retry-btn"
                        >
                            <RefreshCw className="size-4" />
                        </button>
                        <button
                            ref={retryBtnRef}
                            onClick={handleToggleRetryMenu}
                            className="grid h-8 w-4 -ml-1 place-items-center rounded-[var(--ui-radius-sm)] hover:bg-[var(--ui-bg-hover)] text-[var(--ui-text-subtle)] hover:text-[var(--ui-text)] transition-colors"
                            title={t('chat.msg.retry_other_model', 'Retry with different model')}
                            aria-label={t('chat.msg.retry_other_model', 'Retry with different model')}
                        >
                            <ChevronDown className="w-3 h-3" />
                        </button>
                    </div>
                    {showRetryMenu && (
                        <RetryTierMenu
                            idx={idx}
                            onRetry={onRetry}
                            setShowRetryMenu={setShowRetryMenu}
                            retryMenuRef={retryMenuRef}
                            retryMenuPos={retryMenuPos}
                            modelTiers={modelTiers}
                            t={t}
                        />
                    )}
                </div>
            )}
        </div>
        {/* Timestamp — right side */}
        {/* The time shows with the message under the pointer: nothing below 12 px, and no clock on every answer. */}
        <div className="text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)] flex items-center gap-1 opacity-0 transition-opacity duration-[var(--ui-motion-fast)] group-hover:opacity-100 pointer-coarse:opacity-100">
            {msg.timestamp && (
                <span>{fmt.time(msg.timestamp)}</span>
            )}
        </div>
    </div>
    );
};

export default MessageActionsRow;
