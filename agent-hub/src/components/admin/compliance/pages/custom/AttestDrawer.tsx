import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FileCheck2, History, Paperclip, PenLine, Trash2 } from 'lucide-react';
import { useTranslation, type TranslateParams } from '@/hooks/useTranslation';
import SideDrawer, { DrawerSection, DrawerId, type SideDrawerMode } from '@/components/shared/SideDrawer';
import { API, fetchJson } from '@/api/complianceApi';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { FIELD } from '@/ui/fields';
import { IconButton } from '@/ui/IconButton';
import { SECONDARY_BUTTON } from './FrameworkParts';

/**
 * AttestDrawer — "I declare this item, and here is the evidence".
 *
 * One drawer for the two places the platform records a human verdict against a
 * check it cannot measure: a custom-framework item
 * (`POST /custom/checks/:id/attest`, outcomes compliant | partial |
 * non_compliant | not_applicable) and a Machinery Art. 18 subject
 * (`POST /machinery/subjects/:id/attest`, classifications safety_component |
 * monitoring_only | not_safety_component). The vocabulary is the CALLER's —
 * this file never assumes which of the two it is serving.
 *
 * Evidence: uploaded through the existing `POST /api/compliance/iso/evidence/upload`
 * (multipart, field `file`), which answers `{ uploaded, sha256, filename }`. The
 * attestation then carries an ALLOW-LISTED ref `{ sha256, filename }` — never the
 * File object, never a user record (BFSF-441).
 */

/** What POST /iso/evidence/upload answers with. */
interface UploadedEvidence {
    evidence_id?: string | number | null;
    sha256?: unknown;
    filename?: unknown;
}

/** An allow-listed evidence reference, as the attest routes take it. */
export interface EvidenceRef {
    evidence_id: string | number | null;
    sha256: string;
    filename: string | null;
}

/** The body an attestation is recorded with. */
export interface AttestBody {
    outcome: string | null;
    statement: string | null;
    evidence_refs: EvidenceRef[];
}

/** The parts of a thrown error (or an error body) that name its cause. */
interface AttestErrorBody {
    code?: unknown;
    error?: unknown;
    message?: unknown;
}

/** The evidence-ref shape the attest routes accept. Explicit allow-list, never a spread. */
export function evidenceRef(uploaded: UploadedEvidence | null | undefined): EvidenceRef | null {
    if (!uploaded || typeof uploaded !== 'object') return null;
    const sha256 = typeof uploaded.sha256 === 'string' ? uploaded.sha256 : null;
    if (!sha256) return null;
    return {
        evidence_id: uploaded.evidence_id ?? null,
        sha256,
        filename: typeof uploaded.filename === 'string' ? uploaded.filename : null,
    };
}

/** Upload one file and return its allow-listed evidence ref. */
async function uploadEvidence(file: string | Blob, { checkId = null, subjectId = null, subjectType = 'attachment', note = null }: { checkId?: string | null; subjectId?: string | null; subjectType?: string; note?: string | null } = {}) {
    const form = new FormData();
    form.append('file', file);
    form.append('subject_type', subjectType);
    if (subjectId) form.append('subject_id', subjectId);
    if (checkId) form.append('check_id', checkId);
    if (note) form.append('note', note);
    // No Content-Type header: the browser sets the multipart boundary.
    const body = await fetchJson(`${API}/iso/evidence/upload`, { method: 'POST', body: form });
    return evidenceRef(body);
}

/** A chosen outcome in its tone: the tone's line, its soft fill and its ink. */
const OPTION_ACTIVE: Readonly<Record<string, string>> = Object.freeze({
    success: 'border-[var(--success)] bg-[var(--ui-success-soft)] text-[var(--success-ink)]',
    warning: 'border-[var(--warning)] bg-[var(--ui-warning-soft)] text-[var(--warning-ink)]',
    error: 'border-[var(--error)] bg-[var(--ui-danger-soft)] text-[var(--error-ink)]',
});
const OPTION_ACTIVE_PLAIN = 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-selected)] text-[var(--ui-text)]';
const OPTION_IDLE = 'border-[var(--ui-border)] bg-transparent text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]';

