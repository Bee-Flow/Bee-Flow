import { useDraggable } from '@dnd-kit/core';
import { Blocks, Code2, FileCode2, FolderOpen } from 'lucide-react';
import { useState, type PointerEventHandler, type ReactNode } from 'react';
import CmdButton from '@/components/shared/ribbon/CmdButton';
import RibbonCluster from '@/components/shared/ribbon/RibbonCluster';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { useCodeAvailable } from '../code/useCodeAvailable';
import { useMayDo } from '../collab/buildRights';
import CodeDrawer from '../code/CodeDrawer';
import { codePaletteDescription } from '../code/paletteText';
import AskAiButton from '../inspector/AskAiButton';
import { useAppEditor } from '../state/AppEditorContext';
import { findNode } from '../state/definitionOps';
import { codePaletteId } from './dnd';
import { useEditorChrome } from './EditorChromeContext';
import { hasVisualComponents, visualComponentName } from './visualIdentity';
import { componentsEnabled } from './componentPlacement';
import { useAdvancedMode } from './advancedMode';

/**
 * The palette's group of the app's own code components: one card per component the app declares
 * (`codeComponents`), placed by click or drag as a `code_component` naming it (dnd.ts
 * `palette:code:<Name>`), plus "Open code" (the selected instance's component, else the first)
 * and "All files", which open the code in a panel on the right. The bare `code_component` type is
 * never offered (dnd.ts NAMED_ONLY_TYPES): an instance without a name could not be saved. While the
 * app declares none, the group says in one short line that there is none yet (what a code
 * component is sits in the line's tooltip) and offers the AI button that asks the builder for one;
 * hidden while code components are off for the app. A search for the group's
 * own words ("code", its caption) shows the whole group. `orElse` is what shows when the group does
 * not (the ribbon's "no components match" line), so that line never stands beside the group.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The names of the code components `definition` declares, unless code components are off there. */
export function declaredCodeComponents(definition: unknown): string[] {
    if (!isObj(definition) || !isObj(definition.codeComponents) || !componentsEnabled(definition)) return [];
    return Object.keys(definition.codeComponents);
}

interface CodeCardProps extends Card { disabled: boolean; onAdd: (type: string, component?: string) => void }

function CodeCard({ name, label, description, visual, disabled, onAdd }: CodeCardProps) {
    const { t } = useTranslation();
    const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
        id: codePaletteId(name),
        data: { type: 'palette', componentType: 'code_component', component: name },
        disabled,
    });
    return (
        <CmdButton
            icon={visual ? Blocks : Code2}
            label={label}
            title={t('app_studio.palette.card_title', '{label} — click to add, or drag onto the canvas', { label })}
            desc={description}
            tipFooter={t('app_studio.palette.card_tip', 'Click to add — or drag it onto the canvas')}
            onClick={() => onAdd('code_component', name)}
            disabled={disabled}
            dragging={isDragging}
            grabbable
            buttonRef={setNodeRef}
            onPointerDown={listeners?.onPointerDown as PointerEventHandler<HTMLButtonElement> | undefined}
            aria-describedby={attributes['aria-describedby']}
            data-code-palette={name}
        />
    );
}

interface CodePaletteGroupProps { disabled: boolean; query: string; onAdd: (type: string, component?: string) => void; orElse?: ReactNode }

/** Whether a search names the group itself: its caption, a card's word, or "code". */
function groupMatches(query: string, t: TranslateFn): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [t('studio_code.palette_group', 'Code components'), t('studio_code.palette_card_label', 'Code component'), 'code'].some((w) => w.toLowerCase().includes(q));
}

/**
 * The group while the app has no code component yet: what one is, in one sentence, and the AI
 * button that drafts the request for the builder. Only while code components are on for the app
 * (the code overview says so), and only inside the editor, where the chat is.
 */
