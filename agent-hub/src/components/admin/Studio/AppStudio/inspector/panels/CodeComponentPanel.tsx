import VisualPartInspector from './VisualPartInspector';
import { useMayDo } from '../../collab/buildRights';
import { useAdvancedMode } from '../../editor/advancedMode';
import { visualDeclaration } from '../../editor/visualIdentity';
import { declared, acceptsAction } from '../../state/codeWiring';
import { isObject as isObj } from '../../state/actionSteps';
import { Code2 } from 'lucide-react';
import { useState } from 'react';
import Toggle from '@/components/shared/Toggle';
import useTranslation from '@/hooks/useTranslation';
import CodeDrawer from '../../code/CodeDrawer';
import { useEditorChrome } from '../../editor/EditorChromeContext';
import { registerInspector } from '../registry';
import BlockSummary from './BlockSummary';
import { labelOf, needsValue, PropInput, QueryInput } from './CodeComponentInputs';
import { SelectField, usePatch } from './kit';
import type { AppDefinition, AppNode, PanelProps } from '../appDefinition';

/**
 * code_component (spec: server/appStudio/componentSpecs/types/code_component.js): one placed
 * instance of a code component the app declares. The owner sets it up here: whether this instance
 * shows (`enabled`), every input the component declares with the picker a built-in component has
 * (a fixed value, the rows of a table, measures, an app variable: CodeComponentInputs.tsx), the
 * read behind each declared query, and what its events, targets and variables reach (Wiring).
 * "Open code" opens the component's code and build in the wide panel on the right (CodeDrawer).
 *
 * A required input without a value is marked in its label and in a sentence below: the draft
 * still saves (a warning), the publication waits for it. Choosing another component keeps only what the new one declares the same way, so
 * nothing of the old one is left that the app could not save.
 */

interface CodeComponentValue {
    component?: unknown;
    values?: unknown;
    events?: unknown;
    queries?: unknown;
    vars?: unknown;
    targets?: unknown;
    enabled?: unknown;
    design?: unknown;
}

type Obj = Record<string, unknown>;
const LABEL = 'text-xs font-medium text-[var(--text-secondary)]';

type Option = { value: string; label: string };

const PARTS = Object.freeze([['values', 'props'], ['events', 'events'], ['queries', 'queries'], ['vars', 'vars'], ['targets', 'targets']] as const);

/**
 * The instance's settings to keep when it switches from component `from` to `to`: per part, only
 * the names `to` declares exactly as `from` did. Parts the instance never had stay away.
 */
function settingsForSwitch(definition: unknown, props: Obj, from: string, to: string): Obj {
    const out: Obj = {};
    for (const [key, part] of PARTS) {
        if (props[key] === undefined) continue;
        const before = new Map(declared(definition, from, part).map(([n, d]) => [n, JSON.stringify(d)]));
        const same = new Set(declared(definition, to, part).filter(([n, d]) => before.get(n) === JSON.stringify(d)).map(([n]) => n));
        out[key] = isObj(props[key]) ? Object.fromEntries(Object.entries(props[key]).filter(([n]) => same.has(n))) : {};
    }
    return out;
}

/** The labels of the required props that have no value here (and no default to fall back on). */
function missingRequired(decls: Array<[string, Obj]>, values: Obj): string[] {
    return decls.filter(([prop, d]) => needsValue(d) && values[prop] === undefined).map(([prop, d]) => labelOf(d, prop));
}

/** The code components the app declares, by their own label (the name when it has none). */
function declaredOptions(definition: unknown): Option[] {
    const all = isObj(definition) && isObj(definition.codeComponents) ? definition.codeComponents : {};
    return Object.entries(all).map(([value, decl]) => ({ value, label: isObj(decl) && typeof decl.label === 'string' && decl.label ? decl.label : value }));
}

/** What each kind of wiring can point at: the app's actions, screens and variables. */
function wiringOptions(definition: Obj): Record<'events' | 'targets' | 'vars', Option[]> {
    const actions = isObj(definition.actions) ? Object.entries(definition.actions) : [];
    const screens = Array.isArray(definition.screens) ? definition.screens.filter(isObj) : [];
    const vars = Array.isArray(definition.variables) ? definition.variables.filter(isObj) : [];
    const named = (id: string, name: unknown) => ({ value: id, label: typeof name === 'string' && name ? name : id });
    return {
        events: actions.map(([id, a]) => named(id, isObj(a) ? a.name : null)),
        targets: screens.filter((s) => typeof s.id === 'string').map((s) => named(String(s.id), s.name)),
        vars: vars.filter((v) => typeof v.name === 'string').map((v) => named(String(v.name), v.name)),
    };
}

