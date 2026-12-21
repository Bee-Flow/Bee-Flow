import { tryEvaluate } from '@shared/expr/engine.mjs';
import { hasFixedFrameProps } from '@shared/appDefinition/codeOps.mjs';
import { roleAllows } from './roleGate';
import { EyeOff, FileQuestion, TriangleAlert } from 'lucide-react';
import { useMemo, type JSX } from 'react';
import './css/layout.css';
import './css/look.css';
import './css/motion.css';
import './css/themeScope.css';
import './app-tokens.css';
import { appDesignProps } from './appDesign';
import AppSection from './AppSection';
import { actionResults } from './code/actionResult';
import { APP_COMPONENT_TYPES } from './componentRegistry';
import { FieldDisabledContext } from './formContext';
import NodeErrorBoundary, { nodeSignature } from './nodeError';
import { evalBoolFlag, evalVisibility } from './nodeVisibility';
import { resolveBinding } from './resolveBinding';
import { isVisualScreen } from './code/visualScreen';
import { RuntimeProvider, ScopeProvider, DEFAULT_RUNTIME, buildScope, rowKey, useRuntime, type ExpressionScope, type RuntimeValue } from './RuntimeContext';
import { isFill, resolveNodeStyle } from './styleResolver';
import { applyStyleWhen } from './conditionalStyle';
import BackgroundImageLayer from './assets/BackgroundImageLayer';
import { withAuthorClass } from './appCss';
import { themeVars } from './themeVars';
import { screenThemeScope } from './themeScope';
import { tileClickProps } from './tileClick';
import { ItemTemplateContext, type RenderNodes } from './itemTemplate';
import NodeTooltip from './NodeTooltip';
import { definitionReadsUi, useUiScope } from './uiState';
import useTranslation from '@/hooks/useTranslation';
import type React from 'react';
import type { ActionState } from './actionRunner/core';
import type { AppRendererProps, NodeWrapperProps, ThemeLike, UnknownTypeProps, FormulaErrorBadgeProps, DisabledWrapProps, RenderChildrenOpts, RenderNodeProps } from './AppRenderer.types';
import type { NodeProps } from './components/appNode.types';
import type { DataState } from './DataContext';
import type { AppNode } from '../inspector/appDefinition';
import type { BindingInput } from './resolveBinding.types';

/**
 * App Studio runtime — the renderer shared by the editor canvas and the
 * end-user run view (NO editor imports in runtime/ — the editor customizes
 * behaviour exclusively through props: NodeWrapper, onSelectNode, runAction…).
 *
 * v2 adds formula-driven behaviour, all evaluated against the shared
 * expression scope (buildScope) and always tolerant of half-configured state:
 *   - visibility — node.visible OR node.visibleWhen, each a boolean or a
 *     {kind:'formula',expr} (the only shapes canonicalize.js keeps).
 *   - enablement — node.enabledWhen / node.readOnly, same two shapes, disable
 *     the node
 *     via an inert wrapper (no per-component wiring; works for any node).
 *   - computed   — formulas override regular node props only. Frame settings stay fixed.
 *   - repetition — node.repeat / node.forEach (a binding → array) renders the
 *     node's children once per item with a per-row scope carrying item/index.
 *
 * Guarantees (unchanged):
 *   - every node renders inside NodeWrapper AND a per-node error boundary;
 *   - unknown types render a neutral placeholder naming the type;
 *   - visible:false nodes are skipped in run mode but stay findable in edit
 *     mode (40% opacity + an EyeOff badge). A formula that errors shows a
 *     subtle "formula error" badge in edit mode only — never a crash.
 *
 * NodeWrapper contract: ({ node, className, style, children }) — it renders
 * the node's GRID CELL, so a custom wrapper must spread className/style onto
 * its outermost element to keep the 12-column placement.
 */

const MAX_WIDTHS: Record<string, string> = { narrow: '640px', medium: '960px', wide: '1280px', full: 'none' };

const noop = () => {};

function DefaultNodeWrapper({ node, className, style, children, interactive = null }: NodeWrapperProps) {
    // `interactive`: a clickable tile (./tileClick.ts), run mode only; absent, the cell is what it was.
    return (
        <div data-node-id={node.id} data-app-type={node.type} className={interactive ? `${className || ''} cursor-pointer` : className} style={style} {...interactive}>
            {children}
        </div>
    );
}

