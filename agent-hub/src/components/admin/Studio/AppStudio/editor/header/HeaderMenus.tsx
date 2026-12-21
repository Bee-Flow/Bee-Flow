/**
 * The header shares a role picker between the View as capsule and the ⋯
 * menu itself (⌘K, version history, "View as role…"). Both are AnchoredMenu
 * — portalled, so the center column's overflow clip can never cut them off.
 */
import { ArrowLeft, Check, ChevronDown, Command, Eye, History, ListChecks, MoreHorizontal, SlidersHorizontal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import type { DefinitionRole } from './useCommandActions';
import useTranslation from '@/hooks/useTranslation';
import { isMac, modKeyLabel } from '@/utils/platform';
import AnchoredMenu from '@/components/shared/AnchoredMenu';

interface MoreMenuItemProps {
    icon: LucideIcon;
    label: string;
    hint?: string | null;
    disabled?: boolean;
    onClick: () => void;
}

/** One row of the ⋯ menu. */
function MoreMenuItem({ icon, label, hint = null, disabled = false, onClick }: MoreMenuItemProps) {
    const Icon = icon;
    return (
        <button
            type="button"
            role="menuitem"
            disabled={disabled}
            onClick={onClick}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-[var(--bg-tertiary)] disabled:cursor-not-allowed disabled:opacity-50 text-[var(--text-primary)]"
        >
            <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
            <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
            {hint ? (
                <span className="text-[11px] text-[var(--text-tertiary)]">{hint}</span>
            ) : null}
        </button>
    );
}

/** One choice in a compact header menu, the current one checked. */
export function HeaderChoice({ label, checked, onClick }: { label: string; checked: boolean; onClick: () => void }) {
    return (
        <button
            type="button"
            role="menuitemradio"
            aria-checked={checked}
            onClick={onClick}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-[var(--bg-tertiary)] text-[var(--text-primary)]"
        >
            <span
                aria-hidden="true"
                className={`h-2 w-2 shrink-0 rounded-full ${checked ? '[background:var(--accent-primary)] [box-shadow:none]' : '[background:transparent] [box-shadow:inset_0_0_0_1.5px_var(--text-tertiary)]'}`}
            />
            <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
        </button>
    );
}

interface RoleOptions {
    roles: DefinitionRole[];
    previewRole: string | null;
    setPreviewRole: (roleKey: string | null) => void;
    /** The caller builds the app next to its owner: seeing everything is not "Owner" for them. */
    builder?: boolean;
}

function RoleItems({ roles, previewRole, setPreviewRole, builder, close }: RoleOptions & { close: () => void }) {
    const { t } = useTranslation();
    const label = builder ? t('app_studio.header.view_as_builder', 'Builder') : t('app_studio.header.view_as_owner_full', 'Owner (full view)');
    const pick = (id: string | null) => { close(); setPreviewRole(id); };
    return (
        <>
            <HeaderChoice label={label} checked={!previewRole} onClick={() => pick(null)} />
            {roles.map((r) => (
                <HeaderChoice key={r.id} label={r.name || r.id} checked={previewRole === r.id} onClick={() => pick(r.id)} />
            ))}
        </>
    );
}

interface ViewAsMenuProps extends RoleOptions {
    previewRoleName: string | null;
    previewing?: boolean;
}

/** View as role — a capsule that opens a menu. */
export function ViewAsMenu({ roles, previewRole, previewRoleName, setPreviewRole, previewing = false, builder = false }: ViewAsMenuProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const anchorRef = useRef<HTMLButtonElement>(null);
    const fold = previewing ? '@max-[1040px]/edhead:hidden' : '@max-[1060px]/edhead:hidden';
    const compact = previewing ? '@max-[760px]/edhead:hidden' : '@max-[650px]/edhead:hidden';
    const visibility = roles.length && !builder ? compact : fold;
    const ownerLabel = builder ? t('app_studio.header.view_as_builder', 'Builder') : t('app_studio.header.view_as_owner', 'Owner');
    return (
        <>
            <button
                type="button"
                ref={anchorRef}
                onClick={() => setOpen((o) => !o)}
                aria-label={t('app_studio.header.view_as_aria', 'View as role')}
                aria-haspopup="menu"
                aria-expanded={open}
                title={t('app_studio.header.view_as_title', 'Preview which screens and components a role sees')}
                data-testid="view-as-capsule"
                className={`inline-flex h-8 min-w-9 shrink items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] border px-2.5 text-xs hover:bg-[var(--bg-tertiary)] ${visibility}`}
                style={{
                    borderColor: previewRole ? 'var(--accent-primary)' : 'var(--border-default)',
                    background: 'var(--bg-card)',
                    color: 'var(--text-primary)',
                }}
            >
                <Eye className={`h-3.5 w-3.5 shrink-0 ${previewRole ? '[color:var(--accent-primary)]' : '[color:var(--text-tertiary)]'}`} aria-hidden="true" />
                <span className="@max-[1370px]/edhead:hidden text-[var(--text-secondary)]">{t('app_studio.header.view_as', 'View as')}</span>
                <span className={`min-w-0 max-w-36 truncate font-semibold ${fold}`}>{previewRoleName || ownerLabel}</span>
                <ChevronDown className={`h-3 w-3 shrink-0 text-[var(--text-tertiary)] ${fold}`} aria-hidden="true" />
            </button>
            <AnchoredMenu
                open={open}
                onClose={() => setOpen(false)}
                anchorRef={anchorRef}
                align="right"
                role="menu"
                minWidth={220}
                className="max-w-[min(22rem,90vw)] py-1 [background:var(--bg-secondary)]!"
            >
                <RoleItems roles={roles} previewRole={previewRole} setPreviewRole={setPreviewRole} builder={builder} close={() => setOpen(false)} />
            </AnchoredMenu>
        </>
    );
}

interface MoreMenuProps {
    roleOptions: RoleOptions;
    streamLock: boolean;
    onOpenCommand: () => void;
    /** Absent for someone who may not see the app's versions (a builder): the item is left out. */
    onOpenVersions?: () => void;
    advanced: boolean;
    onAdvancedChange: (on: boolean) => void;
    /** What the app did, without the Logic tab: only offered while Advanced mode is off (it is a tab of Logic otherwise). */
    onOpenRuns?: () => void;
}

/** The Advanced mode switch of the ⋯ menu: one checkbox row with the line that says what it shows. */
function AdvancedModeItem({ advanced, onToggle }: { advanced: boolean; onToggle: () => void }) {
    const { t } = useTranslation();
    return (
        <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={advanced}
            onClick={onToggle}
            className="flex w-full items-start gap-2 px-3 py-1.5 text-left text-sm hover:bg-[var(--bg-tertiary)] text-[var(--text-primary)]"
        >
            <SlidersHorizontal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
            <span className="flex-1">
                <span className="block">{t('studio_apps_effects.advanced_mode', 'Advanced mode')}</span>
                <span className="block text-[11px] text-[var(--text-tertiary)]">{t('studio_apps_effects.advanced_mode_hint', 'Show the step-by-step logic editors')}</span>
            </span>
            {advanced ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" /> : null}
        </button>
    );
}

/** ⋯ — ⌘K, version history, view-as at narrow widths. */
export function MoreMenu({ streamLock, onOpenCommand, onOpenVersions, advanced, onAdvancedChange, onOpenRuns, roleOptions }: MoreMenuProps) {
    const { t } = useTranslation();
    const [panel, setPanel] = useState<'more' | 'roles' | null>(null);
    const open = panel !== null;
    const close = () => setPanel(null);
    const anchorRef = useRef<HTMLButtonElement>(null);
    const paletteShortcut = isMac() ? `${modKeyLabel()}K` : `${modKeyLabel()}+K`;
    return (
        <>
            <button
                type="button"
                ref={anchorRef}
                onClick={() => setPanel(open ? null : 'more')}
                aria-label={t('app_studio.header.more', 'More')}
                title={t('app_studio.header.more', 'More')}
                aria-haspopup="menu"
                aria-expanded={open}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)]"
            >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </button>
            <AnchoredMenu
                key={panel}
                open={open}
                onClose={close}
                anchorRef={anchorRef}
                align="right"
                role="menu"
                minWidth={230}
                className="max-w-[min(22rem,90vw)] py-1 [background:var(--bg-secondary)]!"
            >
                {panel === 'roles' ? <>
                    <MoreMenuItem icon={ArrowLeft} label={t('app_studio.header.more', 'More')} onClick={() => setPanel('more')} />
                    <RoleItems {...roleOptions} close={close} />
                </> : <>
                    <MoreMenuItem
                        icon={Command}
                        label={t('app_studio.header.command_palette', 'Command palette')}
                        hint={paletteShortcut}
                        onClick={() => { close(); onOpenCommand(); }}
                    />
                    {onOpenVersions ? (
                        <MoreMenuItem
                            icon={History}
                            label={t('app_studio.header.version_history', 'Version history')}
                            disabled={streamLock}
                            onClick={() => { close(); onOpenVersions(); }}
                        />
                    ) : null}
                    <AdvancedModeItem advanced={advanced} onToggle={() => { close(); onAdvancedChange(!advanced); }} />
                    {advanced || !onOpenRuns ? null : (
                        <MoreMenuItem
                            icon={ListChecks}
                            label={t('studio_apps_effects.run_history', 'Run history')}
                            disabled={streamLock}
                            onClick={() => { close(); onOpenRuns(); }}
                        />
                    )}
                    <MoreMenuItem icon={Eye} label={t('app_studio.header.view_as_menu', 'View as role…')} onClick={() => setPanel('roles')} />
                </>}
            </AnchoredMenu>
        </>
    );
}
