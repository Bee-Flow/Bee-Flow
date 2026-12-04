import IconsEditor from './icons/IconsEditor';
import LookSettings from './look/LookSettings';
import { useAdminScopeOverride } from '@/components/admin/dashboard/useAdminScopeOverride';

/**
 * AppearancePanel: Admin → Appearance, one tab at a time (the frame draws the page title and the tabs):
 *   **Look**        the server's default theme, colour theme, and whether people may choose their own
 *                   (one server-wide default, not one organisation's; LookSettings);
 *   **Icon packs**  authoring icon packs (create, edit, generate, export).
 *                   Which pack a person USES is their own choice, made in
 *                   Settings > Appearance (pages/settings/IconPackChoice).
 */
interface AppearancePanelProps {
    /** The tab the address names: admin/appearance/look, admin/appearance/icon-packs. */
    section: 'look' | 'icon-packs';
}

export default function AppearancePanel({ section }: AppearancePanelProps) {
    // Look is server-wide; the icon packs are the viewer's own.
    useAdminScopeOverride(section === 'icon-packs' ? 'user' : null);
    return section === 'icon-packs' ? <div className="h-full"><IconsEditor /></div> : <LookSettings />;
}
