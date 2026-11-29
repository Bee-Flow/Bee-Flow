/**
 * The send cluster — everything on the RIGHT of the composer's toolbar row.
 *
 * Four things, in the order they sit: what happens to personal data in this
 * message (C5), how deep the next answer runs (the tier gauge, direct chat
 * only), the microphone that types for you, and the one button that sends,
 * stops, or offers voice chat instead.
 *
 * That last button is a single slot with three faces on purpose. While a turn
 * streams it is Stop. With an empty box and voice chat available it is a mic —
 * an empty composer has nothing to send, so the button offers the other way to
 * say something rather than sitting there inert, and it keeps the quiet grey
 * an empty composer wears. Type a character and it is Send again.
 *
 * Dictation is handed in whole (`dictation`, from useDictation) rather than
 * started here: the hook has to outlive this cluster, because the transcript
 * comes back seconds after the button was pressed and the composer may have
 * changed shape in the meantime.
 */
import { ArrowUp, Loader2, Mic, ShieldAlert, ShieldCheck, Square, StopCircle } from 'lucide-react';

import useTranslation from '@/hooks/useTranslation';
import TierSlider from '../../licensing/TierSlider';
import type { ModelTierMap } from '@/api/queries/modelTiers';
import type { MemoryLock, MemoryMode } from '@/utils/memoryMode';
import type { ShieldLine } from '../composerClaims';
import type useDictation from '../useDictation';

interface ComposerActionsProps {
    shieldClaim: ShieldLine | null;
    showTierSlider: boolean;
    modelTiers?: ModelTierMap;
    selectedTier?: string;
    onTierChange?: (key: string) => void;
    memoryMode: MemoryMode;
    onMemoryModeChange: (next: MemoryMode) => void;
    memoryLock?: MemoryLock;
    /** False where the person's own memory plays no part (a team chat): the depth panel then has no memory switch. */
    memoryInPanel?: boolean;
    dictation: ReturnType<typeof useDictation>;
    simpleMode?: boolean;
    compact: boolean;
    isLoading?: boolean;
    onStopGenerating?: () => void;
    nothingToSend: boolean;
    voiceReady: boolean;
    onStartVoiceMode: () => void;
    onSend: () => void;
}

