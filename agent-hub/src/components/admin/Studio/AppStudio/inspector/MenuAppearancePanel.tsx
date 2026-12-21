import { useState } from 'react';
import { MENU_CHOICES, MENU_RANGES, MENU_COLORS, menuAppearance, patchMenuAppearance } from '@shared/appDefinition/menuAppearance.mts';
import type { MenuAppearance, MenuPatch } from '@shared/appDefinition/menuAppearance.mts';
import useTranslation from '@/hooks/useTranslation';
import ColorPicker from '@/components/shared/ColorPicker';
import Toggle from '@/components/shared/Toggle';
import Button from '@/components/shared/Button';
import NavGroupsDialog from '../editor/NavGroupsDialog';
import type { NavDefinition } from '../runtime/shell/navModel';
import { menuPalette } from '../runtime/shell/menuAppearance';
import { APP_COLOR_PRESETS, themeVars } from '../runtime/themeVars';
import { updateNav } from '../state/definitionOps';
import { INPUT_CLS, SelectField } from './panels/kit';
import type { ThemeSectionProps } from './themeSections';

type Choice = keyof typeof MENU_CHOICES;
type Metric = keyof typeof MENU_RANGES;
type Colour = typeof MENU_COLORS[number];
type Translate = ReturnType<typeof useTranslation>['t'];
type Edit = { look: MenuAppearance; workspace: boolean; change: (patch: MenuPatch | null) => void; disabled: boolean };

function labels(t: Translate) {
    return {
        theme: t('studio_menu.theme', 'Match app theme'), light: t('studio_menu.light', 'Light'),
        dark: t('studio_menu.dark', 'Dark'), brand: t('studio_menu.brand', 'Primary colour'),
        fill: t('studio_menu.fill', 'Filled'), line: t('studio_menu.line', 'Indicator line'),
        outline: t('studio_menu.outline', 'Outline'), compact: t('studio_menu.compact', 'Compact'),
        regular: t('studio_menu.regular', 'Regular'), roomy: t('studio_menu.roomy', 'Spacious'),
        medium: t('studio_menu.medium', 'Medium'), bold: t('studio_menu.bold', 'Bold'),
        left: t('studio_menu.left', 'Left'), right: t('studio_menu.right', 'Right'),
        auto: t('studio_menu.auto', 'Automatic'), expanded: t('studio_menu.expanded', 'Expanded'),
        collapsed: t('studio_menu.collapsed', 'Collapsed'), fixed: t('studio_menu.fixed', 'Always open'),
        collapsible: t('studio_menu.collapsible', 'Collapsible'), accordion: t('studio_menu.accordion', 'One open at a time'),
        drawer: t('studio_menu.drawer', 'Menu button'), bottom: t('studio_menu.bottom', 'Bottom bar'),
    };
}

function choiceField({ look, disabled, change }: Edit, t: Translate) {
    const names = labels(t);
    return function field(key: Choice, label: string, defaultValue?: string, hint?: string) {
        const options = MENU_CHOICES[key].map(value => ({ value, label: names[value] }));
        return <SelectField label={label} value={look[key] ?? defaultValue ?? options[0].value}
            options={options} disabled={disabled} hint={hint} onChange={v => change({ [key]: v })} />;
    };
}

/** Keep an unfinished number local. Commit once on Enter or blur so one Undo
 * restores the previous size. Clearing the number restores the layout default. */
function Size({ field, label, edit, fallback }: { field: Metric; label: string; edit: Edit; fallback: number }) {
    const [min, max] = MENU_RANGES[field];
    const value = edit.look[field];
    return (
        <label className="flex flex-col gap-1 text-xs font-medium">
            {label}
            <input key={value ?? 'auto'} type="number" step={1} min={min} max={max} className={INPUT_CLS}
                defaultValue={value} placeholder={String(fallback)} disabled={edit.disabled}
                onKeyDown={event => {
                    if (event.key === 'Escape') event.currentTarget.value = String(value ?? '');
                    if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
                }}
                onBlur={event => {
                    const el = event.currentTarget;
                    const next = el.value ? Math.min(max, Math.max(min, Math.round(el.valueAsNumber))) : null;
                    el.value = String(next ?? '');
                    if (next !== (value ?? null)) edit.change({ [field]: next });
                }} />
        </label>
    );
}

