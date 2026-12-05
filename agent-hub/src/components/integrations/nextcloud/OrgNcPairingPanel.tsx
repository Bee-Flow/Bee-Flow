import { Copy, Check, RefreshCw, Trash2, ServerCog } from 'lucide-react';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import useConfirm from '../../shared/useConfirm';
import { useTranslation } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { logger } from '@/utils/logger';
import { ApiError, RefusedError, errorBody } from '@/api/mutate';
import { apiRequest } from '@/api/typedRequest';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface PairingCode {
    id: string;
    /** Null for a stored code: the server keeps a hash and shows a code once, when it is generated. */
    code: string | null;
    expiresAt?: string;
}

/**
 * "Pair a new Nextcloud" admin panel.
 *
 * Use case: a customer already has a Bee Flow org (subscription + users +
 * knowledge base), and they install Bee Flow on a brand-new Nextcloud
 * instance — different `instanceId`, different admin email. Without a
 * deliberate pairing step, the connector would auto-create a second org
 * and the customer ends up with two split-brain Bee Flows.
 *
 * Flow:
 *   - Click "Generate pairing code" → SaaS mints an 8-char human-readable
 *     code (15-min TTL) and shows it here.
 *   - A Nextcloud admin enters it on the connector's setup page ("Bind to
 *     existing organisation"), or, on a first install, gives it as the
 *     install-time value BEEFLOW_PAIRING_CODE (deploy options, or
 *     `occ app_api:app:register ... --env`). AppAPI has no command that
 *     changes a value of an installed app.
 *   - Connector includes the code as `X-Beeflow-Pairing-Code` header on
 *     its bootstrap call; SaaS validates + binds + returns the tenantKey
 *     for THIS existing org. No fresh-org creation, no separate approval —
 *     the code IS the approval.
 *
 * Codes are one-shot and disappear from this list as soon as redeemed.
 */
const PAIRING_CODES_KEY = ['orgAdmin', 'ncPairingCodes'] as const;
const COMMAND_BLOCK = cx('m-0 overflow-x-auto rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2 text-[var(--ui-text)]', TEXT_XS);
const NO_CODES: PairingCode[] = [];

async function readPairingCodes(): Promise<PairingCode[]> {
    let res: Response;
    try {
        res = await apiRequest('GET /auth/admin/nc-bindings/pairing-codes');
    } catch (err) {
        if (!(err instanceof RefusedError)) throw err;
        throw new Error(`HTTP ${err.status}`, { cause: err });
    }
    const data = await res.json();
    return data.codes || [];
}

/** The connector's setup page, by deploy daemon (docs/docs/connector/setup-picker.md). */
const SETUP_PAGE_ADDRESSES = `https://<your-nextcloud>/exapps/bee_flow/setup
https://<your-nextcloud>/index.php/apps/app_api/proxy/bee_flow/setup`;
/** The code as an install-time value, on a first install (mobile pairingCommands says the same). */
const AT_INSTALL_COMMAND = 'occ app_api:app:register bee_flow <daemon> --env BEEFLOW_PAIRING_CODE=<CODE>';

/** The time left on a code ("12m 05s"), '' without an expiry, null once it has expired. */
function timeLeft(expiresAt: string | undefined): string | null {
    if (!expiresAt) return '';
    const ms = new Date(expiresAt).getTime() - Date.now();
    if (ms <= 0) return null;
    const min = Math.floor(ms / 60_000);
    const sec = Math.floor((ms % 60_000) / 1000);
    return `${min}m ${sec.toString().padStart(2, '0')}s`;
}

