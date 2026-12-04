// Who can see this agent: the Personal / Published toggle and its dropdown
// (personal, the whole organisation, or chosen groups). Split out of
// AgentDesigner/index.jsx without a change in behaviour.
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { Building2, Check, ChevronDown, Globe, Lock, type LucideIcon } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { ALERT_ERROR } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/fields';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

export interface OrgGroup { id: string; name?: string; description?: string | null }

export interface PublishMenuProps {
    isReadonly: boolean;
    isPublished: boolean;
    sharedGroups: string[];
    setSharedGroups: Dispatch<SetStateAction<string[]>>;
    orgGroups: OrgGroup[];
    showPublishMenu: boolean;
    setShowPublishMenu: (open: boolean) => void;
    publishError: string;
    setPublishError: (msg: string) => void;
    setPublishState: (published: boolean, groups: string[]) => void;
    togglePublish: (groups: string[]) => void;
}

const OPTION = cx('flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING_INSET);

export default function PublishMenu(p: PublishMenuProps) {
    const { t } = useTranslation();
    return (
        <div className="relative">
            {!p.isReadonly && (
                <Button
                    variant="secondary"
                    size="sm"
                    icon={p.isPublished ? Globe : Lock}
                    aria-expanded={p.showPublishMenu}
                    onClick={() => { p.setShowPublishMenu(!p.showPublishMenu); p.setPublishError(''); }}
                >
                    {p.isPublished
                        ? <>{t('agent_studio.agent_designer_published', 'Published')}{p.sharedGroups.length > 0 ? ` (${p.sharedGroups.length})` : ''}</>
                        : t('agent_studio.agent_designer_personal', 'Personal')}
                    <ChevronDown aria-hidden="true" className="size-4 text-[var(--ui-text-subtle)]" />
                </Button>
            )}
            {p.showPublishMenu && <PublishDropdown {...p} />}
        </div>
    );
}

/** One audience in the dropdown: an icon, its name and one line, a tick when it is the current one. */
function AudienceOption({ icon: Icon, title, hint, chosen, onClick, divided }: { icon: LucideIcon; title: string; hint: string; chosen: boolean; onClick: () => void; divided?: boolean }) {
    return (
        <button type="button" onClick={onClick} className={cx(OPTION, divided && 'border-t border-[var(--ui-border)]')}>
            <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]">
                <Icon className="size-4" strokeWidth={1.75} />
            </span>
            <span className="min-w-0 flex-1">
                <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{title}</span>
                <span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>{hint}</span>
            </span>
            {chosen && <Check aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text)]" />}
        </button>
    );
}

function PublishDropdown(p: PublishMenuProps) {
    const { t } = useTranslation();
    const { sharedGroups } = p;
    return (
        <div className="absolute right-0 top-full z-50 mt-2 w-80 overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] shadow-[var(--ui-shadow-float)]">
            <div className="border-b border-[var(--ui-border)] px-4 py-3">
                <p className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    {t('agent_studio.agent_designer_publish_to', 'Publish to...')}
                </p>
                <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('agent_studio.agent_designer_choose_who_can_see_this_agent', 'Choose who can see this agent')}
                </p>
            </div>

            {/* Personal — only the owner can access. */}
            <AudienceOption
                icon={Lock}
                title={t('agent_studio.agent_designer_personal', 'Personal')}
                hint={t('agent_studio.agent_designer_only_you_can_access', 'Only you can access')}
                chosen={!p.isPublished}
                onClick={() => p.setPublishState(false, [])}
            />

            {/* Publish to entire org */}
            <AudienceOption
                divided
                icon={Building2}
                title={t('agent_studio.agent_designer_entire_organization', 'Entire Organization')}
                hint={t('agent_studio.agent_designer_all_members_can_access', 'All members can access')}
                chosen={p.isPublished && sharedGroups.length === 0}
                onClick={() => p.setPublishState(true, [])}
            />

            <GroupChooser {...p} />

            {/* Inline publish error (BFSF-220) — replaces alert(), which
                sandboxed iframes suppress */}
            {p.publishError && (
                <div className="border-t border-[var(--ui-border)] p-2">
                    <div role="alert" className={ALERT_ERROR}>{p.publishError}</div>
                </div>
            )}

            {/* Cancel */}
            <div className="border-t border-[var(--ui-border)] p-2">
                <Button variant="ghost" size="sm" className="w-full" onClick={() => p.setShowPublishMenu(false)}>
                    {t('agent_studio.agent_designer_cancel', 'Cancel')}
                </Button>
            </div>
        </div>
    );
}

/** "Or specific groups": a checkbox per org group and the publish button. */
function GroupChooser({ orgGroups, sharedGroups, setSharedGroups, togglePublish }: PublishMenuProps) {
    const { t } = useTranslation();
    let publishButton: ReactNode = null;
    if (sharedGroups.length > 0) {
        publishButton = (
            <div className="border-t border-[var(--ui-border)] p-3">
                <Button variant="primary" size="sm" className="w-full" onClick={() => togglePublish(sharedGroups)}>
                    {sharedGroups.length === 1
                        ? t('agent_studio.agent_designer_publish_to_count_group', 'Publish to {count} group', { count: 1 })
                        : t('agent_designer.publish_to_groups', 'Publish to {count} groups', { count: sharedGroups.length })}
                </Button>
            </div>
        );
    }
    return (
        <>
            {orgGroups.length > 0 && (
                <p className={cx('m-0 border-t border-[var(--ui-border)] px-4 pb-1 pt-3 font-medium text-[var(--ui-text-subtle)]', TEXT_XS)}>
                    {t('agent_studio.agent_designer_or_specific_groups', 'Or specific groups')}
                </p>
            )}

            <div className="max-h-48 overflow-auto pb-1">
                {orgGroups.map((group) => (
                    <label key={group.id} className="flex cursor-pointer items-center gap-3 px-4 py-2 transition-colors hover:bg-[var(--ui-bg-hover)]">
                        <Checkbox
                            checked={sharedGroups.includes(group.id)}
                            onChange={(e) => {
                                if (e.target.checked) {
                                    setSharedGroups((prev) => [...prev, group.id]);
                                } else {
                                    setSharedGroups((prev) => prev.filter((g) => g !== group.id));
                                }
                            }}
                        />
                        <span className="min-w-0 flex-1">
                            <span className={cx('block text-[var(--ui-text)]', TEXT_MD)}>{group.name}</span>
                            {group.description && (
                                <span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>{group.description}</span>
                            )}
                        </span>
                    </label>
                ))}
            </div>

            {publishButton}
        </>
    );
}
