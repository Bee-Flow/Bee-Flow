import { CheckCircle2 } from 'lucide-react';
import type React from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import { Tag } from '@/ui/Tag';
import { TEXT_XS, cx } from '@/ui/cx';
import { CsatStars, SlaBadge, TagChips } from './SupportInboxBadges';
import type { SupportThread } from './SupportInboxPanel.types';
import { priorityBadges, roleLabel, statusLabels } from './supportInboxLabels';
import type { useSupportThreadEdits } from './useSupportInboxActions';

/** A control in the thread's toolbar is 28 high (the kit's small control). */
const SMALL = 'h-[var(--ui-height-control-sm)]';

interface SupportThreadHeaderProps {
    thread: SupportThread;
    edits: ReturnType<typeof useSupportThreadEdits>;
}

/** Who wrote, where from, the SLA and tags of the open thread, with the status and priority controls. */
export default function SupportThreadHeader({ thread, edits }: SupportThreadHeaderProps) {
    const { t } = useTranslation();
    const { newTag, setNewTag, patchThread, addTag, removeTag } = edits;
    return (
        <div className="border-b border-[var(--ui-border)] px-5 py-4">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
                <div className="min-w-0 flex-1">
                    <h2 className="m-0 mb-1 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{thread.subject}</h2>
                    <div className={cx('flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--ui-text-muted)]', TEXT_XS)}>
                        <span>From: {thread.requester_name ? `${thread.requester_name} <${thread.requester_email}>` : thread.requester_email}</span>
                        <Tag label={roleLabel(thread.requester_org_role, t)} />
                        {thread.requester_org_name && (
                            <span>{t('support.support_inbox_at', 'at')} <strong className="font-medium text-[var(--ui-text)]">{thread.requester_org_name}</strong></span>
                        )}
                        <span>Source: {thread.source}</span>
                        {thread.ai_handled && <span className="text-[var(--ui-info)]">{t('support.support_inbox_ai_handled', 'AI handled')}</span>}
                        {thread.ai_escalated_reason && <span className="text-[var(--ui-warning)]">Escalated: {thread.ai_escalated_reason}</span>}
                        <SlaBadge thread={thread} />
                        {thread.csat_score && <CsatStars score={thread.csat_score} />}
                        {thread.category && <Tag label={thread.category} />}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                        <TagChips tags={thread.tags} onRemove={removeTag} />
                        <TextField
                            value={newTag}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewTag(e.target.value)}
                            onKeyDown={(e: React.KeyboardEvent) => e.key === 'Enter' && addTag()}
                            placeholder={t('support.support_inbox_tag', '+ tag')}
                            className={cx(SMALL, 'w-24')}
                        />
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Select
                        value={thread.status}
                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) => patchThread({ status: e.target.value })}
                        className={SMALL}
                    >
                        {Object.entries(statusLabels(t)).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
                    </Select>
                    <Select
                        value={thread.priority}
                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) => patchThread({ priority: e.target.value })}
                        className={SMALL}
                    >
                        {Object.entries(priorityBadges(t)).map(([k, v]) => (<option key={k} value={k}>{v.label}</option>))}
                    </Select>
                    {thread.status !== 'resolved' && (
                        <Button variant="secondary" size="sm" icon={CheckCircle2} onClick={() => patchThread({ status: 'resolved' })}>
                            {t('support.support_inbox_resolve', 'Resolve')}
                        </Button>
                    )}
                </div>
            </div>
        </div>
    );
}
