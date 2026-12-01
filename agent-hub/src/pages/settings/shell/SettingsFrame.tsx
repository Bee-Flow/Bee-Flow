import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import PhoneMenuButton from '@/components/shell/phone/PhoneMenuButton';
import { usePhoneMenu } from '@/components/shell/phone/phoneMenuContext';
import { useTranslation } from '@/hooks/useTranslation';

/**
 * The settings title bar. On a phone the section list carries the menu button
 * (every phone screen has one, PhoneTopBar), and a section's page its back
 * arrow to the list. Desktop keeps the sidebar, so neither shows there.
 */
export function SettingsTitleBar({ titleLabel, onBack, showMenu = false }: { titleLabel: string; onBack: () => void; showMenu?: boolean }) {
    const { t } = useTranslation();
    const openMenu = usePhoneMenu();
    const menu = showMenu && !!openMenu;
    return (
        <div
            className="flex-shrink-0 flex items-center gap-2 px-5 h-14 md:h-[48px] [background:var(--bg-secondary)] [border-bottom:1px_solid_var(--border-subtle)]"
        >
            {menu ? <PhoneMenuButton /> : (
                <button
                    onClick={onBack}
                    className="md:hidden -ml-2 mr-0.5 p-1.5 rounded-lg text-[var(--text-secondary)]"
                    aria-label={t('common.back', 'Back')}
                >
                    <ArrowLeft className="w-5 h-5" />
                </button>
            )}
            <h1 className="m-0 text-[15px] font-semibold text-[var(--text-primary)]" data-testid="settings-title">{titleLabel}</h1>
        </div>
    );
}

const PAGE_PAD = 'px-4 py-6 sm:px-8';

/**
 * A page in the settings area that is not a section of Settings, or a section
 * that needs more than the reading column (the consumer plan grid): the header,
 * then the content. `width` is the reading column (680, as SettingsPage) or wide (1024).
 */
export function SettingsAreaPage({ header, width = 'reading', children }: { header: ReactNode; width?: 'reading' | 'wide'; children: ReactNode }) {
    return (
        <div className="flex h-full min-w-0 flex-col" data-testid="settings-area-page">
            {header}
            <div className="min-h-0 flex-1 overflow-y-auto">
                <div className={`w-full ${width === 'wide' ? 'max-w-5xl' : 'max-w-[680px]'} ${PAGE_PAD}`}>{children}</div>
            </div>
        </div>
    );
}
