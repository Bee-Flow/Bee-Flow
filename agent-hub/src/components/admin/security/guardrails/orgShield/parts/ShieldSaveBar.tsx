import { CircleCheck } from 'lucide-react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type { DirtyChip } from '../orgShieldStrip';
import { SHIELD_ROW } from '../shieldLayout';

const ACTION_SIZE = 'max-sm:min-h-11! max-sm:px-2! max-sm:text-[length:var(--ui-text-sm)]!';

export interface SaveMessage { type?: string; text: string }

/** Anything that is not a success or a note reads as a failure. */
const MESSAGE_TONE: Record<string, string> = {
    success: 'text-[var(--success-ink)]',
    warning: 'text-[var(--warning-ink)]',
    error: 'text-[var(--error-ink)]',
};

/**
 * The save bar: one Save for the whole document, and an honest account of what
 * is pending.
 *
 * ── Why it names the STAGES with unsaved edits ────────────────────────────
 * One Save writes one document, but the controls behind it are spread over
 * several panes. "Unsaved changes" on its own therefore left an admin who had
 * touched two panes with no way to know that, and — because in-app navigation
 * cannot be intercepted (there is no router hook; `beforeunload` only covers a
 * refresh or a close) — clicking away in the sidebar silently discarded the
 * lot. Naming the stages, as clickable chips, means the pending work is
 * visible from wherever you are and one click away from being reviewed.
 */
export function ShieldSaveBar({
    isDirty, dirtyStages = [], message, saving, canSave, onSave, onDiscard, onGoTo, onClose, onDiscardDraft, saveLabel, dangerous, t,
}: {
    isDirty: boolean;
    dirtyStages?: DirtyChip[];
    message?: SaveMessage | null;
    saving: boolean;
    canSave: boolean;
    onSave: () => void;
    onDiscard?: () => void;
    onGoTo?: (id: string) => void;
    onClose?: () => void;
    onDiscardDraft?: () => void;
    saveLabel?: string;
    dangerous?: boolean;
    t: TranslateFn;
}) {
    return (
        <div className="max-h-[45%] shrink-0 overflow-y-auto border-t border-[var(--ui-border)] bg-[var(--ui-bg-surface)]">
        <div className={cx('flex items-center flex-wrap gap-2 px-3 py-3 max-sm:py-2 md:px-8 [@media(max-height:780px)]:py-2', TEXT_SM, SHIELD_ROW)}>
            {isDirty ? (
                <DirtySummary stages={dirtyStages} onGoTo={onGoTo} t={t} />
            ) : (
                <>
                    <CircleCheck className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <span className="text-[var(--ui-text-muted)]">{t('admin.shield_no_unsaved', 'No unsaved changes')}</span>
                </>
            )}

            {message && (
                // Three tones, because there are three outcomes. "Saved. Note: …"
                // used to render red and read as a failure.
                <span role="status" className={'min-w-0 [overflow-wrap:anywhere] ' + (MESSAGE_TONE[message.type ?? ''] ?? MESSAGE_TONE.error)}>
                    {message.text}
                </span>
            )}

            <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 max-sm:gap-1">
                {isDirty && onDiscard && (
                    <Button variant="ghost" className={ACTION_SIZE} onClick={onDiscard}>
                        {t('admin.shield_discard', 'Discard')}
                    </Button>
                )}
                {onClose && (
                    <Button variant="ghost" className={ACTION_SIZE} onClick={onClose} disabled={saving}>{t('common.close', 'Close')}</Button>
                )}
                {onDiscardDraft && (
                    <Button variant="secondary" className={ACTION_SIZE} onClick={onDiscardDraft} disabled={saving}>
                        {t('privacy_compliance.discard_draft', 'Discard draft')}
                    </Button>
                )}
                <Button
                    variant={dangerous ? 'danger' : isDirty ? 'primary' : 'secondary'}
                    className={ACTION_SIZE}
                    onClick={onSave}
                    disabled={saving || !canSave}
                >
                    {saving ? t('admin.guard_saving', 'Saving...') : saveLabel || t('shield_shell.save_changes', 'Save changes')}
                </Button>
            </div>
        </div>
        </div>
    );
}

function DirtySummary({ stages, onGoTo, t }: { stages: DirtyChip[]; onGoTo?: (id: string) => void; t: TranslateFn }) {
    return (
        <>
            <span aria-hidden="true" className="size-2 rounded-full shrink-0 bg-[var(--ui-warning)]" />
            <span className="font-medium text-[var(--ui-text)]">{t('admin.shield_unsaved', 'Unsaved changes')}</span>
            {stages.length > 0 && (
                <>
                    <span className="text-[var(--ui-text-muted)]">
                        {stages.length === 1
                            ? t('shield_shell.unsaved_on_one', 'on 1 step:')
                            : t('admin.shield_unsaved_on', 'on {n} steps:', { n: stages.length })}
                    </span>
                    {stages.map(stage => (
                        <button
                            key={stage.id}
                            type="button"
                            onClick={() => onGoTo?.(stage.id)}
                            className={cx(
                                'inline-flex items-center gap-1.5 font-medium px-2 py-0.5 max-sm:min-h-11! rounded-[var(--ui-radius-sm)] max-w-full whitespace-normal [overflow-wrap:anywhere] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)]',
                                TEXT_XS, FOCUS_RING,
                            )}
                        >
                            <stage.Icon className="size-3" aria-hidden="true" />
                            {stage.label}
                            {stage.count > 0 && <span className="text-[var(--ui-text-muted)]">· {stage.count}</span>}
                        </button>
                    ))}
                </>
            )}
        </>
    );
}

export default ShieldSaveBar;