const ComposerActions = ({
    shieldClaim,
    showTierSlider,
    modelTiers,
    selectedTier,
    onTierChange,
    memoryMode,
    onMemoryModeChange,
    memoryLock,
    memoryInPanel = true,
    dictation,
    simpleMode,
    compact,
    isLoading,
    onStopGenerating,
    nothingToSend,
    voiceReady,
    onStartVoiceMode,
    onSend,
}: ComposerActionsProps) => {
    const { t } = useTranslation();
    const ShieldIcon = shieldClaim?.tone === 'warn' ? ShieldAlert : ShieldCheck;

    return (
        // Grows into whatever the pills leave over, never takes room from
        // them: the shield text has width 0 (it counts for nothing in the
        // row's sizing) and only fills the leftover, up to its own length.
        // With its natural width it squeezed the pills group into a wrap.
        <div className="flex flex-1 items-center justify-end gap-2">
            {/* C5 — what happens to personal data in this
                message, before it is sent. Silent unless the
                status route actually substantiates a claim:
                unknown, unreachable or off says nothing at
                all, and a shield that is on while nothing
                can be scanned says so in a warning tone
                rather than wearing the green lock. */}
            {shieldClaim && (
                <span
                    data-testid="composer-shield-line"
                    data-shield-tone={shieldClaim.tone}
                    title={t(shieldClaim.key, shieldClaim.en)}
                    className={`hidden sm:flex flex-1 justify-end items-center gap-1 min-w-0 [font-size:11px] [line-height:1.2] ${shieldClaim.tone === 'warn' ? '[color:var(--warning)]' : '[color:var(--text-tertiary)]'}`}
                >
                    <ShieldIcon
                        aria-hidden="true"
                        className="w-3.5 h-3.5"
                        style={{
                            flexShrink: 0,
                            color: shieldClaim.tone === 'warn' ? 'var(--warning)' : 'var(--success)',
                        }}
                    />
                    <span className="w-0 grow max-w-max truncate">
                        {t(shieldClaim.key, shieldClaim.en)}
                    </span>
                </span>
            )}

            {/* Response depth (Direct Mode). One control: each tier
                carries its own reasoningEffort server-side, so the
                slider position IS the thinking effort. The separate
                effort dropdown that used to sit beside this is gone,
                and the memory switch rides in its panel. */}
            {showTierSlider && (
                <div className="mr-1">
                    <TierSlider
                        tiers={modelTiers}
                        value={selectedTier}
                        onChange={onTierChange}
                        variant="input"
                        memory={memoryInPanel ? { mode: memoryMode, onChange: onMemoryModeChange, lock: memoryLock } : undefined}
                    />
                </div>
            )}

            {/* Dictation — speak instead of type. Hidden when the
                browser has no microphone API at all (a page served
                over plain HTTP on a LAN IP has none), because the
                button could not be made to work there. */}
            {dictation.supported && !simpleMode && (
                <button
                    type="button"
                    onClick={dictation.toggle}
                    disabled={dictation.state === 'transcribing'}
                    className={`${compact ? 'p-1.5' : 'p-2'} rounded-full transition-colors active:scale-95 transform duration-100 ${
                        dictation.state === 'recording'
                            ? 'bg-red-500 text-white hover:bg-red-600'
                            : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]'
                    }`}
                    title={dictation.state === 'recording'
                        ? t('chat.composer.dictate_stop', 'Stop recording and insert the text')
                        : t('chat.composer.dictate_start', 'Dictate — speak your instruction')}
                    aria-label={dictation.state === 'recording'
                        ? t('chat.composer.dictate_stop', 'Stop recording and insert the text')
                        : t('chat.composer.dictate_start', 'Dictate — speak your instruction')}
                    data-testid="dictate-button"
                >
                    {dictation.state === 'transcribing'
                        ? <Loader2 className={`${compact ? 'w-4 h-4' : 'w-5 h-5'} animate-spin`} />
                        : dictation.state === 'recording'
                            ? <Square className={compact ? 'w-4 h-4' : 'w-5 h-5'} />
                            : <Mic className={compact ? 'w-4 h-4' : 'w-5 h-5'} />}
                </button>
            )}
            {dictation.state === 'recording' && (
                <span className="text-[11px] tabular-nums text-red-500 select-none" data-testid="dictate-timer">
                    {String(Math.floor(dictation.seconds / 60)).padStart(2, '0')}:{String(dictation.seconds % 60).padStart(2, '0')}
                </span>
            )}
            {dictation.error && dictation.state === 'idle' && (
                // Dismissed on the next attempt, and clickable to
                // dismiss now — a mic failure is usually a browser
                // permission the user has to go and fix anyway.
                <button
                    type="button"
                    onClick={dictation.clearError}
                    className="text-[11px] text-red-500 max-w-[220px] truncate text-left"
                    title={dictation.error}
                    data-testid="dictate-error"
                >
                    {dictation.error}
                </button>
            )}

            {/* Send / Stop Buttons */}
            {isLoading ? (
                <button
                    onClick={onStopGenerating}
                    className={`${compact ? 'p-1.5' : 'p-2'} bg-red-500 text-white rounded-full hover:bg-red-600 transition-colors shadow-sm active:scale-95 transform duration-100`}
                    title={t('chat.composer.stop_generating', 'Stop generating')}
                    aria-label={t('chat.composer.stop_generating', 'Stop generating')}
                    data-testid="stop-generating-button"
                >
                    <StopCircle className={compact ? 'w-4 h-4' : 'w-5 h-5'} />
                </button>
            ) : nothingToSend && voiceReady && !simpleMode ? (
                /* An empty box has nothing to send, so the
                   button offers the other way to say something
                   instead of sitting there inert. It stays in
                   the quiet grey an empty composer wears —
                   start typing and it turns back into Send. */
                <button
                    onClick={onStartVoiceMode}
                    className={`${compact ? 'p-1.5' : 'p-2'} composer-send-quiet text-[var(--text-on-ink)] rounded-full transition-all shadow-sm active:scale-95 transform duration-100`}
                    title={t('chat.composer.voice_send_hint', 'Voice Chat (Beta) — talk with Bee')}
                    aria-label={t('chat.composer.voice_send_label', 'Start voice chat')}
                    data-testid="voice-send-button"
                >
                    <Mic className={compact ? 'w-4 h-4' : 'w-6 h-6'} />
                </button>
            ) : (
                <button
                    onClick={onSend}
                    disabled={nothingToSend}
                    className={`${compact ? 'p-1.5' : 'p-2'} text-[var(--text-on-ink)] rounded-full transition-all shadow-sm active:scale-95 transform duration-100 ${
                        nothingToSend
                            ? 'composer-send-quiet cursor-not-allowed'
                            : 'bg-[var(--text-primary)] hover:opacity-90'
                    }`}
                    title={t('chat.composer.send_hint', 'Send message (Enter)')}
                    aria-label={t('chat.composer.send_label', 'Send message')}
                    data-testid="send-message-button"
                >
                    <ArrowUp className={compact ? 'w-4 h-4' : 'w-6 h-6'} />
                </button>
            )}
        </div>
    );
};

export default ComposerActions;
