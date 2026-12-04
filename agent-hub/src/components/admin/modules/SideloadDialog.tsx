import { CheckCircle2, FileUp, KeyRound, Upload, X } from 'lucide-react';
import React, { useRef, useState } from 'react';
import PermissionConsentDialog from './PermissionConsentDialog';
import { normalizePermissions } from './permissionCopy';
import type { ModulePermission } from './permissionCopy';
import { useActivateStaged, useOfflineGrant, useSideloadModule } from '@/api/queries/modules';
import type { SideloadResponse } from '@/api/queries/modules.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import Modal from '../../shared/Modal';
import { ALERT_ERROR, ALERT_WARNING } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';
import { errorBodyRecord, errorMessage, errorStatus } from '@/utils/caughtError';

interface SideloadResult {
    version: string;
    requiresRestart: boolean;
    activated?: boolean;
}

interface SideloadDialogProps {
    onClose: () => void;
    onDone?: (res: unknown) => void;
}

/** The package is in: its version, and whether the server needs a restart. */
function SideloadSuccess({ result, onClose, t }: { result: SideloadResult; onClose: () => void; t: TranslateFn }) {
    return (
        <>
            <div className={cx('flex items-center gap-2 text-[var(--ui-text)]', TEXT_MD)} data-testid="sideload-success">
                <CheckCircle2 className="size-4 text-[var(--ui-success)]" aria-hidden="true" />
                {result.activated
                    ? t('modules.sideload_activated', { version: result.version })
                    : t('modules.sideload_success', { version: result.version })}
            </div>
            {result.requiresRestart && (
                <p className={ALERT_WARNING}>
                    {t('modules.sideload_restart_required')}
                </p>
            )}
            <div className="flex justify-end pt-1">
                <Button variant="primary" onClick={onClose}>
                    {t('modules.close')}
                </Button>
            </div>
        </>
    );
}

