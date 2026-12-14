/**
 * The address a pushed source takes its rows at, in the Settings tab of its panel. The owner makes
 * the address and its secret here; the secret is shown once, right after it was made, and the
 * server keeps only a fingerprint of it, so a lost secret is replaced by a new one (the old one
 * stops working at once, which is asked first; once that is confirmed the old secret is no longer shown,
 * so it cannot be copied while the new one is made).
 */
import { useState } from 'react';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import { inboxUrl } from '@/api/studioWarehouse';
import type { SourceView, WarehouseApi } from '@/api/studioWarehouse';
import Labeled from './Labeled';
import { refusalText } from './sourcesModel';
import { useWarehouseChange } from './warehouseQueries';

export default function PushInbox({ api, appId, source, disabled }: { api: WarehouseApi; appId: string; source: SourceView; disabled: boolean }) {
    const { t } = useTranslation();
    const [secret, setSecret] = useState<string | null>(null);
    const [asking, setAsking] = useState(false);
    const make = useWarehouseChange(appId, () => api.makeInbox(appId, source.id));
    const made = !!source.inboxPath;
    const onMake = () => make.mutate(undefined, {
        onSuccess: (out) => setSecret(out.secret),
        onError: (e) => toast.error(refusalText(e, t)),
    });
    return (
        <section className="flex flex-col gap-2 rounded-lg border border-[var(--border-default)] p-3" aria-label={t('studio_warehouse.push.title', 'Where the rows are sent')}>
            <h3 className="text-xs font-medium text-[var(--text-primary)]">{t('studio_warehouse.push.title', 'Where the rows are sent')}</h3>
            {source.inboxPath ? <Labeled label={t('studio_warehouse.push.address', 'Address')}>{(id) => <TextField id={id} readOnly value={inboxUrl(source.inboxPath as string)} onFocus={(e) => e.currentTarget.select()} />}</Labeled> : null}
            {secret ? (
                <>
                    {/* nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- an i18n key and its message about the secret, not a secret value */}
                    <Labeled label={t('studio_warehouse.push.secret', 'Secret (shown only now)')}>{(id) => <TextField id={id} readOnly value={secret} onFocus={(e) => e.currentTarget.select()} />}</Labeled>
                    {/* nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- an i18n key and its message about the secret, not a secret value */}
                    <p className="text-xs text-[var(--text-secondary)]" role="status">{t('studio_warehouse.push.secret_note', 'Copy the secret now: it is not shown again. The other system sends it with every delivery as "Authorization: Bearer <secret>", with its rows as JSON.')}</p>
                </>
            ) : null}
            <p className="text-xs text-[var(--text-tertiary)]">{made
                ? t('studio_warehouse.push.made_note', 'The other system posts rows (JSON) to this address. Rows arrive in any order: the newest copy of a row wins. Nothing loads until you confirm the source.')
                : t('studio_warehouse.push.not_made', 'There is no address yet. Make one, and give the address and the secret to the other system.')}</p>
            <span>
                <Button size="sm" disabled={disabled} busy={make.isPending} onClick={() => (made ? setAsking(true) : onMake())}>
                    {/* nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- an i18n key and its message about the secret, not a secret value */}
                    {made ? t('studio_warehouse.push.new_secret', 'Make a new secret') : t('studio_warehouse.push.make', 'Make address and secret')}
                </Button>
            </span>
            <ConfirmDialog open={asking} destructive onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); setSecret(null); onMake(); }}
                /* nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- an i18n key and its message about the secret, not a secret value */
                title={t('studio_warehouse.push.new_secret_title', 'Make a new secret?')}
                /* nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- an i18n key and its message about the secret, not a secret value */
                description={t('studio_warehouse.push.new_secret_note', 'The old secret stops working at once. The other system must be given the new one, or its rows are refused.')}
                /* nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- an i18n key and its message about the secret, not a secret value */
                confirmLabel={t('studio_warehouse.push.new_secret', 'Make a new secret')} cancelLabel={t('studio_warehouse.panel.cancel', 'Cancel')} />
        </section>
    );
}
