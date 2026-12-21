import type { MenuAppearance } from '@shared/appDefinition/menuAppearance.mts';
import { readableOn } from '../themeVars';

const density = { compact: '5px', regular: '8px', roomy: '12px' };
const weight = { regular: '400', medium: '500', bold: '700' };
const px = (value?: number) => value === undefined ? undefined : `${value}px`;

/** The renderer and colour picker share these defaults. An unset background
 * inherits the shell's actual surface, including its light/dark mode. */
export function menuPalette(look: MenuAppearance, primary: string) {
    const presets = { theme: undefined, dark: '#122339', light: '#ffffff', brand: primary };
    const background = look.background ?? presets[look.tone ?? 'theme'];
    const ink = look.tone === 'light' ? '#1c2b43' : undefined;
    const text = background ? readableOn(background, look.text || ink) : look.text;
    const groupText = look.groupText && background ? readableOn(background, look.groupText) : look.groupText;
    const marker = look.activeBackground || primary;
    const activeText = look.activeStyle && look.activeStyle !== 'fill'
        ? (background ? readableOn(background, look.activeText || text) : look.activeText || text)
        : readableOn(marker, look.activeText);
    const barText = look.barBackground ? readableOn(look.barBackground, look.barText) : look.barText;
    return { background, text, groupText, marker, activeText, barText };
}

function typeClasses(look: MenuAppearance) {
    return [
        look.density && 'app-menu-density',
        look.fontSize && 'app-menu-font',
        look.weight && 'app-menu-weight',
        look.iconSize && 'app-menu-icon-size',
        look.icons && 'app-menu-icons',
        look.groupText && 'app-menu-groups',
        look.uppercaseGroups !== undefined && 'app-menu-case',
        look.radius !== undefined && 'app-menu-radius',
    ];
}

function paletteClasses(look: MenuAppearance, palette: ReturnType<typeof menuPalette>) {
    const { background, text, barText } = palette;
    return [
        (background || text) && 'app-menu-painted',
        (look.barBackground || barText) && 'app-menu-toolbar',
        (look.activeStyle || look.activeBackground || look.activeText || background || text)
            && `app-menu-mark-${look.activeStyle ?? 'fill'}`,
    ];
}

export function menuDesign(look: MenuAppearance, primary: string, mobile: boolean, bottom: boolean) {
    if (!Object.keys(look).length) return { className: mobile ? 'app-menu-mobile' : '', style: {} };
    const palette = menuPalette(look, primary);
    const { background, text, groupText, marker, activeText, barText } = palette;
    const classes = [
        mobile && 'app-menu-mobile',
        bottom && 'app-menu-has-bottom',
        look.side === 'right' && 'app-menu-right',
        look.showIcons === false && 'app-menu-no-icons',
        look.showDescriptions === false && 'app-menu-no-description',
        ...paletteClasses(look, palette),
        ...typeClasses(look),
    ];
    return {
        className: classes.filter(Boolean).join(' '),
        style: {
            '--app-nav-w': px(look.sidebarWidth),
            '--app-menu-bg': background,
            '--app-menu-text': text,
            '--app-menu-icons': look.icons,
            '--app-menu-marker': marker,
            '--app-menu-active': activeText,
            '--app-menu-groups': groupText,
            '--app-menu-bar-bg': look.barBackground,
            '--app-menu-bar-text': barText,
            '--app-menu-padding': look.density && density[look.density],
            '--app-menu-weight': look.weight && weight[look.weight],
            '--app-menu-font': px(look.fontSize),
            '--app-menu-icon-size': px(look.iconSize),
            '--app-menu-radius': px(look.radius),
            '--app-menu-case': look.uppercaseGroups === undefined ? undefined : look.uppercaseGroups ? 'uppercase' : 'none',
        },
    };
}