function UnknownType({ type }: UnknownTypeProps) {
    const { t } = useTranslation();
    return (
        <div
            className="flex items-center gap-2 border border-dashed px-3 py-2 text-sm [border-color:var(--border-default)]! [color:var(--text-muted)]! [border-radius:var(--app-radius)]"
        >
            <FileQuestion className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('studio_apps_runtime.renderer.unknown_component', 'Unknown component: {type}', { type: String(type) })}</span>
        </div>
    );
}

// ── Formula evaluation (never throws — tryEvaluate degrades) ────────────────

/** { disabled, error }. enabledWhen falsy / readOnly / disabled → disabled. */
function evalEnabled(node: AppNode, scope: ExpressionScope) {
    let disabled = node.disabled === true;
    let error: string | null = null;

    // readOnly is a boolean-or-formula flag too (canonicalize cleans all three
    // together), so a computed "read-only while the order is locked" has to be
    // evaluated rather than compared against `true`.
    const ro = evalBoolFlag(node.readOnly, scope);
    if (ro.set) {
        if (ro.error) error = ro.error;
        if (ro.value) disabled = true;
    }

    const when = evalBoolFlag(node.enabledWhen, scope);
    if (when.set) {
        if (when.error) error = error || when.error;
        if (!when.value) disabled = true;
    }
    return { disabled, error };
}

/**
 * { props, error }. Evaluate node.computed[key] (formula string or binding).
 * A formula that ERRORED overrides nothing — the authored prop stays visible
 * (with the edit-mode badge), because a typo must not blank the component.
 */
function evalComputed(node: AppNode, scope: ExpressionScope, bag: { actionState: ActionState; dataState: DataState; }) {
    const computed = hasFixedFrameProps(node.type) ? null : node.computed;
    if (!computed || typeof computed !== 'object') return { props: null, error: null };
    const overrides: Record<string, unknown> = {};
    let count = 0;
    let error: string | null = null;
    for (const [key, entry] of Object.entries(computed)) {
        let r: { value: unknown; error: unknown };
        if (typeof entry === 'string') r = tryEvaluate(entry, scope);
        else if (entry && typeof entry === 'object') r = resolveBinding(entry as BindingInput, { ...bag, scope });
        else continue;
        if (r.error) {
            if (!error) error = r.error as string;
            continue;
        }
        overrides[key] = r.value;
        count += 1;
    }
    return { props: count ? overrides : null, error };
}

function HiddenBadge() {
    const { t } = useTranslation();
    return (
        <span
            className="inline-flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-[var(--text-secondary)]"
            data-app-hidden-badge="true"
        >
            <EyeOff className="w-3 h-3" aria-hidden="true" />
            {t('studio_apps_runtime.renderer.hidden', 'Hidden')}
        </span>
    );
}

function FormulaErrorBadge({ message }: FormulaErrorBadgeProps) {
    const { t } = useTranslation();
    return (
        <span
            className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-600 dark:text-amber-400"
            data-app-formula-error="true"
            title={message || t('studio_apps_runtime.renderer.formula_not_evaluated', 'This formula could not be evaluated.')}
        >
            <TriangleAlert className="w-3 h-3" aria-hidden="true" />
            {t('studio_apps_runtime.renderer.formula_error', 'Formula error')}
        </span>
    );
}

/** The edit canvas's notes on a cell, OVER its (positioned) top-left corner: in the flow they added height the run view lacks. */
function EditBadges({ hidden, formulaError }: { hidden: boolean; formulaError: string | null }) {
    if (!hidden && !formulaError) return null;
    return (
        <span className="absolute left-1 top-1 z-[3] inline-flex items-center gap-1.5 rounded px-1 py-0.5 [background:var(--bg-card)] shadow-sm" data-app-edit-badges="true">
            {hidden ? <HiddenBadge /> : null}
            {formulaError ? <FormulaErrorBadge message={formulaError} /> : null}
        </span>
    );
}