/** Error codes the two attest routes answer with → the sentence the drawer shows. */
const ATTEST_ERRORS: Readonly<Record<string, { key: string; fallback: string }>> = Object.freeze({
    evidence_required: { key: 'compliance.custom_err_evidence_required', fallback: 'This item needs at least one piece of evidence.' },
    invalid_outcome: { key: 'compliance.custom_err_invalid_outcome', fallback: 'That is not a valid outcome.' },
    invalid_subject: { key: 'compliance.mach_err_invalid_subject', fallback: 'This subject cannot be attested.' },
    not_provisioned: { key: 'compliance.mach_err_not_provisioned', fallback: 'The detector is not installed on this deployment.' },
    feature_locked: { key: 'compliance.custom_err_locked', fallback: 'Own frameworks are not included in your plan.' },
});

/** Pure: which sentence belongs to a thrown error / an error body. */
export function attestErrorText(err: unknown, t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string) {
    const body = err as AttestErrorBody | null | undefined;
    const raw = typeof err === 'string' ? err : (body?.code || body?.error || body?.message || '');
    for (const [code, copy] of Object.entries(ATTEST_ERRORS)) {
        if (String(raw).includes(code)) return t(copy.key, copy.fallback);
    }
    return t('compliance.custom_err_attest_failed', 'The attestation could not be recorded.');
}