function Colours({ edit, primary }: { edit: Edit; primary: string }) {
    const { t } = useTranslation();
    const [target, setTarget] = useState<Colour>('background');
    const { look, disabled, change, workspace } = edit;
    const names = {
        background: t('studio_menu.background', 'Menu background'), text: t('studio_menu.text', 'Menu text'),
        icons: t('studio_menu.icons', 'Menu icons'), activeBackground: t('studio_menu.active_bg', 'Active item or indicator'),
        activeText: t('studio_menu.active_text', 'Active item text'), groupText: t('studio_menu.group_text', 'Group titles'),
        barBackground: t('studio_menu.bar_bg', 'Search bar background'), barText: t('studio_menu.bar_text', 'Search bar text'),
    };
    const available = MENU_COLORS.filter(key => workspace || !key.startsWith('bar'));
    const key = available.includes(target) ? target : 'background';
    const palette = menuPalette(look, primary);
    const derived = { ...palette, activeBackground: palette.marker, icons: palette.text, barBackground: undefined };
    const value = look[key] || derived[key] || (key === 'background' && workspace ? '#122339' : primary);
    return (
        <div className="flex flex-col gap-2">
            <SelectField label={t('studio_menu.colour', 'Menu colour')} value={key} disabled={disabled}
                options={available.map(k => ({ value: k, label: names[k] }))} onChange={v => setTarget(v as Colour)} />
            <ColorPicker value={value} onChange={v => change({ [key]: v })}
                presets={['#ffffff', '#122339', ...APP_COLOR_PRESETS]} allowCustom
                disabled={disabled} swatchSize={22} ariaLabel={names[key]} />
            {look[key] && <button type="button" className="self-start text-xs underline" disabled={disabled}
                onClick={() => change({ [key]: null })}>{t('studio_menu.reset_colour', 'Use default colour')}</button>}
            <p className="text-xs text-[var(--text-secondary)]">
                {t('studio_menu.contrast', 'Text adjusts for contrast on custom backgrounds.')}
            </p>
        </div>
    );
}

function SidebarSettings({ edit, rail }: { edit: Edit; rail: boolean }) {
    const { t } = useTranslation();
    const field = choiceField(edit, t);
    return <>
        {field('side', t('studio_menu.side', 'Menu position'))}
        {!rail && <>
            <Size edit={edit} field="sidebarWidth" label={t('studio_menu.width', 'Sidebar width (px)')} fallback={edit.workspace ? 236 : 240} />
            {field('initialState', t('studio_menu.initial', 'When first opened'), 'auto',
                t('studio_menu.remember', 'Viewers can expand or collapse the menu. Their choice is remembered.'))}
            {field('groupStyle', t('studio_menu.groups', 'Screen groups'), edit.workspace ? 'collapsible' : 'fixed')}
        </>}
    </>;
}