interface WiringProps { node: PanelProps<CodeComponentValue>['node']; definition: Obj; name: string; patch: (p: Obj) => void; disabled: boolean }

/**
 * What the code may reach, one picker per declaration: the action each event runs, the screen each
 * target opens, the app variable each variable reads (or writes, when declared writable). Nothing
 * picked is nothing reachable: the broker answers only what is wired here. The data the code reads
 * (its queries) has its own pickers (Inputs, ./CodeComponentInputs.tsx).
 */
function Wiring({ node, definition, name, patch, disabled }: WiringProps) {
    const { t } = useTranslation();
    const props = (node.props || {}) as Obj;
    const options = wiringOptions(definition);
    const canWire = useMayDo('code_write');
    const resultHint = t('studio_logic.return_missing', 'This event needs an action with a declared result. Ask AI to set one up.');
    const parts = [
        { part: 'events' as const, title: t('studio_code.wire_events', 'Action per event'), none: t('studio_code.wire_none_action', 'No action') },
        { part: 'targets' as const, title: t('studio_code.wire_targets', 'Screens it opens'), none: t('studio_code.wire_none_screen', 'No screen') },
        { part: 'vars' as const, title: t('studio_code.wire_vars', 'Variables it uses'), none: t('studio_code.wire_none_var', 'No variable') },
    ].filter(p => p.part !== 'events' || !visualDeclaration(definition, name))
        .map((p) => ({ ...p, decls: declared(definition, name, p.part) })).filter((p) => p.decls.length > 0);
    if (!parts.length) return null;
    return (
        <div className="flex flex-col gap-2" data-code-component-wiring="true">
            {parts.map(({ part, title, none, decls }) => {
                const current = isObj(props[part]) ? props[part] as Obj : {};
                const set = (key: string, value: string) => {
                    const next: Obj = { ...current };
                    if (value) next[key] = value;
                    else delete next[key];
                    patch({ [part]: next });
                };
                return (
                    <div key={part} className="flex flex-col gap-1">
                        <span className={LABEL}>{title}</span>
                        {decls.map(([key, decl]) => (
                            <SelectField
                                key={key}
                                label={labelOf(decl, key)}
                                value={typeof current[key] === 'string' ? current[key] as string : ''}
                                onChange={(v) => set(key, String(v))}
                                options={[{ value: '', label: none }, ...options[part].map(option => ({
                                    ...option, disabled: part === 'events' && !acceptsAction(definition.actions, decl, option.value),
                                }))]}
                                hint={part === 'events' && decl.returns === true && !current[key] ? resultHint : undefined}
                                disabled={disabled || !canWire}
                            />
                        ))}
                    </div>
                );
            })}
        </div>
    );
}

interface PickerProps { definition: unknown; props: Obj; name: string; patch: (p: Obj) => void; disabled: boolean }

/** Which declared component this place shows; a switch keeps only what the new one declares the same way. */
function ComponentPicker({ definition, props, name, patch, disabled }: PickerProps) {
    const { t } = useTranslation();
    const known = declaredOptions(definition);
    const isKnown = known.some((o) => o.value === name);
    let problem: string | null = null;
    if (!known.length) problem = t('studio_code.inspector_no_components', 'This app has no code components yet. Remove this place, or ask the builder to write one.');
    else if (!isKnown) problem = name ? t('studio_code.unknown_component', 'This component is not declared in the app.') : t('studio_code.inspector_component_missing', 'Choose which code component this place shows; until then the app cannot be saved.');
    return (
        <div className="flex flex-col gap-1">
            <SelectField
                label={t('studio_code.inspector_component', 'Component')}
                value={isKnown ? name : ''}
                onChange={(v) => { if (v && v !== name) patch({ component: String(v), ...settingsForSwitch(definition, props, name, String(v)) }); }}
                options={[{ value: '', label: t('studio_code.inspector_pick_component', 'Choose a code component') }, ...known]}
                disabled={disabled || known.length === 0}
            />
            {problem ? <p className="text-xs text-[var(--error-ink)]" role="alert">{problem}</p> : null}
        </div>
    );
}

interface InputsProps { node: PanelProps<CodeComponentValue>['node']; definition: AppDefinition; name: string; appId: string | null; patch: (p: Obj) => void; disabled: boolean }