const OrgNcPairingPanel = () => {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const [justCopiedId, setJustCopiedId] = useState<string | null>(null);
    // Codes generated in this view, by id: the only time a code is readable.
    const [generated, setGenerated] = useState<Record<string, string>>({});
    // A write's failure; a failed read is the query's own error.
    const [writeError, setWriteError] = useState<string | null>(null);

    const queryClient = useQueryClient();
    const query = useQuery<PairingCode[]>({
        queryKey: PAIRING_CODES_KEY,
        staleTime: 0,
        retry: false,
        queryFn: readPairingCodes,
    });
    const codes = query.data ?? NO_CODES;
    const loading = query.isFetching;
    const error = writeError || (query.error ? messageOf(query.error, t('nc_pairing.load_failed', 'Failed to load pairing codes')) : null);
    const refresh = () => queryClient.invalidateQueries({ queryKey: PAIRING_CODES_KEY });
    const reload = () => { setWriteError(null); void refresh(); };

    const generateCode = useMutation({
        mutationFn: async () => {
            try {
                const res = await apiRequest('POST /auth/admin/nc-bindings/generate-pairing-code', { body: {} });
                return await res.json().catch(() => ({})) as { id?: string; code?: string };
            } catch (err) {
                if (!(err instanceof RefusedError)) throw err;
                const data = errorBody(err) ?? {};
                throw new Error(data?.error || `HTTP ${err.status}`, { cause: err });
            }
        },
        onMutate: () => setWriteError(null),
        onSuccess: async (data) => {
            if (data.id && data.code) setGenerated((prev) => ({ ...prev, [data.id as string]: data.code as string }));
            await refresh();
        },
        onError: (e) => setWriteError(messageOf(e, t('nc_pairing.generate_failed', 'Failed to generate pairing code'))),
    });
    const generating = generateCode.isPending;
    const generate = () => generateCode.mutate();

    const revokeCode = useMutation({
        mutationFn: async (id: string) => {
            try {
                await apiRequest('DELETE /auth/admin/nc-bindings/pairing-codes/{id}', { params: { id } });
            } catch (err) {
                if (!(err instanceof ApiError)) throw err;
                throw new Error(`HTTP ${err.status}`, { cause: err });
            }
        },
        onSuccess: () => refresh(),
        onError: (e) => setWriteError(messageOf(e, t('nc_pairing.revoke_failed', 'Failed to revoke'))),
    });
    const revoke = async (id: string) => {
        if (!(await confirm({
            title: t('nc_pairing.revoke_title', 'Revoke this pairing code?'),
            description: t('nc_pairing.revoke_description', 'Anyone who has it will no longer be able to use it.'),
            confirmLabel: t('nc_pairing.revoke_confirm', 'Revoke'),
            destructive: true,
        }))) return;
        revokeCode.mutate(id);
    };

    const copy = async (id: string, code: string) => {
        try {
            await navigator.clipboard.writeText(code);
            setJustCopiedId(id);
            setTimeout(() => setJustCopiedId((curr: string | null) => curr === id ? null : curr), 1500);
        } catch (err) { logger.debug('clipboard denied — ignore', err); }
    };
    const countdownText = (expiresAt: string | undefined) => {
        const left = timeLeft(expiresAt);
        if (left === null) return t('nc_pairing.expired', 'expired');
        return left ? t('nc_pairing.time_left', '{left} remaining', { left }) : '';
    };

    return (
        <div className="mb-4 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-5">
            <div className="mb-4 flex items-start gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]">
                    <ServerCog className="size-5 text-[var(--ui-text-muted)]" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                    <h3 className="m-0 mb-1 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                        {t('integ.org_nc_pairing_pair_a_new_nextcloud', 'Pair a new Nextcloud')}
                    </h3>
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                        {t('nc_pairing.intro', 'Generate a one-shot code, then enter it on the setup page of the Bee Flow connector on the new Nextcloud. The code binds that Nextcloud to this same Bee Flow organisation instead of creating a new one.')}
                    </p>
                </div>
            </div>

            {error && (
                <div className="mb-3">
                    <Banner tone="danger" message={error} />
                </div>
            )}

            <div className="flex items-center gap-2 mb-3">
                <Button variant="primary" onClick={generate} disabled={generating}>
                    {generating ? t('nc_pairing.generating', 'Generating…') : t('nc_pairing.generate', 'Generate pairing code')}
                </Button>
                <IconButton icon={RefreshCw} label={t('integ.org_nc_pairing_refresh', 'Refresh')} onClick={reload} disabled={loading} />
            </div>

            {codes.length === 0 ? (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('integ.org_nc_pairing_no_active_pairing_codes_generated', 'No active pairing codes. Generated codes live for 15 minutes and disappear after use.')}
                </p>
            ) : (
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                    {codes.map((c: PairingCode) => {
                        const shown = c.code || generated[c.id] || null;
                        return (
                        <li key={c.id} className="flex items-center gap-3 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] px-3 py-2">
                            <code className="font-mono text-[length:var(--ui-text-lg)] font-semibold tracking-wider text-[var(--ui-text)]">
                                {shown || '••••-••••'}
                            </code>
                            <span className={cx('flex-1 text-[var(--ui-text-muted)]', TEXT_XS)}>
                                {countdownText(c.expiresAt)}
                                {!shown && ` · ${t('integ.org_nc_pairing_shown_once', 'Shown once, right after it is generated')}`}
                            </span>
                            {shown && (
                                <IconButton
                                    size="sm"
                                    icon={justCopiedId === c.id ? Check : Copy}
                                    label={justCopiedId === c.id ? t('nc_pairing.copied', 'Copied!') : t('nc_pairing.copy', 'Copy')}
                                    onClick={() => copy(c.id, shown)}
                                />
                            )}
                            <IconButton size="sm" icon={Trash2} label={t('integ.org_nc_pairing_revoke', 'Revoke')} onClick={() => revoke(c.id)} />
                        </li>
                        );
                    })}
                </ul>
            )}

            <details className={cx('mt-4', TEXT_SM)}>
                <summary className={cx('cursor-pointer rounded font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]', FOCUS_RING)}>
                    {t('integ.org_nc_pairing_how_to_use_this_code_on_the_new', 'How to use this code on the new Nextcloud')}
                </summary>
                <div className="mt-2 flex flex-col gap-2 pl-3 text-[var(--ui-text-muted)]">
                    <p>{t('nc_pairing.howto_setup_page', "As a Nextcloud administrator, open Bee Flow from the Nextcloud top bar, or open the connector's setup page:")}</p>
                    <pre className={COMMAND_BLOCK}>{SETUP_PAGE_ADDRESSES}</pre>
                    <p>{t('nc_pairing.howto_enter_code', 'Enter the code under Bind to existing organisation and press Apply pairing code. On a self-hosted server you can also enter it in the Pairing code field when you choose the server. Nothing has to be installed again.')}</p>
                    <p>{t('nc_pairing.howto_at_install', 'Installing the connector on that Nextcloud for the first time? You can also give the code at install, in the deploy options or with:')}</p>
                    <pre className={COMMAND_BLOCK}>{AT_INSTALL_COMMAND}</pre>
                    <p>{t('nc_pairing.howto_result', 'The connector redeems the code once and binds this Nextcloud to your existing Bee Flow organisation. A code that has expired or was already used changes nothing: generate a new one.')}</p>
                </div>
            </details>
            {confirmDialog}
        </div>
    );
};

export default OrgNcPairingPanel;