function formatStamp(value: string | number | Date | null | undefined) {
    const ms = value ? new Date(value).getTime() : NaN;
    if (Number.isNaN(ms)) return '—';
    return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

interface AttestDrawerProps {
    open?: boolean;
    onClose: () => void;
    title: string;
    subtitle?: string | null;
    reference?: string | null;
    options?: readonly { value: string; tone: string; labelKey: string; fallback: string; hintKey?: string; hintFallback?: string }[];
    initialOutcome?: string | null;
    evidenceRequired?: boolean;
    checkId?: string | null;
    subjectId?: string | null;
    uploadSubjectType?: string;
    history?: { id: string; outcome?: string; attested_at: string; classification?: string }[] | null;
    historyFailed?: boolean;
    outcomeLabel?: string | null;
    busy?: boolean;
    uploadsEnabled?: boolean;
    onSubmit?: (body: AttestBody) => unknown;
    mode?: SideDrawerMode;
    width?: number;
    testId?: string;
}

export default function AttestDrawer({
    open = false,
    onClose,
    title,
    subtitle = null,
    reference = null,
    options = [],
    initialOutcome = null,
    evidenceRequired = false,
    checkId = null,
    subjectId = null,
    uploadSubjectType = 'attachment',
    history = null,
    historyFailed = false,
    outcomeLabel = null,
    busy = false,
    // The demo transport (and any deployment without file storage) cannot take
    // a multipart upload. Then the affordance is shown DISABLED with a reason,
    // not hidden: a required-evidence attestation that silently loses its
    // attach button looks like a bug, not like a limit.
    uploadsEnabled = true,
    onSubmit,
    mode = 'overlay',
    width = 420,
    testId = 'attest-drawer',
}: AttestDrawerProps) {
    const { t } = useTranslation();
    const [outcome, setOutcome] = useState<string | null>(initialOutcome);
    const [statement, setStatement] = useState('');
    const [refs, setRefs] = useState<EvidenceRef[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [uploading, setUploading] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!open) return;
        setOutcome(initialOutcome);
        setStatement('');
        setRefs([]);
        setError(null);
    }, [open, initialOutcome, subjectId, checkId]);

    const onFile = useCallback(async (e: React.ChangeEvent<HTMLInputElement, HTMLInputElement>) => {
        const file = e.target?.files?.[0];
        // The input keeps its value otherwise, so the same file cannot be picked twice.
        if (e.target) e.target.value = '';
        if (!file) return;
        setUploading(true);
        setError(null);
        try {
            const ref = await uploadEvidence(file, { checkId, subjectId, subjectType: uploadSubjectType });
            if (ref) setRefs(prev => [...prev, ref]);
            else setError(t('compliance.custom_err_upload', 'The file could not be stored as evidence.'));
        } catch (err) {
            setError(attestErrorText(err, t));
        } finally {
            setUploading(false);
        }
    }, [checkId, subjectId, uploadSubjectType, t]);

    const removeRef = (sha: string) => setRefs(prev => prev.filter(r => r.sha256 !== sha));

    const blocked = !outcome || (evidenceRequired && refs.length === 0);
    const working = saving || busy || uploading;

    const submit = async () => {
        if (blocked || working) return;
        setSaving(true);
        setError(null);
        try {
            await onSubmit?.({ outcome, statement: statement.trim() || null, evidence_refs: refs });
            onClose?.();
        } catch (err) {
            setError(attestErrorText(err, t));
        } finally {
            setSaving(false);
        }
    };

    const historyRows = useMemo(() => (Array.isArray(history) ? history : null), [history]);

    return (
        <SideDrawer
            open={open}
            onClose={onClose}
            mode={mode}
            width={width}
            testId={testId}
            ariaLabel={t('compliance.custom_attest_title', 'Record an attestation')}
            header={(
                <div className="flex flex-col gap-0.5 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                        <PenLine size={16} className="text-[var(--ui-text-muted)] shrink-0" aria-hidden="true" />
                        <span className={cx('font-semibold text-[var(--ui-text)] truncate', TEXT_MD)} title={title} data-testid={`${testId}-title`}>{title}</span>
                    </div>
                    {subtitle && <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{subtitle}</span>}
                    {reference && <DrawerId testId={`${testId}-ref`}>{reference}</DrawerId>}
                </div>
            )}
            footer={(
                <div className="flex items-center gap-2">
                    {error && (
                        <span className={cx('font-medium text-[var(--error-ink)]', TEXT_SM)} data-testid={`${testId}-error`}>{error}</span>
                    )}
                    <Button variant="ghost" className="ml-auto" onClick={onClose} disabled={saving}>
                        {t('common.cancel', 'Cancel')}
                    </Button>
                    <Button
                        variant="primary"
                        icon={FileCheck2}
                        disabled={blocked || working}
                        onClick={submit}
                        data-testid={`${testId}-submit`}
                    >
                        {t('compliance.custom_attest_save', 'Record attestation')}
                    </Button>
                </div>
            )}
        >
            <DrawerSection label={outcomeLabel || t('compliance.custom_attest_outcome', 'Outcome')}>
                <div role="radiogroup" aria-label={outcomeLabel || t('compliance.custom_attest_outcome', 'Outcome')} className="flex flex-col gap-2">
                    {options.map(opt => {
                        const active = outcome === opt.value;
                        const activeLook = (opt.tone && OPTION_ACTIVE[opt.tone]) || OPTION_ACTIVE_PLAIN;
                        return (
                            <button
                                key={opt.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                onClick={() => setOutcome(opt.value)}
                                className={cx('text-left px-3 py-2 rounded-[var(--ui-radius-md)] border flex flex-col gap-0.5 transition-colors', TEXT_MD, FOCUS_RING, active ? activeLook : OPTION_IDLE)}
                                data-testid={`${testId}-option`}
                                data-value={opt.value}
                                data-active={active ? 'true' : 'false'}
                            >
                                <span className="font-medium">{t(opt.labelKey, opt.fallback)}</span>
                                {opt.hintKey && <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t(opt.hintKey, opt.hintFallback || '')}</span>}
                            </button>
                        );
                    })}
                </div>
            </DrawerSection>

            <DrawerSection label={t('compliance.custom_attest_statement', 'Statement')} hint={t('compliance.custom_attest_statement_hint', 'what you checked, and how')}>
                <textarea
                    value={statement}
                    onChange={(e) => setStatement(e.target.value)}
                    rows={4}
                    className={cx(FIELD, 'h-auto w-full py-2 resize-y')}
                    placeholder={t('compliance.custom_attest_statement_ph', 'For example: reviewed the supplier contract on 3 September; clause 8 covers the notification term.')}
                    data-testid={`${testId}-statement`}
                />
            </DrawerSection>

            <AttestDrawerDrawerSection t={t} evidenceRequired={evidenceRequired} refs={refs} testId={testId} removeRef={removeRef} uploadsEnabled={uploadsEnabled} uploading={uploading} onFile={onFile} />

            <DrawerSection label={t('compliance.custom_attest_history', 'Earlier attestations')}>
                {historyFailed ? (
                    <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-history-failed`}>
                        {t('compliance.custom_history_failed', 'The history could not be read.')}
                    </span>
                ) : historyRows === null ? (
                    <span className={cx('text-[var(--ui-text-muted)] animate-pulse', TEXT_SM)}>{t('common.loading', 'Loading...')}</span>
                ) : historyRows.length === 0 ? (
                    <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-history-empty`}>
                        {t('compliance.custom_history_empty', 'Nothing recorded yet.')}
                    </span>
                ) : (
                    <ul className="m-0 p-0 list-none flex flex-col gap-1.5">
                        {historyRows.map(h => {
                            const value = h.classification || h.outcome || null;
                            const opt = options.find(o => o.value === value) || null;
                            return (
                                <li key={h.id} className={cx('flex items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-history-row`}>
                                    <History size={14} className="text-[var(--ui-text-subtle)] shrink-0" aria-hidden="true" />
                                    <span className="font-medium" data-value={value || undefined}>{opt ? t(opt.labelKey, opt.fallback) : (value || '—')}</span>
                                    <span className={cx('ml-auto tabular-nums text-[var(--ui-text-subtle)]', TEXT_XS)}>{formatStamp(h.attested_at)}</span>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </DrawerSection>
        </SideDrawer>
    );
}

function AttestDrawerDrawerSection({ t, evidenceRequired, refs, testId, removeRef, uploadsEnabled, uploading, onFile }: { t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; evidenceRequired: boolean; refs: EvidenceRef[]; testId: string; removeRef: (sha: string) => void; uploadsEnabled: boolean; uploading: boolean; onFile: (e: React.ChangeEvent<HTMLInputElement, HTMLInputElement>) => Promise<void>; }) {
    return <DrawerSection
        label={t('compliance.custom_attest_evidence', 'Evidence')}
        hint={evidenceRequired ? t('compliance.custom_attest_evidence_required', 'required for this item') : t('compliance.custom_attest_evidence_optional', 'optional')}
    >
        <div className="flex flex-col gap-2">
            {refs.map(r => (
                <div key={r.sha256} className={cx('flex items-center gap-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] pl-3 pr-1 py-1', TEXT_SM)} data-testid={`${testId}-ref-row`}>
                    <Paperclip size={14} className="text-[var(--ui-text-muted)] shrink-0" aria-hidden="true" />
                    <span className="truncate" title={r.filename || undefined}>{r.filename || t('compliance.custom_attest_evidence_file', 'file')}</span>
                    <span className={cx('font-mono text-[var(--ui-text-subtle)] truncate', TEXT_XS)}>{r.sha256.slice(0, 12)}</span>
                    <IconButton
                        icon={Trash2}
                        size="sm"
                        className="ml-auto"
                        label={t('common.remove', 'Remove')}
                        onClick={() => removeRef(r.sha256)}
                        data-testid={`${testId}-ref-remove`}
                    />
                </div>
            ))}
            <label
                className={cx(SECONDARY_BUTTON, 'w-fit', uploadsEnabled ? 'cursor-pointer' : 'cursor-not-allowed opacity-50')}
                title={uploadsEnabled ? undefined : t('compliance.custom_attest_upload_unavailable', 'Attaching a file is not available here.')}
                data-testid={`${testId}-upload-label`}
            >
                <Paperclip aria-hidden="true" />
                {uploading ? t('compliance.custom_attest_uploading', 'Uploading…') : t('compliance.custom_attest_upload', 'Attach evidence')}
                <input
                    type="file"
                    className="hidden"
                    onChange={onFile}
                    disabled={uploading || !uploadsEnabled}
                    data-testid={`${testId}-upload`} />
            </label>
            {!uploadsEnabled && (
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-upload-unavailable`}>
                    {t('compliance.custom_attest_upload_unavailable', 'Attaching a file is not available here.')}
                </span>
            )}
            {evidenceRequired && refs.length === 0 && (
                <span className={cx('text-[var(--warning-ink)]', TEXT_SM)} data-testid={`${testId}-evidence-warning`}>
                    {t('compliance.custom_err_evidence_required', 'This item needs at least one piece of evidence.')}
                </span>
            )}
        </div>
    </DrawerSection>;
}
