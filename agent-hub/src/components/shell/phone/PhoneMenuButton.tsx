import { Menu } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { usePhoneMenu } from './phoneMenuContext';

/** The menu button of a phone screen's top bar: opens the sidebar drawer. Renders nothing on a desktop. */
export default function PhoneMenuButton() {
    const { t } = useTranslation();
    const openMenu = usePhoneMenu();
    if (!openMenu) return null;
    return (
        <button
            type="button"
            onClick={openMenu}
            className="grid place-items-center w-11 h-11 -ml-1.5 flex-shrink-0 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
            aria-label={t('trust_ui.phone.open_menu', 'Open the menu')}
            data-testid="phone-menu-button"
        >
            <Menu className="w-5 h-5" aria-hidden="true" />
        </button>
    );
}