function AskForCodeComponent({ appId, query, disabled, orElse }: { appId: string; query: string; disabled: boolean; orElse: ReactNode }) {
    const { t } = useTranslation();
    const askAi = useEditorChrome()?.askAi;
    const matches = groupMatches(query, t);
    // Asked only when the group could show: in the editor (where the chat is) and for a matching search.
    const available = useCodeAvailable(appId, !!askAi && matches);
    const caption = t('studio_code.palette_group', 'Code components');
    if (!askAi || !available) return <>{orElse}</>;
    return (
        <RibbonCluster caption={caption}>
            <div className="flex items-center gap-2 px-1" data-code-palette-empty="true">
                <p className="whitespace-nowrap text-[11px] text-[var(--text-secondary)]" title={t('studio_code.palette_what', 'A code component is a part of the screen made to measure in code, for when no ready-made component fits.')}>
                    {t('studio_code.palette_none_short', 'No code components yet.')}
                </p>
                <AskAiButton disabled={disabled} onClick={() => askAi(t('studio_code.palette_ask_ai', 'Make a code component that '))}>
                    {t('studio_code.edit_with_ai', 'Edit')}
                </AskAiButton>
            </div>
        </RibbonCluster>
    );
}

type Card = { name: string; label: string; description: string | null; visual: boolean };

/** The cards of the declared components a search shows: all of them for the group's own words, else those whose name or label match. */
function visibleCards(definition: unknown, query: string, t: TranslateFn): Card[] {
    const decls = isObj(definition) && isObj(definition.codeComponents) ? definition.codeComponents : {};
    const textOf = (n: string, key: 'label' | 'description') => (isObj(decls[n]) && typeof decls[n][key] === 'string' && decls[n][key] ? decls[n][key] as string : null);
    const q = query.trim().toLowerCase();
    const showReusable = t('studio_visual.custom', 'Reusable components').toLowerCase().includes(q);
    const showLegacy = groupMatches(q, t);
    return declaredCodeComponents(definition).flatMap(name => {
        const visual = visualComponentName(definition, name, t);
        const label = visual ?? textOf(name, 'label') ?? name;
        const match = visual ? showReusable : showLegacy;
        if (!match && !name.toLowerCase().includes(q) && !label.toLowerCase().includes(q)) return [];
        const description = textOf(name, 'description') ?? (visual
            ? t('studio_component_ui.place', 'Add this component to the screen and choose its data and actions.')
            : codePaletteDescription('code_component', t));
        return [{ name, label, description, visual: !!visual }];
    });
}

/** The component of the selected instance, if a code component is selected. */
function selectedComponent(definition: unknown, selectedNodeId: string | null | undefined): string | null {
    const selected = selectedNodeId ? findNode(definition as Parameters<typeof findNode>[0], selectedNodeId)?.node : null;
    return selected?.type === 'code_component' && typeof selected.props?.component === 'string' ? selected.props.component : null;
}

/** Source tools remain available for existing components that require them. */
function SourceTools({ appId, focus }: { appId: string; focus: string }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState<{ focus: string | null } | null>(null);
    return (
        <>
            <CmdButton icon={FileCode2} label={t('studio_code.open_code', 'Open code')} onClick={() => setOpen({ focus })} />
            <CmdButton icon={FolderOpen} label={t('studio_code.all_files', 'All files')} onClick={() => setOpen({ focus: null })} />
            <CodeDrawer appId={appId} focus={open?.focus ?? null} open={open !== null} onClose={() => setOpen(null)} />
        </>
    );
}

export default function CodePaletteGroup({ disabled, query, onAdd, orElse = null }: CodePaletteGroupProps) {
    const { t } = useTranslation();
    const { definition, selectedNodeId } = useAppEditor();
    const canEdit = useMayDo('code_write');
    const appId = useEditorChrome()?.appId ?? null;
    const [advanced] = useAdvancedMode();
    if (!declaredCodeComponents(definition).length) return appId && componentsEnabled(definition) ? <AskForCodeComponent appId={appId} query={query} disabled={disabled} orElse={orElse} /> : <>{orElse}</>;
    const cards = visibleCards(definition, query, t);
    if (!cards.length) return <>{orElse}</>;
    const selected = selectedComponent(definition, selectedNodeId);
    const legacy = cards.filter(c => !c.visual);
    const selectedLegacy = legacy.find(c => c.name === selected);
    const focus = selectedLegacy ?? legacy[0];
    const source = focus && (advanced || selectedLegacy || !hasVisualComponents(definition));
    return (
        <RibbonCluster caption={source ? t('studio_code.palette_group', 'Code components') : t('studio_visual.custom', 'Reusable components')}>
            {cards.map((c) => <CodeCard key={c.name} {...c} disabled={disabled || (c.visual && !canEdit)} onAdd={onAdd} />)}
            {appId && source ? <SourceTools appId={appId} focus={focus.name} /> : null}
        </RibbonCluster>
    );
}
