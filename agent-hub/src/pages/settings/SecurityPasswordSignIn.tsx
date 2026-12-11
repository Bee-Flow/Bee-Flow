import { KeyRound, Loader2, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { clientUpdateTextForCode } from '@/api/clientUpdate';
import { choosePassword, removePassword, usePasswordSignInRefresh, usePasswordSignInStatus } from '@/api/queries/passwordSignIn';
import type { PasswordSignInStatus } from '@/api/queries/passwordSignIn';
import ReauthNotice, { isReauthRequired } from '@/components/mfa/ReauthNotice';
import { useTranslation } from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';

const INPUT = 'w-full px-3 py-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-primary)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]';
const BUTTON = 'px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50 flex items-center gap-2';

/** The sentence for a refusal the server names by code; its own text otherwise. */
function refusalText(t: TranslateFn, e: unknown): string {
    const code = (e as { code?: string } | null)?.code;
    const outdated = clientUpdateTextForCode(t, code);
    if (outdated) return outdated;
    switch (code) {
        case 'invalid_code': return t('password_signin.err_code', 'That code is not right. Try a new code from your app.');
        case 'sso_session_required': return t('password_signin.err_sso_session', 'Sign in with your work account on this computer to do this.');
        case 'second_factor_required': return t('password_signin.err_second_factor', 'Set up two-step verification first.');
        case 'password_signin_not_allowed': return t('password_signin.err_not_allowed', 'Your administrator has not allowed password sign-in for you.');
        default: return (e instanceof Error && e.message) || t('password_signin.err_generic', 'That did not work. Try again.');
    }
}

/** What the card says, step by step, before the form. */
function Explainer({ status, t }: { status: PasswordSignInStatus; t: TranslateFn }) {
    if (!status.secondFactor) {
        return <p className="text-xs text-[var(--text-muted)]">{t('password_signin.need_second_factor', 'Step 1: set up two-step verification above. Then you can choose a password here.')}</p>;
    }
    if (!status.ssoSession) {
        return <p className="text-xs text-[var(--text-muted)]">{t('password_signin.need_sso_session', 'To choose or change this password, sign in with your work account (Microsoft or Google) on your work computer and come back here.')}</p>;
    }
    return null;
}

interface FormProps { status: PasswordSignInStatus; t: TranslateFn; onDone: (name: string | null) => void; onCancel?: () => void }

/** Choose the password: twice, plus a code from the app when there is one. */
function ChoosePasswordForm({ status, t, onDone, onCancel }: FormProps) {
    const [password, setPassword] = useState('');
    const [repeat, setRepeat] = useState('');
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [reauth, setReauth] = useState(false);

    const submit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setError(''); setReauth(false);
        // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- two fields of the same form compared in the browser, nothing secret is checked
        if (password !== repeat) { setError(t('password_signin.err_repeat', 'The two passwords are not the same.')); return; }
        setBusy(true);
        try {
            const out = await choosePassword({ password, ...(code.trim() ? { code: code.trim() } : {}) });
            onDone(out.signInName ?? status.signInName);
        } catch (err) {
            if (isReauthRequired(err)) setReauth(true);
            else setError(refusalText(t, err));
        } finally { setBusy(false); }
    };

    return (
        <form onSubmit={submit} className="space-y-3" aria-label={t('password_signin.form_label', 'Choose a password')}>
            <label className="block text-sm text-[var(--text-primary)]">
                {t('password_signin.new_password', 'New password')}
                <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={INPUT} required />
            </label>
            <label className="block text-sm text-[var(--text-primary)]">
                {t('password_signin.repeat_password', 'Type it again')}
                <input type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} className={INPUT} required />
            </label>
            {status.authenticatorApp && (
                <label className="block text-sm text-[var(--text-primary)]">
                    {t('password_signin.code', 'Code from your authenticator app')}
                    <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className={INPUT} />
                </label>
            )}
            {reauth && <ReauthNotice />}
            {error && <p role="alert" className="text-sm text-[var(--error-ink)]">{error}</p>}
            <div className="flex gap-2">
                <button type="submit" disabled={busy || !password} className={`${BUTTON} text-white bg-[var(--accent-primary)]`}>
                    {busy && <Loader2 className="w-4 h-4 animate-spin" />} {t('password_signin.save', 'Save password')}
                </button>
                {onCancel && <button type="button" onClick={onCancel} className={`${BUTTON} border border-[var(--border-default)] text-[var(--text-primary)]`}>{t('password_signin.cancel', 'Cancel')}</button>}
            </div>
        </form>
    );
}

