import { GraduationCap } from 'lucide-react';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { useOptionalSession } from '@/authedApp/SessionContext';
import { useOptionalNavigation } from '@/authedApp/NavigationContext';
import { useCan } from '@/components/licensing/Gate';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { useTranslation } from '@/hooks/useTranslation';
import { navigate as routerNavigate } from '@/router/history';
import type { MenuItem } from '@/ui/Menu';
import { usePhone } from '@/ui/usePhone';
import type { ScenarioSurface } from '../scenarios';

// The panel carries the lesson and scenario catalogue; it loads only when someone opens it, so the surfaces that offer
// "Learn" (also on public demo pages) do not carry that weight.
const LearnHelpPanel = lazy(() => import('./LearnHelpPanel').then((m) => ({ default: m.LearnHelpPanel })));

/**
 * "Learn" in a surface's own menu, and the panel it opens on the right. Null when the Learning Center is not in this
 * person's plan, and on a phone (the Learning Center is a desktop place). A surface puts `item` in the menu it already
 * has and renders `panel` next to it:
 *
 *   const learn = useLearnHelp('documents');
 *   <Menu items={[...items, ...(learn.item ? [learn.item] : [])]} />
 *   {learn.panel}
 */
export function useLearnHelp(surface: ScenarioSurface): { item: MenuItem | null; panel: ReactNode } {
    const { t } = useTranslation();
    const allowed = useCan('learning_center');
    const phone = usePhone();
    const { hasFeature } = useLicenseContext();
    const user = useOptionalSession()?.user ?? null;
    const navigation = useOptionalNavigation();
    const [open, setOpen] = useState(false);
    if (!allowed || phone) return { item: null, panel: null };
    const go = (path: string) => (navigation?.navigateToPage ? navigation.navigateToPage(path) : routerNavigate(path));
    return {
        item: { id: 'learn', label: t('learn_hub.help.menu', 'Learn'), icon: GraduationCap, onSelect: () => setOpen(true) },
        panel: open ? (
            <Suspense fallback={null}>
                <LearnHelpPanel surface={surface} open onClose={() => setOpen(false)} user={user} hasFeature={hasFeature} navigate={go} />
            </Suspense>
        ) : null,
    };
}

/** A menu's items with "Learn" at the end when the surface offers it. */
export function withLearnItem(items: readonly MenuItem[], learn: MenuItem | null): MenuItem[] {
    return learn ? [...items, learn] : [...items];
}
