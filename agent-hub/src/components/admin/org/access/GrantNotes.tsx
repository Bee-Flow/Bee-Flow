// The plain-words lines of the Grants matrix: why a row is locked, that a group already has a row through
// All members (and the one step to give it to this group only), and how All members works.

import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import type { AccessCapability } from './accessTypes';

/** The line under a capability: 13 px. */
const NOTE = cx('m-0', TEXT_SM);

/** Why a capability is locked: the plan on cloud, the licence or the server administrator on a self-hosted server. */
export function LockedNote({ cloud }: { cloud: boolean }) {
    const { t } = useTranslation();
    return (
        <p className={cx(NOTE, 'text-[var(--ui-text-muted)]')} data-testid="access-locked-reason">
            {cloud
                ? t('admin_access.locked_plan', 'Not in your subscription plan')
                : t('admin_access.locked_server', 'Not available to this organisation: not in the licence, or switched off by the server administrator')}
        </p>
    );
}

interface InheritedNoteProps {
    cap: AccessCapability;
    groupName: string;
    /** The subscription decides this row (a beta on cloud): nothing to change here. */
    planGoverned: boolean;
    /** Take it away from All members and give it to this group. */
    onOnlyThisGroup: () => void;
}

/**
 * On a group, a row the group already has through All members: say so, and offer the action admins
 * actually want ("only these people") instead of a greyed-out tick.
 */
export function InheritedNote({ cap, groupName, planGoverned, onOnlyThisGroup }: InheritedNoteProps) {
    const { t } = useTranslation();
    const [confirming, setConfirming] = useState(false);
    if (planGoverned) {
        return <p className={cx(NOTE, 'text-[var(--ui-info)]')}>{t('admin_access.plan_includes', 'Included for everyone in your plan')}</p>;
    }
    return (
        <div className={cx(NOTE, 'flex flex-wrap items-center gap-x-2 text-[var(--ui-info)]')}>
            <span>{t('admin_access.everyone_has_it', 'Everyone already has this.')}</span>
            {/* A text link inside the note line: stays an inline button. */}
            <button type="button" className={cx('rounded-[var(--ui-radius-sm)] font-medium underline', FOCUS_RING)} onClick={(e) => { e.stopPropagation(); setConfirming(true); }}>
                {t('admin_access.only_this_group', 'Only this group')}
            </button>
            <ConfirmDialog
                open={confirming}
                title={t('admin_access.only_confirm_title', 'Give {name} only to {group}?', { name: cap.name, group: groupName })}
                description={t('admin_access.only_confirm_body', 'Members who are not in {group} lose {name}. You can switch it back on for All members at any time.', { name: cap.name, group: groupName })}
                confirmLabel={t('admin_access.only_this_group', 'Only this group')}
                cancelLabel={t('common.cancel', 'Cancel')}
                onConfirm={() => { setConfirming(false); onOnlyThisGroup(); }}
                onCancel={() => setConfirming(false)}
            />
        </div>
    );
}

/** On All members: one line on what a switch here means and how to limit something to some people. */
export function AllMembersHint() {
    const { t } = useTranslation();
    return (
        <p className={cx(NOTE, 'text-[var(--ui-text-muted)]')} data-testid="access-all-members-hint">
            {t('admin_access.all_members_hint', 'Everything switched on here is on for every member. To give something to only some people, open their group and choose Only this group.')}
        </p>
    );
}