interface SetUpProps { t: TranslateFn; signInName: string; canChoose: boolean; removing: boolean; onChange: () => void; onRemove: () => void }

/** The password is set: how to use it, and the ways to change or remove it. */
function SetUpState({ t, signInName, canChoose, removing, onChange, onRemove }: SetUpProps) {
    return (
        <>
            <p className="text-sm text-[var(--text-primary)]">{t('password_signin.is_set', 'Set up. Sign in with {{name}}, your password and the code from your app.', { name: signInName })}</p>
            <div className="flex gap-2">
                {canChoose && <button type="button" onClick={onChange} className={`${BUTTON} border border-[var(--border-default)] text-[var(--text-primary)]`}>{t('password_signin.change', 'Change password')}</button>}
                <button type="button" onClick={onRemove} disabled={removing} className={`${BUTTON} border border-[var(--border-default)] text-[var(--error-ink)]`}>
                    {removing && <Loader2 className="w-4 h-4 animate-spin" />} {t('password_signin.remove', 'Turn off password sign-in')}
                </button>
            </div>
        </>
    );
}

/** Which part of the card shows: the form, the set-up state, or neither. */
function cardMode(status: PasswordSignInStatus, editing: boolean, done: boolean): 'form' | 'set' | 'none' {
    const canChoose = status.allowed && status.secondFactor && status.ssoSession;
    if (done) return 'none';
    if (canChoose && (!status.passwordSet || editing)) return 'form';
    return status.passwordSet ? 'set' : 'none';
}

/**
 * Settings › Security for an account made by a work account (Microsoft,
 * Google): sign in from a computer without that account, with the work e-mail
 * address, a password and a code. Shown only when the administrator allowed it
 * for this person. Two-step verification comes first, and the password is
 * chosen only while signed in with the work account.
 */
export default function SecurityPasswordSignIn() {
    const { t } = useTranslation();
    const query = usePasswordSignInStatus();
    const refresh = usePasswordSignInRefresh();
    const [editing, setEditing] = useState(false);
    const [doneFor, setDoneFor] = useState<string | null>(null);
    const [removing, setRemoving] = useState(false);
    const [error, setError] = useState('');
    const status = query.data;
    if (!status?.applies || (!status.allowed && !status.passwordSet)) return null;

    const finished = (name: string | null) => { setDoneFor(name ?? ''); setEditing(false); void refresh(); };
    const remove = async () => {
        setError(''); setRemoving(true);
        try { await removePassword(); setDoneFor(null); void refresh(); } catch (err) { setError(refusalText(t, err)); } finally { setRemoving(false); }
    };
    const signInName = status.signInName ?? '';
    const mode = cardMode(status, editing, doneFor !== null);

    return (
        <div className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-5 space-y-3" data-testid="password-signin-card">
            <div className="flex items-center gap-3">
                <KeyRound className="w-5 h-5 text-[var(--text-muted)]" />
                <div>
                    <div className="text-sm font-semibold text-[var(--text-primary)]">{t('password_signin.title', 'Sign in from another computer')}</div>
                    <div className="text-xs text-[var(--text-muted)]">{t('password_signin.desc', 'Where your work account is not available, sign in with your e-mail address, a password and the code from your app.')}</div>
                </div>
            </div>
            {doneFor !== null && (
                <p role="status" className="text-sm text-[var(--text-primary)] flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[var(--success-ink)]" />
                    {t('password_signin.done', 'Done. On another computer: sign in with {{name}}, this password and the code from your app.', { name: doneFor || signInName })}
                </p>
            )}
            <Explainer status={status} t={t} />
            {mode === 'form' && <ChoosePasswordForm status={status} t={t} onDone={finished} onCancel={status.passwordSet ? () => setEditing(false) : undefined} />}
            {mode === 'set' && (
                <SetUpState t={t} signInName={signInName} canChoose={status.allowed && status.secondFactor && status.ssoSession}
                    removing={removing} onChange={() => { setEditing(true); setDoneFor(null); }} onRemove={remove} />
            )}
            {error && <p role="alert" className="text-sm text-[var(--error-ink)]">{error}</p>}
        </div>
    );
}