function DisabledWrap({ children }: DisabledWrapProps) {
    return (
        <FieldDisabledContext.Provider value={true}>
            <div
                data-app-disabled="true"
                aria-disabled="true"
                inert={true}
                className="[opacity:0.6] [pointer-events:none]"
            >
                {children}
            </div>
        </FieldDisabledContext.Provider>
    );
}

function renderVisibility(node: AppNode, scope: ExpressionScope, role: string | null, mode: string) {
    if (!node || typeof node !== 'object' || !roleAllows(node, role)) return null;
    const vis = evalVisibility(node, scope);
    return vis.hidden && mode !== 'edit' ? null : vis;
}

const rendersOutsideGrid = (node: AppNode, mode: string) => node.type === 'modal' && mode !== 'edit';

function renderChildren(node: AppNode, scope: ExpressionScope, opts: RenderChildrenOpts) {
    const children = Array.isArray(node.children) ? node.children : null;
    if (!children) return undefined;
    const { actionState, dataState, NodeWrapper, mode, previewRole, gridCells } = opts;

    // A fill grid needs the cells in actual flow order before it assigns the
    // grow track. Reuse that visibility decision when rendering each cell.
    const renderChild = (child: AppNode, childScope: ExpressionScope, key: string) => {
        const visibility = gridCells ? renderVisibility(child, childScope, previewRole, mode) : undefined;
        if (visibility === null) return null;
        if (gridCells && !rendersOutsideGrid(child, mode)) gridCells.push(child);
        return (
            <RenderNode key={key} node={child} scope={childScope} NodeWrapper={NodeWrapper} mode={mode} visibility={visibility} />
        );
    };

    let childBase = scope;
    if (node.type === 'form') {
        // Keep the name fallback in lockstep with AppForm's registerFormValue.
        const formName = node.props?.name || node.id;
        childBase = { ...scope, form: ((scope.forms && scope.forms[formName]) || {}) as Record<string, unknown> };
    }

    // A `repeater`'s array lives in its schema-documented prop (props.source);
    // node.repeat/forEach are the generic escape hatch and win when present.
    // Reading props.source here means persisted/published repeaters (which only
    // carry props.source, not a normalized forEach) repeat correctly too.
    const repeatBinding = node.repeat || node.forEach
        || (node.type === 'repeater' ? node.props?.source as BindingInput : null);
    if (repeatBinding) {
        const { value } = resolveBinding(repeatBinding, { actionState, dataState, scope });
        const items = Array.isArray(value) ? value : [];
        return items.flatMap((item, index) => {
            const childScope = { ...childBase, item, index, value: item };
            const row = rowKey(item, index);
            return children.map((child) => renderChild(child, childScope, `${child.id}::${row}`));
        });
    }

    return children.map((child) => renderChild(child, childBase, child.id));
}

