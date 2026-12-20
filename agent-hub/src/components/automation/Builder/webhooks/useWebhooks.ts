import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiJson, apiRequest } from '@/api/typedRequest';
import useAutomationApi from '@/hooks/useAutomationApi';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { useBuilderConfirm } from '../BuilderConfirmContext';
import { WebhookActions } from './webhookContext';
import useWebhookSecrets from './useWebhookSecrets';
import type { WebhookDelivery } from './WebhookDeliveries';

export { webhookUrl, isHeaderToken, maskSecret, buildCurlSnippet, buildTokenCurlSnippet } from './webhookExamples';

/** How a caller proves itself: it signs (the default), or sends a fixed token in a header. */
export type WebhookAuthMode = 'hmac' | 'header_token';

/** One inbound webhook row, as the server lists it. */
export interface Webhook {
    id: string;
    url?: string;
    name?: string;
    lastSeenAt?: string | number | null;
    state?: 'active' | 'paused' | 'unpublished';
    secret?: string;
    /** Absent on rows from an older server: those are signed. */
    authMode?: WebhookAuthMode;
    triggerStepId?: string | null;
    /** While the secret from before the last rotation is still accepted: until when. */
    previousValidUntil?: string | null;
    /** The newest deliveries to this address: what became of each, never a body. */
    deliveries?: WebhookDelivery[];
    testAddress?: TestAddress;
}

export interface AutomationLike {
    id?: string | null;
    draftRevision?: string;
    definition?: { trigger?: { id?: string; kind?: string; label?: string } | null; triggers?: { id?: string; kind?: string; label?: string }[] } | null;
}

type TestAddress = { id: string; url: string; expiresAt: string };
type Change = { kind: 'create'; mode: WebhookAuthMode }
    | { kind: 'rotate' | 'remove' | 'startTest' | 'stopTest'; row: Webhook };

const credentialIds = (rows: Webhook[]) => rows.flatMap(row => row.testAddress ? [row.id, row.testAddress.id] : [row.id]);

async function testAddress(id: string, change: Exclude<Change, { kind: 'create' }>, expectedRevision?: string) {
    const params = { id, slug: change.row.id };
    if (change.kind === 'stopTest') {
        const testId = change.row.testAddress?.id;
        if (testId) await apiRequest('DELETE /api/automation/{id}/webhook/{slug}/test-address/{testId}', { params: { ...params, testId } });
        return null;
    }
    const result: TestAddress & { secret: string } = await apiJson('POST /api/automation/{id}/webhook/{slug}/test-address', {
        params, body: { expectedRevision },
    });
    if (!result.id || !result.secret || !result.url || !result.expiresAt) throw new Error('Test address incomplete');
    return result;
}

function confirmOptions(t: TranslateFn, change: Change) {
    return change.kind === 'rotate' ? {
        title: t('automation_webhook_log.rotate.title', 'Renew this secret?'),
        description: t('automation_webhook_log.rotate.hint', 'Update the sender with the new secret. Depending on your settings the previous secret may stop working immediately.'),
        confirmLabel: t('automations.settings.webhook_renew', 'Renew secret'),
        destructive: true,
    } : {
        title: t('automation_webhook_log.delete.title', 'Revoke this webhook?'),
        description: t('automation_webhook_log.delete.hint', 'This URL will stop accepting requests immediately. Its delivery log will be removed.'),
        confirmLabel: t('automations.settings.webhook_revoke', 'Revoke'),
        destructive: true,
    };
}

function metadata(row: Webhook): Webhook {
    const clean = { ...row };
    delete clean.secret;
    return clean;
}

type Api = ReturnType<typeof useAutomationApi>;

async function issue(api: Api, id: string, change: Change, triggerStepId: string | null, revision?: string) {
    if (change.kind === 'startTest' || change.kind === 'stopTest') return testAddress(id, change, revision);
    if (change.kind === 'remove') {
        await api.deleteWebhook(id, change.row.id);
        return null;
    }
    const result = change.kind === 'create'
        ? await api.createWebhook(id, triggerStepId, change.mode, revision)
        : await api.rotateWebhook(id, change.row.id);
    const row = (result as { webhook?: Webhook } | null)?.webhook;
    if (!row?.id || !row.secret) throw new Error('Webhook response incomplete');
    return row;
}

