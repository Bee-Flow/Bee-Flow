import { BadgeCheck } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import { cx, TEXT_SM } from '@/ui/cx';
import { identityOf } from './dsrArticles';

/**
 * DsrIdentity: the data subject's identity in the DSR drawer, and the one
 * place a handler confirms it.
 *
 * Confirmed (by the e-mail link or by a handler) reads in success ink; an
 * employee reads as such. An open request whose identity is not confirmed
 * yet offers "Confirm identity…": it opens a note field ("How was the
 * identity checked?"), and Confirm posts `{ method: 'manual', note }` to
 * verify-identity (data/registers.js useDsr.verifyIdentity). The note is the
 * accountability record of HOW it was checked, so Confirm needs one. A
 * closed request only reads.
 */
export interface VerifyIdentityBody {
    method: 'manual';
    note: string;
}

export interface DsrIdentityProps {
    request: Record<string, unknown>;
    /** False for a closed request: the identity is then only read. */
    canConfirm?: boolean;
    busy?: boolean;
    onVerifyIdentity?: (body: VerifyIdentityBody) => unknown;
    testId: string;
}

/** The pending case of an open request: "Confirm identity…", then the note and Confirm. */
function ConfirmIdentity({ identity, busy, onVerifyIdentity, testId }: { identity: string; busy: boolean; onVerifyIdentity: (body: VerifyIdentityBody) => unknown; testId: string }) {
    const { t } = useTranslation();
    const [confirming, setConfirming] = useState(false);
    const [note, setNote] = useState('');
    const noteId = useId();
    const formId = useId();
    // The note is the next thing to do once the form opens: focus moves there.
    const noteRef = useRef<HTMLInputElement>(null);
    useEffect(() => { if (confirming) noteRef.current?.focus(); }, [confirming]);
    const pendingLabel = t('compliance.dsr_identity_pending', 'identity not yet confirmed');
    const reset = () => { setConfirming(false); setNote(''); };
    const submit = async () => {
        const text = note.trim();
        if (!text) return;
        await onVerifyIdentity({ method: 'manual', note: text });
        reset();
    };

    return (
        <>
            <span className="contents" data-testid={`${testId}-identity`} data-identity={identity}>
                <Button
                    variant="secondary"
                    size="sm"
                    title={pendingLabel}
                    aria-expanded={confirming}
                    aria-controls={confirming ? formId : undefined}
                    disabled={busy}
                    onClick={() => setConfirming((v) => !v)}
                    data-testid={`${testId}-identity-confirm`}
                >
                    <span className="sr-only">{pendingLabel} · </span>
                    {t('compliance.dsr_identity_confirm', 'Confirm identity…')}
                </Button>
            </span>
            {confirming && (
                <div id={formId} className="basis-full flex flex-col gap-2" data-testid={`${testId}-identity-form`}>
                    <label htmlFor={noteId} className={cx('font-medium text-[var(--ui-text)]', TEXT_SM)}>
                        {t('compliance.dsr_identity_how', 'How was the identity checked?')}
                    </label>
                    <TextField
                        ref={noteRef}
                        id={noteId}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submit(); } }}
                        className="w-full"
                        data-testid={`${testId}-identity-note`}
                    />
                    <div className="flex gap-2">
                        <Button variant="secondary" size="sm" disabled={busy || !note.trim()} onClick={() => { void submit(); }} data-testid={`${testId}-identity-save`}>
                            {t('compliance.dsr_identity_confirm_cta', 'Confirm')}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={reset}>{t('common.cancel', 'Cancel')}</Button>
                    </div>
                </div>
            )}
        </>
    );
}

export default function DsrIdentity({ request, canConfirm = true, busy = false, onVerifyIdentity, testId }: DsrIdentityProps) {
    const { t } = useTranslation();
    const identity = identityOf(request);

    if (identity === 'verified_link' || identity === 'verified_manual') {
        return (
            <span className={cx('inline-flex items-center gap-1 text-[var(--success-ink)]', TEXT_SM)} data-testid={`${testId}-identity`} data-identity={identity}>
                <BadgeCheck className="size-3.5" aria-hidden="true" />
                {identity === 'verified_manual'
                    ? t('compliance.dsr_identity_verified_manual', 'identity confirmed by the handler')
                    : t('compliance.dsr_identity_verified_link', 'identity confirmed via e-mail link')}
            </span>
        );
    }
    if (identity === 'employee') {
        return (
            <span className={cx('inline-flex items-center gap-1 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-identity`} data-identity="employee">
                <BadgeCheck className="size-3.5" aria-hidden="true" />{t('compliance.dsr_identity_employee', 'employee')}
            </span>
        );
    }
    if (canConfirm && onVerifyIdentity) {
        return <ConfirmIdentity identity={identity} busy={busy} onVerifyIdentity={onVerifyIdentity} testId={testId} />;
    }
    return (
        <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-identity`} data-identity={identity}>
            {t('compliance.dsr_identity_pending', 'identity not yet confirmed')}
        </span>
    );
}