// Enterprise sideload: upload a raw .bfmod package. Two recoverable detours:
//   402 offline_grant_required → pick + apply a .bfgrant JSON, then
//        activate-staged brings the already-stored package up;
//   409 consent_required     → permission consent dialog, then retry the
//        upload with acceptedPermissions (query param — body is the package).
export default function SideloadDialog({ onClose, onDone }: SideloadDialogProps) {
    const { t } = useTranslation();
    const sideload = useSideloadModule();
    const offlineGrant = useOfflineGrant();
    const activateStaged = useActivateStaged();

    const fileRef = useRef<HTMLInputElement>(null);
    const grantRef = useRef<HTMLInputElement>(null);
    const [file, setFile] = useState<File | null>(null);          // File (.bfmod)
    const [error, setError] = useState<string | null>(null);        // user-facing text
    const [needGrant, setNeedGrant] = useState(false);
    const [consent, setConsent] = useState<ModulePermission[] | null>(null);    // [{id,reason?}] | null
    const [result, setResult] = useState<SideloadResult | null>(null);      // { version, requiresRestart, activated? }

    const busy = sideload.isPending || offlineGrant.isPending || activateStaged.isPending;

    const errText = (e: unknown) => {
        const slug = errorBodyRecord(e)?.error || errorMessage(e);
        if (slug === 'package_verify_failed') return t('modules.sideload_verify_failed');
        if (slug === 'module_id_conflict') return t('modules.sideload_id_conflict');
        if (slug === 'incompatible') return t('modules.sideload_incompatible');
        if (slug === 'install_in_progress') return t('modules.error_install_in_progress');
        return t('modules.sideload_failed');
    };

    const doSideload = (acceptedPermissions: string[] | null = null) => {
        if (!file) return;
        setError(null);
        sideload.mutate({ file, acceptedPermissions: acceptedPermissions || undefined }, {
            onSuccess: (res: SideloadResponse | null) => {
                setResult({ version: res?.version || '', requiresRestart: !!res?.requiresRestart });
                onDone?.(res);
            },
            onError: (e: Error) => {
                if (errorStatus(e) === 402 || errorBodyRecord(e)?.error === 'offline_grant_required') { setNeedGrant(true); return; }
                const missing = errorBodyRecord(e)?.error === 'consent_required' ? (errorBodyRecord(e)?.missingPermissions || []) : null;
                if (missing) { setConsent(normalizePermissions(missing)); return; }
                setError(errText(e));
            },
        });
    };

    const applyGrant = async (grantFile: File) => {
        setError(null);
        let grant: Record<string, unknown> | null = null;
        try { grant = JSON.parse(await grantFile.text()); } catch { grant = null; }
        const moduleId = grant && (grant.module_id || grant.moduleId || grant.sub);
        if (!grant || !moduleId) {
            setError(t('modules.sideload_grant_invalid'));
            return;
        }
        offlineGrant.mutate({ id: String(moduleId), grant }, {
            onSuccess: () => {
                // The package was already verified + staged by the 402'd upload;
                // the grant unlocks it — bring it up.
                activateStaged.mutate({ id: String(moduleId) }, {
                    onSuccess: (res: { version: string } | null) => {
                        setNeedGrant(false);
                        setResult({ version: res?.version || '', requiresRestart: false, activated: true });
                        onDone?.(res);
                    },
                    onError: (e: Error) => {
                        if (errorStatus(e) === 404 || errorBodyRecord(e)?.error === 'no_staged_version') {
                            // Grant applied but nothing staged — re-run the upload.
                            setNeedGrant(false);
                            doSideload();
                            return;
                        }
                        setError(t('modules.activate_staged_failed'));
                    },
                });
            },
            onError: () => setError(t('modules.sideload_grant_invalid')),
        });
    };

    return (
        <>
            {consent && (
                <PermissionConsentDialog
                    module={{ id: file?.name || 'package', name: file?.name || 'package' }}
                    permissions={consent}
                    mode="install"
                    busy={busy}
                    onCancel={() => setConsent(null)}
                    onAccept={(ids: string[]) => { setConsent(null); doSideload(ids); }}
                />
            )}
            <Modal
                open
                onClose={onClose}
                size="md"
                data-testid="sideload-dialog"
                disableBackdropClose={busy}
                disableEscapeClose={busy}
                title={
                    <span className="flex items-center gap-2">
                        <FileUp className="size-4 text-[var(--ui-text-muted)]" aria-hidden="true" />
                        {t('modules.sideload_title')}
                    </span>
                }
                headerActions={
                    <IconButton icon={X} size="sm" label={t('modules.close')} onClick={onClose} disabled={busy} />
                }
            >
                <div className="space-y-3">
                    {result ? (
                        <SideloadSuccess result={result} onClose={onClose} t={t} />
                    ) : needGrant ? (
                        <>
                            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                                {t('modules.sideload_grant_needed')}
                            </p>
                            {error && <div className={ALERT_ERROR} role="alert">{error}</div>}
                            <input
                                ref={grantRef}
                                type="file"
                                accept=".bfgrant,application/json,.json"
                                className="hidden"
                                onChange={(e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; if (f) applyGrant(f); e.target.value = ''; }}
                            />
                            <div className="flex items-center justify-end gap-2 pt-1">
                                <Button variant="secondary" onClick={onClose} disabled={busy}>
                                    {t('modules.cancel')}
                                </Button>
                                <Button
                                    variant="primary"
                                    icon={KeyRound}
                                    busy={busy}
                                    onClick={() => grantRef.current?.click()}
                                    data-testid="sideload-pick-grant"
                                >
                                    {t('modules.sideload_pick_grant')}
                                </Button>
                            </div>
                        </>
                    ) : (
                        <>
                            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                                {t('modules.sideload_body')}
                            </p>
                            {error && <div className={ALERT_ERROR} role="alert">{error}</div>}
                            <input
                                ref={fileRef}
                                type="file"
                                accept=".bfmod,application/octet-stream,application/zip"
                                className="hidden"
                                onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setFile(e.target.files?.[0] || null); setError(null); }}
                            />
                            <button
                                onClick={() => fileRef.current?.click()}
                                disabled={busy}
                                className={cx(
                                    'flex w-full items-center justify-center gap-2 rounded-[var(--ui-radius-md)] border border-dashed border-[var(--ui-border-strong)] px-3 py-3 transition-colors hover:bg-[var(--ui-bg-subtle)] disabled:opacity-50',
                                    file ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]',
                                    TEXT_MD, FOCUS_RING,
                                )}
                                data-testid="sideload-pick-file"
                            >
                                <FileUp className="size-4" aria-hidden="true" />
                                {file ? file.name : t('modules.sideload_pick')}
                            </button>
                            <div className="flex items-center justify-end gap-2 pt-1">
                                <Button variant="secondary" onClick={onClose} disabled={busy}>
                                    {t('modules.cancel')}
                                </Button>
                                <Button
                                    variant="primary"
                                    icon={Upload}
                                    busy={busy}
                                    onClick={() => doSideload()}
                                    disabled={!file}
                                    data-testid="sideload-submit"
                                >
                                    {t('modules.sideload_submit')}
                                </Button>
                            </div>
                        </>
                    )}
                </div>
            </Modal>
        </>
    );
}
