// "Pin for everyone": the one way to put an item on the project's Overview
// (its Pinned block). Every item row with a ⋯ menu in the project (a
// document, notebook, meeting, team chat, a task) offers it to editors and
// owners; the server checks the same rule. A viewer sees no entry.

import { Pin, PinOff } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import { useProjectPins, useSetProjectPin, type ProjectItem } from '@/api/queries/projectDiscovery';
import type { ProjectRole } from '@/api/queries/projects';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { projectErrorText } from '../workspace/projectErrorText';
import { canEditProject } from '../workspace/types';

type PinnableType = ProjectItem['type'];

interface PinMenuItem { id: string; label: string; icon: LucideIcon; onSelect: () => void; disabled?: boolean }

export interface ItemPin {
    /** Is this item pinned on the Overview? */
    isPinned: (type: PinnableType, id: string) => boolean;
    /** The menu entry for one item: "Pin for everyone" or "Unpin", or nothing for a reader who may not pin. */
    menuItems: (type: PinnableType, id: string, title: string) => PinMenuItem[];
}

export function useItemPin(projectId: string, role: ProjectRole): ItemPin {
    const { t } = useTranslation();
    const canPin = canEditProject(role);
    // The Overview polls; the tabs read what the live channel invalidates. A reader who may not pin still sees what is pinned.
    const pins = useProjectPins(projectId, { poll: false });
    const set = useSetProjectPin(projectId);
    const pinned = useMemo(() => new Set((pins.data?.items || []).map((item) => `${item.type}:${item.id}`)), [pins.data]);
    const isPinned = useCallback((type: PinnableType, id: string) => pinned.has(`${type}:${id}`), [pinned]);
    const menuItems = useCallback((type: PinnableType, id: string, title: string): PinMenuItem[] => {
        if (!canPin) return [];
        const on = pinned.has(`${type}:${id}`);
        return [{
            id: on ? 'unpin' : 'pin',
            label: on ? t('project_reach.pin.unpin', 'Unpin from the overview') : t('project_reach.pin.pin', 'Pin for everyone'),
            icon: on ? PinOff : Pin,
            disabled: set.isPending,
            onSelect: () => set.mutate({ item: { type, id, title }, pinned: !on }, {
                onSuccess: () => toast.success(on
                    ? t('project_reach.pin.unpinned', 'Removed from the overview.')
                    : t('project_reach.pin.pinned', 'Pinned on the overview for everyone in the project.')),
                onError: (failure) => toast.error(projectErrorText(t, failure)),
            }),
        }];
    }, [canPin, pinned, set, t]);
    return useMemo(() => ({ isPinned, menuItems }), [isPinned, menuItems]);
}
