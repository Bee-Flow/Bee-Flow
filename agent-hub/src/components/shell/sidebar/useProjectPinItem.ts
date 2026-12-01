import { Pin, PinOff } from 'lucide-react';
import { projectErrorInfo } from '@/api/queries/projectErrors';
import { useProjectSidebarPins, useSetProjectSidebarPin } from '@/api/queries/projectSidebarPins';
import { toast } from '@/components/shared/Toast';
import { useTranslation } from '@/hooks/useTranslation';

/** A row of a ⋯ menu (ui/Menu): what "Pin to sidebar" is in the project's menu. */
export interface ProjectPinItem {
    id: 'pin-sidebar';
    label: string;
    icon: typeof Pin;
    onSelect: () => void;
}

/**
 * "Pin to sidebar" / "Unpin from sidebar" for one project, as a Menu row
 * (LOSS-AUDIT 2.5): the project's ⋯ menu and a project card spread it into
 * their items. A pin is the person's own; the sidebar's Pinned section lists
 * it at once (optimistic), and a refusal (more than 20 pins) is said out loud.
 */
export function useProjectPinItem(projectId: string): ProjectPinItem & { pinned: boolean } {
    const { t } = useTranslation();
    const pinned = useProjectSidebarPins().includes(projectId);
    const setPin = useSetProjectSidebarPin();
    return {
        id: 'pin-sidebar',
        pinned,
        label: pinned ? t('shell.pinned_unpin_from_sidebar', 'Unpin from sidebar') : t('shell.pinned_pin_to_sidebar', 'Pin to sidebar'),
        icon: pinned ? PinOff : Pin,
        onSelect: () => setPin.mutate({ projectId, pinned: !pinned }, {
            onSuccess: () => toast.success(pinned ? t('shell.pinned_unpinned', 'Unpinned from the sidebar.') : t('shell.pinned_pinned', 'Pinned to the sidebar.')),
            onError: (failure) => toast.error(projectErrorInfo(failure).code !== 'pin_limit'
                ? t('shell.pinned_change_failed', 'Could not change what is pinned. Try again.')
                : t('shell.pinned_limit', 'Could not pin this project. You can pin at most 20; unpin one first.')),
        }),
    };
}