function useAddressList(api: Api, id: AutomationLike['id']) {
    const [rows, setRows] = useState<Webhook[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadFailed, setLoadFailed] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const { keepSecrets, rememberSecret, ...controls } = useWebhookSecrets(setErrorMsg);
    const epoch = useRef(0);
    const invalidate = useCallback(() => ++epoch.current, []);

    const reload = useCallback(async () => {
        if (!id) return;
        const request = invalidate();
        setLoading(true);
        try {
            const response = await api.listWebhooks(id) as { webhooks?: Webhook[] };
            if (request !== epoch.current) return;
            if (!Array.isArray(response?.webhooks)) throw new Error('Webhook list incomplete');
            const list = response.webhooks.map(metadata);
            setRows(list);
            keepSecrets(credentialIds(list));
            setLoadFailed(false);
            setErrorMsg(null);
        } catch (error) {
            if (request !== epoch.current) return;
            if ([401, 403, 404].includes((error as { status: number }).status)) {
                setRows([]);
                keepSecrets([]);
            }
            setLoadFailed(true);
        } finally {
            if (request === epoch.current) setLoading(false);
        }
    }, [api, id, keepSecrets, invalidate]);

    useEffect(() => {
        void reload();
        return () => { invalidate(); };
    }, [reload, invalidate]);

    useEffect(() => {
        const deadline = Math.min(...rows.flatMap(row => row.testAddress ? [Date.parse(row.testAddress.expiresAt)] : []));
        if (!Number.isFinite(deadline)) return;
        const timer = setTimeout(() => {
            const updated = rows.map(row => row.testAddress && Date.parse(row.testAddress.expiresAt) <= deadline
                ? { ...row, testAddress: undefined } : row);
            setRows(updated);
            keepSecrets(credentialIds(updated));
        }, Math.max(0, deadline - Date.now()));
        return () => clearTimeout(timer);
    }, [rows, keepSecrets]);

    return { rows, setRows, loading, loadFailed, setLoadFailed, errorMsg, setErrorMsg, epoch, keepSecrets, rememberSecret, controls, reload };
}

/** The manager is keyed by automation and trigger. Ignore callbacks from a closed panel,
 * including a confirmation answered after the author has moved to another workflow. */
export default function useWebhooks(automation: AutomationLike, triggerStepId: string | null) {
    const id = automation.id;
    const { t } = useTranslation();
    const api = useAutomationApi();
    const confirmAction = useBuilderConfirm();
    const editor = useContext(WebhookActions);
    const [pending, setPending] = useState<Change['kind'] | null>(null);
    const writing = useRef(false);
    const { rows, setRows, loading, loadFailed, setLoadFailed, errorMsg, setErrorMsg, epoch, keepSecrets, rememberSecret, controls, reload } = useAddressList(api, id);

    const applyChange = (change: Change, row: Webhook | (TestAddress & { secret: string }) | null) => {
        if (change.kind === 'startTest' || change.kind === 'stopTest') {
            const address = row && 'expiresAt' in row ? { id: row.id, url: row.url, expiresAt: row.expiresAt } : undefined;
            const updated = rows.map(w => w.id === change.row.id ? { ...w, testAddress: address } : w);
            setRows(updated);
            keepSecrets(credentialIds(updated));
            if (row?.secret) rememberSecret(row.id, row.secret);
        } else if (change.kind === 'remove') {
            setRows(prev => prev.filter(w => w.id !== change.row.id));
            keepSecrets(credentialIds(rows.filter(w => w.id !== change.row.id)));
        } else if (row?.secret) {
            // Preserve the one-time response even if the subsequent list GET fails.
            const saved = change.kind === 'rotate' ? { ...change.row, testAddress: undefined, ...metadata(row) } : metadata(row);
            setRows(prev => [saved, ...prev.filter(w => w.id !== row.id)]);
            rememberSecret(row.id, row.secret);
        }
    };

    const review = async () => (await editor?.prepare())?.draftRevision ?? automation.draftRevision;

    const changeAddress = async (change: Change) => {
        if (!id || loading || loadFailed || writing.current) return;
        writing.current = true;
        setPending(change.kind);
        setErrorMsg(null);
        const request = epoch.current;
        try {
            if ((change.kind === 'rotate' || change.kind === 'remove') && !await confirmAction(confirmOptions(t, change))) return;
            if (request !== epoch.current) return;
            const revision = change.kind === 'create' || change.kind === 'startTest' ? await review() : undefined;
            if (request !== epoch.current) return;
            const row = await issue(api, id, change, triggerStepId, revision);
            if (request !== epoch.current) return;
            applyChange(change, row);
            await reload();
        } catch {
            if (request !== epoch.current) return;
            setErrorMsg(t('automation_webhook_log.change_failed', 'Could not confirm the change. Refresh the list before trying again.'));
            setLoadFailed(true);
        } finally {
            writing.current = false;
            setPending(null);
        }
    };

    const primary = automation.definition?.trigger?.id === triggerStepId;
    const webhooks = rows.filter(w => !triggerStepId || w.triggerStepId === triggerStepId || (primary && !w.triggerStepId));
    return {
        ...controls, webhooks, loading, loadFailed, errorMsg,
        creating: pending === 'create', disabled: loading || loadFailed || !!pending,
        reload: () => { if (!writing.current) void reload(); },
        create: (mode: WebhookAuthMode) => changeAddress({ kind: 'create', mode }),
        rotate: (row: Webhook) => changeAddress({ kind: 'rotate', row }),
        remove: (row: Webhook) => changeAddress({ kind: 'remove', row }),
        startTest: (row: Webhook) => changeAddress({ kind: 'startTest', row }),
        stopTest: (row: Webhook) => changeAddress({ kind: 'stopTest', row }),
    };
}