function RenderNode({ node, scope, NodeWrapper, mode, visibility }: RenderNodeProps) {
    const runtime = useRuntime();
    const nodeScope = scope || runtime.scope || DEFAULT_RUNTIME.scope;
    const previewRole = runtime.previewRole as string | null;
    const vis = visibility ?? renderVisibility(node, nodeScope, previewRole, mode);
    if (!vis) return null;
    const hidden = vis.hidden;

    const enabled = evalEnabled(node, nodeScope);
    const computedRes = evalComputed(node, nodeScope, {
        actionState: runtime.actionState,
        dataState: runtime.dataState,
    });
    // node.styleWhen (schema 3, conditionalStyle.ts): the same node when it has no rule list, so
    // the cell and the component read the conditional knobs the way they read the base style.
    const conditional = applyStyleWhen(node, nodeScope);
    const formulaError = vis.error || enabled.error || computedRes.error || conditional.error || null;

    const effProps = computedRes.props
        ? { ...(node.props || {}), ...computedRes.props }
        : node.props;
    const effectiveNode = effProps === node.props ? conditional.node : { ...conditional.node, props: effProps };

    const entry = APP_COMPONENT_TYPES[node.type];
    let content: JSX.Element;
    if (!entry) {
        content = <UnknownType type={node.type} />;
    } else {
        const Component = entry.Component as React.ComponentType<NodeProps>;
        const gridCells: AppNode[] | null = isFill(effectiveNode) && ['tab', 'container', 'card'].includes(node.type) ? [] : null;
        const children = renderChildren(effectiveNode, nodeScope, {
            actionState: runtime.actionState,
            dataState: runtime.dataState,
            NodeWrapper,
            mode,
            previewRole,
            gridCells,
        });
        const componentNode = gridCells ? { ...effectiveNode, children: gridCells } : effectiveNode;
        content = <Component node={componentNode}>{children}</Component>;
    }
    // Schema 3: a hover and focus text on any node (./NodeTooltip.tsx); without one nothing wraps.
    if (typeof node.tooltip === 'string' && node.tooltip) content = <NodeTooltip text={node.tooltip}>{content}</NodeTooltip>;

    // A modal renders no inline box in run mode — closed it is null, open its
    // dialog portals to the body. Emitting the usual grid cell for it painted
    // an EMPTY padded span-12 row (plus the section's row gap) into every
    // section hosting one: on the merged work screens that was a visible dead
    // band between the header and the content. Edit mode keeps the cell so the
    // canvas still has a box to select.
    if (rendersOutsideGrid(node, mode)) {
        const bare = (
            <NodeErrorBoundary type={node.type} signature={nodeSignature(node)} scope={nodeScope} mode={mode}>
                {content}
            </NodeErrorBoundary>
        );
        return nodeScope === runtime.scope ? bare : <ScopeProvider scope={nodeScope}>{bare}</ScopeProvider>;
    }

    const { className, style } = resolveNodeStyle(effectiveNode, { design: runtime.appDesign });
    const cellStyle = hidden ? { ...style, opacity: 0.4 } : style;

    const interactive = tileClickProps(node, mode, runtime.runAction, enabled.disabled);
    const cell = (
        <NodeWrapper node={node} className={withAuthorClass(className, node)} style={cellStyle} {...(interactive ? { interactive } : null)}>
            {node.style?.backgroundImage ? <BackgroundImageLayer image={node.style.backgroundImage} fit={node.style.backgroundFit} overlay={node.style.backgroundOverlay} /> : null}
            <NodeErrorBoundary type={node.type} signature={nodeSignature(node)} scope={nodeScope} mode={mode}>
                <EditBadges hidden={hidden} formulaError={mode === 'edit' ? formulaError : null} />
                {enabled.disabled ? <DisabledWrap>{content}</DisabledWrap> : content}
            </NodeErrorBoundary>
        </NodeWrapper>
    );

    // A per-row / per-form scope has to reach the COMPONENT and everything
    // below it, not just the formulas evaluated here — components resolve
    // their own bindings against useRuntime().scope. ScopeProvider renders no
    // DOM, so the grid cell stays a direct child of the section.
    if (nodeScope === runtime.scope) return cell;
    return <ScopeProvider scope={nodeScope}>{cell}</ScopeProvider>;
}

export function ScreenHiddenNotice({ preview = false }: { preview?: boolean }) {
    const { t } = useTranslation();
    return (
        <div
            className="flex items-center gap-2 border border-dashed px-4 py-6 text-sm [border-color:var(--border-default)]! [color:var(--text-muted)]! [border-radius:var(--app-radius)]"
            data-app-screen-role-hidden="true"
            role="status"
        >
            <EyeOff className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
                {preview ? t('studio_apps_runtime.screen_hidden_preview', 'This screen isn’t visible to the previewed role.') : t('studio_apps_runtime.screen_hidden_live', 'You don’t have access to this page. Ask whoever shared this app if you need it.')}
            </span>
        </div>
    );
}

