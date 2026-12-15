import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * The status of an automation in the words the builder header uses, so a row in
 * the library and the header of the open automation never disagree:
 *
 *   "Draft · never live"   no live version yet
 *   "Paused"               has a live version, switched off
 *   "Live · v3"            runs version 3
 *   "2 changes not live"   saved versions after the live one (a separate part,
 *                          so a row can colour it as a warning)
 *
 * Rows from a server that predates the live split carry no liveVersion; they
 * fall back on isDraft/isActive and say "Live" without a number.
 */

export type AutomationRole = 'owner' | 'edit' | 'view' | 'run' | 'none';

export interface AutomationStatusInput {
    isActive?: boolean;
    isDraft?: boolean;
    liveVersion?: number | null;
    neverLive?: boolean;
    pendingChanges?: number;
    myRole?: string | null;
}

type StatusTone = 'draft' | 'live' | 'paused' | 'pending';

export interface StatusPart {
    tone: StatusTone;
    text: string;
}

export function isNeverLive(r: AutomationStatusInput): boolean {
    if (typeof r.neverLive === 'boolean') return r.neverLive;
    if (r.liveVersion !== undefined) return r.liveVersion == null;
    return !!r.isDraft;
}

export function automationStatusParts(r: AutomationStatusInput, t: TranslateFn): StatusPart[] {
    if (isNeverLive(r)) {
        return [{ tone: 'draft', text: t('automations.status.draftNeverLive', 'Draft · never live') }];
    }
    const parts: StatusPart[] = [];
    if (!r.isActive) {
        parts.push({ tone: 'paused', text: t('automations.status.paused', 'Paused') });
    } else if (typeof r.liveVersion === 'number') {
        parts.push({ tone: 'live', text: t('automations.status.liveVersion', 'Live · v{version}', { version: r.liveVersion }) });
    } else {
        parts.push({ tone: 'live', text: t('automations.status.live', 'Live') });
    }
    const pending = Number(r.pendingChanges) || 0;
    if (pending > 0) {
        parts.push({
            tone: 'pending',
            text: pending === 1
                ? t('automations.status.oneChangeNotLive', '1 change not live')
                : t('automations.status.changesNotLive', '{count} changes not live', { count: pending }),
        });
    }
    return parts;
}

/** The caller's role on an automation; a row without one is the caller's own. */
export function roleOf(r: AutomationStatusInput): AutomationRole {
    const role = r.myRole;
    if (role == null || role === 'owner') return 'owner';
    return role === 'edit' || role === 'view' || role === 'run' ? role : 'none';
}

export function isSharedWithMe(r: AutomationStatusInput): boolean {
    return roleOf(r) !== 'owner';
}

export function roleLabel(role: AutomationRole, t: TranslateFn): string | null {
    if (role === 'run') return t('automations.role.canRun', 'Can start');
    if (role === 'view') return t('automations.role.canView', 'Can view');
    if (role === 'edit') return t('automations.role.canEdit', 'Can edit');
    return null;
}
