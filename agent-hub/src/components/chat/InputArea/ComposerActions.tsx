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
import { Tooltip } from '@/ui/Tooltip';
import { ArrowUp, Loader2, Mic, ShieldAlert, ShieldCheck, Square, StopCircle } from 'lucide-react';

import useTranslation from '@/hooks/useTranslation';
import TierSlider from '../../licensing/TierSlider';
import type { ModelTierMap } from '@/api/queries/modelTiers';
import type { ShieldLine } from '../composerClaims';
import type useDictation from '../useDictation';

interface ComposerActionsProps {
    shieldClaim: ShieldLine | null;
    showTierSlider: boolean;
    modelTiers?: ModelTierMap;
    selectedTier?: string;
    onTierChange?: (key: string) => void;
    dictation: ReturnType<typeof useDictation>;
    simpleMode?: boolean;
    compact: boolean;
    isLoading?: boolean;
    onStopGenerating?: () => void;
    nothingToSend: boolean;
    onSend: () => void;
}

const ComposerActions = ({
    shieldClaim,
    showTierSlider,
    modelTiers,
    selectedTier,
    onTierChange,
    dictation,
    simpleMode,
    compact,
    isLoading,
    onStopGenerating,
    nothingToSend,
    onSend,
}: ComposerActionsProps) => {
    const { t } = useTranslation();
    const ShieldIcon = shieldClaim?.tone === 'warn' ? ShieldAlert : ShieldCheck;

    const shieldWords = shieldClaim ? t(shieldClaim.key, shieldClaim.en) : '';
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
            {/* An icon only (the sentence ran long, in Dutch most of all): the colour says ok or warn, the words come on
                hover and focus, and a screen reader reads them as the icon's name. */}
            {shieldClaim && (
                <span className="ml-auto flex items-center">
                    <Tooltip content={shieldWords} describes={false}>
                        <button
                            type="button"
                            data-testid="composer-shield-line"
                            data-shield-tone={shieldClaim.tone}
                            className={`inline-flex cursor-default items-center justify-center rounded-full p-1.5 outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] ${shieldClaim.tone === 'warn' ? 'text-[var(--warning)]' : 'text-[var(--success)]'}`}
                        >
                            <ShieldIcon aria-hidden="true" className="h-4 w-4" />
                            <span className="sr-only">{shieldWords}</span>
                        </button>
                    </Tooltip>
                </span>
            )}

            {/* Response depth (Direct Mode). One control: each tier
                carries its own reasoningEffort server-side, so the
                slider position IS the thinking effort. The separate
                effort dropdown that used to sit beside this is gone;
                memory is a row of the "+" menu. */}
            {showTierSlider && (
                <div className="mr-1">
                    <TierSlider
                        tiers={modelTiers}
                        value={selectedTier}
                        onChange={onTierChange}
                        variant="input"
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
                <span className="relative inline-flex">
                    <button
                        type="button"
                        onClick={dictation.clearError}
                        role="alert"
                        className="absolute bottom-full right-0 mb-2 w-64 max-w-[80vw] rounded-lg border border-[var(--border-default)] bg-[var(--bg-secondary)] px-3 py-2 text-left text-xs leading-snug text-red-600 shadow-lg"
                        data-testid="dictate-error"
                    >
                        {dictation.error}
                    </button>
                </span>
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
            ) : (
                <button
                    onClick={onSend}
                    disabled={nothingToSend}
                    className={`${compact ? 'p-1.5' : 'p-2'} text-[var(--text-on-ink)] rounded-full transition-colors active:scale-95 transform duration-100 ${
                        nothingToSend
                            ? 'composer-send-quiet cursor-not-allowed'
                            : 'bg-[var(--text-primary)] hover:opacity-90'
                    }`}
                    title={t('chat.composer.send_hint', 'Send message (Enter)')}
                    aria-label={t('chat.composer.send_label', 'Send message')}
                    data-testid="send-message-button"
                >
                    <ArrowUp className={compact ? 'w-4 h-4' : 'w-5 h-5'} />
                </button>
            )}
        </div>
    );
};

export default ComposerActions;