export default function AppRenderer({
    definition,
    screenId,
    mode = 'run',
    NodeWrapper = DefaultNodeWrapper,
    actionState,
    dataState,
    runAction,
    onSelectNode,
    selectedNodeId = null,
    selectedNodeIds = null,
    recentlyAddedIds,
    registerFormValue = null,
    currentUser = null,
    previewRole = null,
    vars,
    setVar = null, navigate = null,
    forms,
    screenParams,
    initialUi = null,
}: AppRendererProps) {
    const screen = useMemo(() => {
        const screens = definition?.screens || [];
        return screens.find((s) => s.id === screenId)
            || screens.find((s) => s.id === definition?.homeScreenId)
            || screens[0]
            || null;
    }, [definition?.screens, screenId, definition?.homeScreenId]);

    // One timestamp for this renderer's lifetime — every buildScope call in a
    // render pass reads the same now/today so formulas are internally consistent.
    const nowStamp = useMemo(() => new Date().toISOString(), []);
    const todayStamp = nowStamp.slice(0, 10);

    // The design a component may need in JS rather than CSS (chart palette,
    // motion gating). `primary` rides along so a palette can be derived without
    // reaching for the definition. null = no design authored = today's look.
    const themePrimary = (definition?.theme as ThemeLike | undefined)?.primary;
    const appDesignContext = useMemo(() => {
        const d = definition?.design;
        if (!d || typeof d !== 'object') return null;
        return { ...d, primary: themePrimary || '' };
    }, [definition?.design, themePrimary]);

    // The `ui` root (uiState.ts): only for a definition that reads it, so no other app re-renders for a tab switch.
    const ui = useUiScope(definitionReadsUi(definition));

    const baseScope = useMemo(() => buildScope({
        actionState: actionState || {},
        dataState: dataState || {},
        currentUser: currentUser || null,
        vars: vars || {},
        forms: forms || {},
        screen: { id: screen?.id, name: screen?.name, params: screenParams || {} },
        now: nowStamp,
        today: todayStamp,
        ui,
    }), [actionState, dataState, currentUser, vars, forms, screen?.id, screen?.name, screenParams, nowStamp, todayStamp, ui]);

    // definition.format (schema 3, appFormat.ts); absent = every value written as before.
    const appFormat = definition?.format ?? null;
    const linkHosts = Array.isArray(definition?.allowedLinkHosts) ? (definition.allowedLinkHosts as string[]) : null;
    const [appCode, appCodeComponents] = [definition?.code ?? null, definition?.codeComponents ?? null]; // schema 4: code pin, declared components
    const projectScreen = isVisualScreen(screen, appCodeComponents);
    const results = useMemo(() => appCodeComponents ? actionResults(definition?.actions) : undefined, [appCodeComponents, definition?.actions]);
    const runtimeValue = useMemo<RuntimeValue>(() => ({
        mode: mode === 'edit' ? 'edit' : 'run',
        selectedNodeId,
        // Multi-select: the whole set of selected node ids (editor only). A
        // single-select is a one-element set; run view / legacy callers pass
        // null and readers fall back to selectedNodeId.
        selectedNodeIds: selectedNodeIds instanceof Set ? selectedNodeIds : null,
        onSelectNode: onSelectNode || noop,
        recentlyAddedIds: recentlyAddedIds instanceof Set
            ? recentlyAddedIds
            : new Set(recentlyAddedIds || []),
        actionState: actionState || {},
        dataState: dataState || {},
        runAction: runAction || noop,
        registerFormValue,
        currentUser: currentUser || null,
        previewRole: previewRole || null,
        // setVar lets interactive components (filter_bar) publish into the
        // action-variable scope; falls back to DEFAULT_RUNTIME's noop.
        setVar: typeof setVar === 'function' ? setVar : noop,
        // App Design v2 for the components that need more than a CSS variable
        // (charts pick a palette, motion-aware components gate animation).
        // Resolved ONCE here; null when the app has no design, so every
        // consumer's fallback is today's behaviour.
        appDesign: appDesignContext,
        initialUi: initialUi && typeof initialUi === 'object' ? initialUi : null,
        appFormat,
        linkHosts,
        appCode, appCodeComponents, projectScreen, actionResults: results, navigate: typeof navigate === 'function' ? navigate : null,
        scope: baseScope,
    }), [mode, selectedNodeId, selectedNodeIds, onSelectNode, recentlyAddedIds, actionState, dataState, runAction, registerFormValue, currentUser, previewRole, setVar, appDesignContext, initialUi, appFormat, linkHosts, appCode, appCodeComponents, projectScreen, results, navigate, baseScope]);

    // The item templates of list rows and kanban cards (./itemTemplate.tsx, schema 3) render
    // their nodes through this renderer, so they are ordinary cells with the per-row scope.
    const renderTemplate = useMemo<RenderNodes>(() => (nodes, scope, keyPrefix) => nodes.map((child) => (
        <RenderNode key={`${child.id}::${keyPrefix}`} node={child} scope={scope} NodeWrapper={NodeWrapper} mode={mode} />
    )), [NodeWrapper, mode]);

    if (!definition) return null;
    if (!screen) return null;

    // Screen-level role gate (editor preview only): if the whole screen is
    // hidden from the previewed role, show a neutral notice instead of its
    // contents. Row-level security is server-enforced — this is UX.
    const screenHidden = !roleAllows(screen, previewRole);

    // A full-height section only works if every wrapper above it also has a
    // definite height. Applied conditionally so a normal screen renders
    // byte-identically to before.
    const hasFillSection = (screen.sections || []).some((s) => (s?.style as { height?: unknown } | undefined)?.height === 'fill');

    // `flex flex-col` is the fix, not decoration. The max-width wrapper below
    // already asked for `flex-1`, but this element was a plain block — there is
    // no CSS rule for .app-runtime anywhere in the repo — so that flex-basis was
    // inert and the wrapper collapsed to content height. A full-height screen
    // therefore rendered as a short band with dead space under it, which is
    // exactly what a large monitor made obvious.
    //
    // `flex-1` is for AppShell's flex-column <main>; in the editor's block-parent
    // canvas it is inert and `h-full` carries the height. One string, right in
    // both hosts.
    // Design layer (App Design v2): identity in, nothing out — an absent or
    // all-default definition.design adds no class and no style keys here.
    // screen.theme (schema 3, themeScope.ts): the app theme itself and no extra style without one.
    const scoped = screenThemeScope(definition.theme, screen);
    const design = appDesignProps(definition, scoped.theme, scoped.override);
    // A screen change fades the new screen in. The animation reads
    // --app-motion-med, which is 0ms under design.motion 'none' AND under the
    // OS reduced-motion setting — so this is free for anyone who opted out.
    // Full project screens retain their one frame and context when the route changes.
    // The active leaf remounts so React disposes its own subscriptions and effects.
    const projectKey = projectScreen ? 'studio:project' : undefined;
    const runtimeClass = `app-runtime app-screen-enter w-full${hasFillSection ? ' h-full min-h-0 flex-1 flex flex-col' : ''}${design.className ? ` ${design.className}` : ''}${scoped.className}`;

    return (
        <RuntimeProvider value={runtimeValue || DEFAULT_RUNTIME}>
            <ItemTemplateContext.Provider value={renderTemplate}>
            <div
                key={projectKey ?? screen.id}
                className={runtimeClass}
                data-app-screen={screen.id}
                data-app-screen-kind={(screen.kind as string | undefined) || 'page'}
                data-app-appearance={scoped.appearance}
                // The CSS hook the responsive-visibility knobs key off: their
                // media rules skip anything under data-app-edit, so authored
                // hides never make a node unselectable on the canvas (the same
                // promise evalVisibility keeps by rendering hidden nodes at 40%).
                data-app-edit={mode === 'edit' ? 'true' : undefined}
                style={{ ...themeVars(definition.theme as ThemeLike | undefined), ...design.style, ...scoped.style, color: 'var(--text-primary)' }}
            >
                <div
                    className={`w-full flex flex-col${hasFillSection ? ' flex-1 min-h-0' : ''}`}
                    style={{ maxWidth: MAX_WIDTHS[screen.maxWidth as string] || MAX_WIDTHS.medium, margin: '0 auto' }}
                >
                    {screenHidden ? <ScreenHiddenNotice preview={mode === 'edit'} /> : null}
                    {!screenHidden && (screen.sections || []).map((section) => (
                        <AppSection key={projectKey ?? section.id} section={section} theme={scoped.theme}>
                            {(section.children || []).map((node) => (
                                <RenderNode
                                    key={projectKey ?? node.id}
                                    node={node}
                                    scope={baseScope}
                                    NodeWrapper={NodeWrapper}
                                    mode={mode}
                                />
                            ))}
                        </AppSection>
                    ))}
                </div>
            </div>
            </ItemTemplateContext.Provider>
        </RuntimeProvider>
    );
}
