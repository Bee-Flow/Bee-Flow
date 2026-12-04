import { useId, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { toast } from '@/components/shared/Toast';
import SaveFooter from '@/components/shared/SaveFooter';
import { ALERT_WARNING } from '@/components/shared/adminUi';
import { saveDirectChatGuardrails } from '../api/guardrailsApi';
import { messageOf } from '@/utils/caughtError';
import type { DirectChatBinding } from '../api/guardrailsApi';
import type { RuleCollection } from '../patterns/patternTypes';
import { Checkbox, Switch } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface DirectChatViewProps {
    collections: RuleCollection[];
    directChat: DirectChatBinding;
    setDirectChat: (config: DirectChatBinding) => void;
    onSaved?: () => void;
}

/**
 * Regex collections applied to direct chat.
 *
 * Worth being explicit about the scope, because the old UI was not: this is
 * ONE switch and ONE collection list for every organisation on the
 * installation. It is stored under `direct_chat_regex_guardrails`, not per org,
 * so an admin flipping it here changes direct chat for every tenant at once.
 */
const DirectChatView = ({ collections, directChat, setDirectChat, onSaved }: DirectChatViewProps) => {
    const { t } = useTranslation();
    const [saving, setSaving] = useState(false);
    const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const [savedAt, setSavedAt] = useState<Date | null>(null);
    const switchId = useId();

    const toggleCollection = (id: string) => {
        const has = directChat.collectionIds.includes(id);
        setDirectChat({
            ...directChat,
            collectionIds: has
                ? directChat.collectionIds.filter(c => c !== id)
                : [...directChat.collectionIds, id],
        });
    };

    const handleSave = async () => {
        setSaving(true);
        setSaveState('saving');
        try {
            await saveDirectChatGuardrails(directChat);
            setSaveState('saved');
            setSavedAt(new Date());
            toast.success(t('admin.guard_saved'));
            onSaved?.();
        } catch (e) {
            setSaveState('error');
            toast.error(messageOf(e, t('common.save_failed', 'Could not save')));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-6">
            {/* The tab names the view ("Direct chat"); the page title is the dashboard frame's. */}
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                {t('admin.gr_directchat_desc', 'Collections applied to direct chat across this whole installation.')}
            </p>

            {/* Scope warning: this is not per-organisation, and nothing on the old
                screen said so. */}
            <p className={cx(ALERT_WARNING, 'm-0')}>
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>{t('admin.gr_directchat_scope_note', 'This setting is installation-wide. Every organisation shares it — per-organisation rules are configured on the Organisations tab.')}</span>
            </p>

            <div className="space-y-4 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4">
                {/* The title names the switch (aria-labelledby), as in the kit's other switch rows. */}
                <div className="flex items-start justify-between gap-4">
                    <span className="min-w-0 flex-1">
                        <span id={`${switchId}-label`} className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>
                            {t('admin.gr_directchat_enable', 'Apply regex collections to direct chat')}
                        </span>
                        <span className={cx('mt-0.5 block text-[var(--ui-text-muted)]', TEXT_SM)}>
                            {t('admin.gr_directchat_enable_desc', 'Scan direct-chat messages in both directions and remove anything a selected collection matches.')}
                        </span>
                    </span>
                    <Switch
                        checked={directChat.enabled}
                        onChange={(v: boolean) => setDirectChat({ ...directChat, enabled: v })}
                        aria-labelledby={`${switchId}-label`}
                    />
                </div>

                {directChat.enabled && (
                    <div>
                        <p className={cx('m-0 mb-2 font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>
                            {t('admin.gr_directchat_collections', 'Collections')}
                        </p>
                        {collections.length === 0 ? (
                            <p className={cx('m-0 italic text-[var(--ui-text-subtle)]', TEXT_SM)}>
                                {t('admin.gr_patterns_create_rules_first', 'Create rules first.')}
                            </p>
                        ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {collections.map(col => (
                                    <label
                                        key={col.id}
                                        className={cx(
                                            'flex cursor-pointer items-center gap-2.5 rounded-[var(--ui-radius-md)] border p-2.5 transition-colors',
                                            directChat.collectionIds.includes(col.id)
                                                ? 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-selected)]'
                                                : 'border-[var(--ui-border)] bg-[var(--ui-bg-surface)] hover:bg-[var(--ui-bg-hover)]',
                                        )}
                                    >
                                        <Checkbox
                                            checked={directChat.collectionIds.includes(col.id)}
                                            onChange={() => toggleCollection(col.id)}
                                        />
                                        <span className={cx('min-w-0 truncate text-[var(--ui-text)]', TEXT_MD)}>{col.name}</span>
                                        <span className={cx('ml-auto tabular-nums text-[var(--ui-text-subtle)]', TEXT_XS)}>{col.ruleIds?.length || 0}</span>
                                    </label>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </div>

            <SaveFooter
                onSave={handleSave}
                saving={saving}
                saveState={saveState}
                lastSavedAt={savedAt}
                onRetry={handleSave}
                saveLabel={t('admin.guard_save_all')}
            />
        </div>
    );
};

export default DirectChatView;