function MenuOptions({ edit, style, hasBar, primary }: { edit: Edit; style: string; hasBar: boolean; primary: string }) {
    const { t } = useTranslation();
    const { look, workspace, change, disabled } = edit;
    const field = choiceField(edit, t);
    const sidebar = style === 'sidebar' || workspace;
    return (
        <div className="mt-3 flex flex-col gap-3">
            {field('tone', t('studio_menu.tone', 'Menu theme'))}
            {field('activeStyle', t('studio_menu.active', 'Current screen'))}
            <Colours edit={edit} primary={primary} />
            <div className="grid grid-cols-2 gap-3">
                {field('density', t('studio_menu.spacing', 'Spacing'), 'regular')}
                {field('weight', t('studio_menu.weight', 'Text weight'), 'medium')}
                <Size edit={edit} field="fontSize" label={t('studio_menu.font_size', 'Text size (px)')} fallback={14} />
                <Size edit={edit} field="iconSize" label={t('studio_menu.icon_size', 'Icon size (px)')} fallback={16} />
                <Size edit={edit} field="radius" label={t('studio_menu.radius', 'Corners (px)')} fallback={8} />
            </div>
            {(sidebar || style === 'rail') && <SidebarSettings edit={edit} rail={style === 'rail'} />}
            {hasBar && <Toggle checked={look.showSearch ?? workspace} size="sm" disabled={disabled}
                label={t('studio_menu.search', 'Show screen search')} onChange={v => change({ showSearch: v })} />}
            {hasBar && field('mobile', t('studio_menu.mobile', 'On small screens'), 'drawer',
                t('studio_menu.mobile_hint', 'The bottom bar shows the first four screens. Open More for other screens and links.'))}
            <Toggle checked={look.showIcons !== false} size="sm" disabled={disabled}
                label={t('studio_menu.show_icons', 'Show icons beside labels')} onChange={v => change({ showIcons: v })} />
            {sidebar && <Toggle checked={!!look.showDescriptions} size="sm" disabled={disabled}
                label={t('studio_menu.descriptions', 'Show descriptions in sidebar')} onChange={v => change({ showDescriptions: v })} />}
            {!sidebar && <Toggle checked={look.showDescriptions !== false} size="sm" disabled={disabled}
                label={t('studio_menu.show_details', 'Show descriptions in menus')} onChange={v => change({ showDescriptions: v })} />}
            <Toggle checked={look.uppercaseGroups !== false} size="sm" disabled={disabled}
                label={t('studio_menu.capitals', 'Uppercase group titles')} onChange={v => change({ uppercaseGroups: v })} />
            <Toggle checked={!!look.showSingle} size="sm" disabled={disabled}
                label={t('studio_menu.single', 'Show menu for a single screen')} onChange={v => change({ showSingle: v })} />
            <Button size="sm" variant="secondary" disabled={disabled || !Object.keys(look).length} onClick={() => change(null)}>
                {t('studio_menu.reset', 'Reset menu appearance')}
            </Button>
        </div>
    );
}

// Remount on a permission change so a stale dialog cannot reopen.
function GroupEditor({ definition, disabled, onCommit }: Pick<ThemeSectionProps, 'definition' | 'disabled' | 'onCommit'>) {
    const { t } = useTranslation();
    const [groups, setGroups] = useState(false);
    return <>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={() => setGroups(true)}>
            {t('studio_apps_edit.nav_groups.title', 'Manage navigation')}
        </Button>
        {!disabled && <NavGroupsDialog open={groups} definition={definition as NavDefinition} onCommit={onCommit} onClose={() => setGroups(false)} />}
    </>;
}

export default function MenuAppearancePanel({ definition, disabled, onCommit }: ThemeSectionProps) {
    const { t } = useTranslation();
    const nav = definition.nav as { style?: string; appearance?: unknown; header?: string } | undefined;
    const style = nav?.style || 'tabs';
    const look = menuAppearance(nav?.appearance);
    const change = (patch: MenuPatch | null) => {
        if (disabled) return;
        const appearance = patchMenuAppearance(look, patch);
        if (JSON.stringify(look) !== JSON.stringify(appearance || {})) onCommit(updateNav(definition, { appearance }));
    };
    if (style === 'none') return null;
    return <>
        <GroupEditor key={String(!!disabled)} disabled={disabled} definition={definition} onCommit={onCommit} />
        <details>
            <summary className="cursor-pointer text-sm font-medium">{t('studio_menu.appearance', 'Menu appearance')}</summary>
            <MenuOptions edit={{ look, workspace: style === 'workspace', disabled: !!disabled, change }}
                primary={themeVars(definition.theme)['--app-primary']!} style={style} hasBar={nav?.header !== 'hidden'} />
        </details>
    </>;
}