/** The declared inputs of the component (`part` props → values, queries → queries), each with its picker. */
function Inputs({ node, definition, name, appId, patch, disabled, part }: InputsProps & { part: 'values' | 'queries' }) {
    const { t } = useTranslation();
    const decls = declared(definition, name, part === 'values' ? 'props' : 'queries');
    if (!decls.length) return null;
    const props = (node.props || {}) as Obj;
    const current = isObj(props[part]) ? props[part] as Obj : {};
    const set = (key: string, value: unknown) => {
        const next: Obj = { ...current };
        if (value === undefined) delete next[key];
        else next[key] = value;
        patch({ [part]: next });
    };
    const missing = part === 'values' ? missingRequired(decls, current) : [];
    const Input = part === 'values' ? PropInput : QueryInput;
    return (
        <div className="flex flex-col gap-2" data-code-component-inputs={part}>
            <span className={LABEL}>{part === 'values' ? t('studio_code.values', 'Settings') : t('studio_code.queries', 'Data it reads')}</span>
            {decls.map(([key, decl]) => (
                <Input key={key} name={key} decl={decl} value={current[key]} onChange={(v) => set(key, v)} appId={appId} definition={definition} node={node as AppNode} disabled={disabled} />
            ))}
            {missing.length ? (
                <p className="text-xs text-[var(--error-ink)]" data-code-component-missing="true">
                    {t('studio_code.inspector_needs_value', 'Still to fill in before the app can go live: {names}.', { names: missing.join(', ') })}
                </p>
            ) : null}
        </div>
    );
}

/** "Open code": the component's code and build in the wide panel on the right. */
function OpenCode({ appId, name }: { appId: string; name: string }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    return (
        <>
            <button
                type="button"
                className="inline-flex items-center gap-1.5 self-start text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                onClick={() => setOpen(true)}
                data-testid="code-component-code"
            >
                <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                {t('studio_code.open_code', 'Open code')}
            </button>
            <CodeDrawer appId={appId} focus={name || null} open={open} onClose={() => setOpen(false)} />
        </>
    );
}

function PlacementOptions({ definition, name, props, patch, disabled, visual }: PickerProps & { visual: boolean }) {
    const { t } = useTranslation();
    const [advanced] = useAdvancedMode();
    if (visual && !advanced && props.enabled !== false) return null;
    return (
        <>
            <Toggle
                label={visual ? t('studio_component_ui.visible', 'Show on this screen') : t('studio_code.inspector_enabled', 'Show this instance')}
                checked={props.enabled !== false}
                onChange={(on) => patch({ enabled: on })}
                disabled={disabled}
            />
            {!visual && <ComponentPicker definition={definition} props={props} name={name} patch={patch} disabled={disabled} />}
        </>
    );
}

function previewBundle(definition: AppDefinition) {
    const code = definition.code;
    return isObj(code) && typeof code.bundle === 'string' ? code.bundle : null;
}

function CodeComponentPanel({ node, definition, onCommit, disabled: locked = false }: PanelProps<CodeComponentValue>) {
    const appId = useEditorChrome()?.appId ?? null;
    const canEdit = useMayDo('code_write');
    const patch = usePatch(node, definition, onCommit);
    const props = node.props || {};
    const name = typeof props.component === 'string' ? props.component : '';
    const declaration = visualDeclaration(definition, name);
    const bundle = previewBundle(definition);
    const visual = !!declaration;
    const disabled = locked || (visual && !canEdit);
    const shared = { node, definition, name, appId, patch, disabled };
    return (
        <div className="flex flex-col gap-3" data-code-component-panel="true">
            {appId && visual && bundle ? <VisualPartInspector key={node.id} nodeId={node.id} local={props.design}
                declaration={declaration} appId={appId} bundle={bundle} name={name}
                definition={definition} onCommit={onCommit} patch={patch} disabled={disabled} /> : null}
            <PlacementOptions {...shared} props={props as Obj} visual={visual} />
            <Inputs {...shared} part="values" />
            <Inputs {...shared} part="queries" />
            <Wiring node={node} definition={definition as Obj} name={name} patch={patch} disabled={disabled} />
            {!visual && <BlockSummary node={node} definition={definition} block={{ inputs: props.values, events: props.events }} disabled={disabled} />}
            {appId && !visual ? <OpenCode appId={appId} name={name} /> : null}
        </div>
    );
}

registerInspector('code_component', CodeComponentPanel, { props: ['component', 'values', 'events', 'queries', 'vars', 'targets', 'enabled', 'design'] });
