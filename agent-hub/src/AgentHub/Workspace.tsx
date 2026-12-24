import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { h } from 'vue';
import { useTranslation } from '@/hooks/useTranslation';
import { useVueView } from '@/ui/useVueView';
import { WorkspaceView, type WorkspaceSlots } from './WorkspaceView';

interface WorkspaceProps {
    navigation: ReactNode;
    children: ReactNode;
    overlays?: ReactNode;
}

/**
 * Portals keep a single session, query cache and permission tree while pages
 * migrate. Mount the children only once their slots are in the document so
 * focus, measurements and nested portals work from their first layout effect.
 */
export default function Workspace({ navigation, children, overlays }: WorkspaceProps) {
    const { t } = useTranslation();
    const [slots, ready] = useState<WorkspaceSlots | null>(null);
    const skipLabel = t('page_shell.skip_to_content', 'Skip to content');
    const host = useVueView(() => h(WorkspaceView, { skipLabel, ready }));
    return (
        <>
            <div ref={host} className="contents" />
            {slots && createPortal(navigation, slots.navigation)}
            {slots && createPortal(children, slots.page)}
            {slots && createPortal(overlays, slots.overlays)}
        </>
    );
}
