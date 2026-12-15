/**
 * The webhook trigger's endpoint, inside the trigger's own editor — the web's
 * TriggerWebhookPanel (BFSF-320): a node that exists to receive a POST says
 * where to POST. Scoped to THIS trigger node, so an automation with several
 * webhook triggers shows each its own URL.
 *
 * Only an explicit request creates a credential. The create saves the
 * draft first because the server checks the stored definition.
 */

import React, { useState } from 'react';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import type { FlowWebhook } from '@/features/flow-editor/api';
import { useFlowId, useFlowWebhooks } from '@/features/flow-editor/hooks';
import { useConfirm } from '@/shared/patterns';
import { Banner, Button, Spinner, useToast } from '@/shared/ui';

import { AddButton } from '../shared/AddButton';
import { Note } from '../shared/Note';
import type { StepEditorProps } from '../types';
import { webhooksFor } from './webhook';
import { WebhookRow } from './WebhookRow';

function useSecrets() {
    const [secrets, setSecrets] = useState<Record<string, string>>({});
    const remember = (wh: FlowWebhook | null | undefined) => {
        if (wh?.secret) setSecrets((prev) => ({ ...prev, [wh.id]: wh.secret as string }));
    };
    return { secrets, remember };
}

/** Create the first address or request another one. */
function Footer({ empty, busy, onMake, disabled }: { empty: boolean; busy: boolean; onMake: () => void; disabled: boolean }) {
    const t = useTranslation();
    if (empty && busy) return <Spinner />;
    if (empty) {
        return (
            <Button
                size="sm"
                variant="secondary"
                iconName="Webhook"
                label={t('automations.trigger_webhook_panel.generate_a_webhook_url', 'Generate a webhook URL')}
                onPress={onMake}
                disabled={disabled}
                testID="webhook-generate"
            />
        );
    }
    return <AddButton label={t('automations.settings.webhook_create', 'Create webhook')} onPress={onMake} disabled={disabled || busy} />;
}

export function WebhookPanel({ step, ctx }: StepEditorProps) {
    const t = useTranslation();
    const confirm = useConfirm();
    const { toast } = useToast();
    const id = useFlowId(ctx.flowKey);
    const { list, create, rotate, remove } = useFlowWebhooks(ctx.flowKey);
    const { secrets, remember } = useSecrets();
    const stepId = String(step.id);
    const rows = webhooksFor(list.data ?? [], stepId, ctx.definition.trigger?.id);
    const error = create.error ?? rotate.error ?? remove.error ?? list.error;

    const make = () => create.mutate(stepId, { onSuccess: remember });

    const onRotate = async (wh: FlowWebhook) => {
        const ok = await confirm({
            title: t('automation_webhook_log.rotate.title', 'Renew this secret?'),
            message: t('automation_webhook_log.rotate.hint', 'Update the sender with the new secret. Depending on your settings the previous secret may stop working immediately.'),
            confirmLabel: t('automations.settings.webhook_renew', 'Renew secret'),
        });
        if (ok) rotate.mutate(wh.id, { onSuccess: remember });
    };
    const onDelete = async (wh: FlowWebhook) => {
        const ok = await confirm({
            title: t('automation_webhook_log.delete.title', 'Revoke this webhook?'),
            message: t('automation_webhook_log.delete.hint', 'This URL will stop accepting requests immediately. Its delivery log will be removed.'),
            confirmLabel: t('common.delete', 'Delete'),
        });
        if (ok) remove.mutate(wh.id);
    };

    return (
        <>
            <Note>
                {t(
                    'automations.trigger_webhook_panel.post_to_this_url_to_fire',
                    'POST to this URL to fire the automation. Requests must be HMAC-signed — “Copy as cURL” gives you a complete working command, but only while the secret is still on screen (right after Create or Rotate).',
                )}
            </Note>
            {error ? <Banner tone="error">{describeError(error).message}</Banner> : null}
            {rows.map((row) => (
                <WebhookRow
                    key={row.id}
                    row={row}
                    secret={secrets[row.id] ?? null}
                    onRotate={() => void onRotate(row)}
                    onDelete={() => void onDelete(row)}
                    onCopied={(what) => toast(what, 'success')}
                    disabled={ctx.disabled}
                />
            ))}
            <Footer
                empty={!rows.length}
                busy={create.isPending || (!!id && list.isPending)}
                onMake={make}
                disabled={ctx.disabled}
            />
        </>
    );
}
