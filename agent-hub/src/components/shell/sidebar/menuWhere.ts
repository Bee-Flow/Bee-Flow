// The parts of a person's own menu something can be shown in, by name: the menu itself, Pinned, each category, and
// under each of them its submenus ("Handy › Clients").
import type { TranslateFn } from '@/hooks/useTranslation';
import { PINNED, TOP, subMenus, type MenuLayout, type Where } from './menuLayout';

export interface WhereOption {
    where: Where;
    label: string;
    /** A submenu: it holds items, never another submenu. */
    sub: boolean;
}

export function whereOptions(t: TranslateFn, layout: MenuLayout): WhereOption[] {
    const menus = subMenus(layout);
    const part = (where: Where, label: string): WhereOption[] => [
        { where, label, sub: false },
        ...menus.filter(({ within }) => within === where).map(({ menu }) => ({ where: menu.id, label: `${label} › ${menu.label}`, sub: true })),
    ];
    return [
        ...part(TOP, t('own_menu.in_menu', 'The menu')),
        ...part(PINNED, t('shell.pinned', 'Pinned')),
        ...layout.groups.flatMap((group) => part(group.id, group.label)),
    ];
}
