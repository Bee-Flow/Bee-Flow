/**
 * "Do not index encrypted sources": whether a knowledge base takes in NEW sources from encrypted surfaces (meetings).
 * A knowledge base is searchable, so what it holds is readable text for the server; this keeps an encrypted meeting
 * from landing there by accident. It changes nothing for what is already in a base.
 */
import { useTranslation } from '@/hooks/useTranslation';
import { useKbEncryptedSources, useSaveKbEncryptedSources } from '@/api/queries/kbEncryptedSources';
import { toast } from '@/components/shared/Toast';
import { messageOf } from '@/utils/caughtError';
import { cx, TEXT_SM } from '@/ui/cx';

export default function KbEncryptedSourcesToggle({ orgId }: { orgId: string }) {
    const { t } = useTranslation();
    const setting = useKbEncryptedSources(orgId);
    const save = useSaveKbEncryptedSources(orgId);
    if (!setting.data) return null;
    const onChange = (skip: boolean) => save.mutate(skip, {
        onError: (err) => toast.error(messageOf(err, t('admin_encryption.kb_sources_failed', 'Could not save this setting'))),
    });
    return (
        <section className="space-y-2" data-testid="kb-encrypted-sources">
            <h2 className="text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">
                {t('admin_encryption.kb_sources_title', 'Knowledge base')}
            </h2>
            <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" role="switch" className="mt-1 accent-[var(--accent-primary)]" checked={setting.data.skip === true}
                    disabled={save.isPending} onChange={(e) => onChange(e.target.checked)} />
                <span className={cx('text-[var(--ui-text)]', TEXT_SM)}>
                    {t('admin_encryption.kb_sources_label', 'Do not index encrypted sources')}
                </span>
            </label>
            <p className={cx('ml-6 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('admin_encryption.kb_sources_hint', 'A knowledge base has to be searchable, so the text of its sources is readable for the server, even when it came from an encrypted meeting. With this on, a meeting source adds no new documents. What is already in a knowledge base stays. Off by default on Managed, on by default on Zero-knowledge.')}
            </p>
            {setting.data.isDefault && (
                <p className={cx('ml-6 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('admin_encryption.kb_sources_default', 'Nobody has changed this yet: the default for your level applies.')}
                </p>
            )}
        </section>
    );
}
