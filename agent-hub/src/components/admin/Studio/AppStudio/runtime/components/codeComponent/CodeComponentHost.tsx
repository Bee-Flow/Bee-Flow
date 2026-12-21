import { Button } from '@/components/shared/Button';
import { useOptionalAppEditor } from '@/components/admin/Studio/AppStudio/state/AppEditorContext';
import { isObject } from '@/components/admin/Studio/AppStudio/state/actionSteps';
import { useQuery } from '@tanstack/react-query';
import { Code2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import useTranslation from '@/hooks/useTranslation';
import ReactFrame from '@/marketing/reactBlock/ReactFrame';
import { fetchCodeArtifact } from '@/components/admin/Studio/AppStudio/code/appCodeApi';
import { useAssetTransport } from '../../assets/assetTransport';
import { useDataContext } from '../../DataContext';
import { useRuntime } from '../../RuntimeContext';
import { pinnedBuild, reportCodeError } from '../../code/codeErrorReport';
import { reportDrawError } from '../../code/drawErrors';
import { useCodeBroker } from '../../code/useCodeBroker';
import { headlessCode, noteHeadlessDraw } from '../../code/headlessCode';
import type { NodeProps } from '../appNode.types';
import { isBoxed, useBlockScope, useBlockTheme } from '../customBlock/blockHost';
import { appFrameTheme } from '../reactBlock/AppReactBlock';
import { useFrameFontCss } from '../reactBlock/frameFonts';
import { useVisualBundle, useVisualPlacement } from './visualPlacement';
import { instanceModule, loadAppCodeRuntime, projectModule, valuesWithDefaults } from './appCodeFrame';

/**
 * App Studio runtime: 'code_component'. Spec: server/appStudio/componentSpecs/types/code_component.js.
 *
 * One placed instance of a code component the app declares (`codeComponents`), drawn from the
 * build the definition pins (`code.bundle`, built and checked on the server: buildWorker.mts) in
 * the react_block's sealed frame (ReactFrame policy 'sealed', the same seal, relay, event gate
 * and theme), with the frame runtime of code components (virtual:app-code-runtime: React 19,
 * @beeflow/app, @beeflow/ui). The instance's values go in as props, over the defaults its
 * component declares, resolved here under the viewer's session like every binding; an event goes
 * out only when this instance wires it.
 *
 * It draws nothing when the instance is turned off (`enabled: false`), when code components are
 * off for the organisation (`code.off`, set by the server) or when there is no green build; the
 * editor then says which. On a live page a frame that fails to load, an error line from the frame
 * and a refused call are counted for the watch after going live (runtime/code/codeErrorReport.ts).
 *
 * A component that fails to draw or load shows one sentence in place of the frame, never the stack (any
 * other error of the frame, a rejected promise or a failed emit, is not a failed draw):
 * with its message where the maker looks (the canvas and the preview, which have no navigation), and
 * without it on the live app. The code panel hears of it too (runtime/code/drawErrors.ts). The next
 * draw that succeeds, new code or new values take it back.
 */

interface CodeComponentProps {
    component?: unknown;
    values?: unknown;
    events?: unknown;
    /** Per declared query, the read it runs (records or measures), with { param } placeholders. */
    queries?: unknown;
    /** Per declared variable, the app variable it reads (and, when declared writable, writes). */
    vars?: unknown;
    /** Per declared target, the screen it opens. */
    targets?: unknown;
    enabled?: unknown;
    design?: unknown;
}

const NOTICE = 'flex min-h-24 w-full items-center justify-center gap-2 border border-dashed border-[var(--border-default)] px-3 py-4 text-center text-sm text-[var(--text-muted)] rounded-[var(--app-radius,8px)] bfa-code_component__notice';

function Notice({ status, text }: { status: string; text: string }) {
    return (
        <div className={NOTICE} role="note" data-app-code-component={status}>
            <Code2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{text}</span>
        </div>
    );
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The bundle reference the definition pins, and whether code components are off here. */
function pinOf(appCode: unknown): { bundle: string; off: boolean } {
    const pin = isObj(appCode) ? appCode : {};
    return { bundle: typeof pin.bundle === 'string' ? pin.bundle : '', off: typeof pin.off === 'string' };
}

/**
 * The message of this instance's last failure to draw (null while it draws), told to the code panel
 * (drawErrors.ts). New code or new values clear it: they are another chance.
 */
function useDrawError(appId: string, name: string, compiled: string, values: unknown): [string | null, (outcome: { ok: true } | { ok: false; message: string }) => void] {
    const [drawError, setDrawError] = useState<string | null>(null);
    useAdjustOnChange([compiled, JSON.stringify(values ?? null)] as const, () => setDrawError(null));
    useEffect(() => { reportDrawError(appId, name, drawError); }, [appId, name, drawError]);
    useEffect(() => () => reportDrawError(appId, name, null), [appId, name]);
    // Only a failed draw (not any other error of the frame) shows the notice; the next draw takes it back.
    const onDraw = useCallback((outcome: { ok: true } | { ok: false; message: string }) => { setDrawError(outcome.ok ? null : outcome.message); noteHeadlessDraw(outcome); }, []);
    return [drawError, onDraw];
}

interface FrameProps { node: NodeProps<CodeComponentProps>['node']; appId: string; name: string; bundleRef: string; instance: CodeComponentProps }

type UpdateState = 'pending' | 'failed' | null;
function useRefreshState(frameKey: string) {
    const [paused, setPaused] = useState<UpdateState>(null);
    const [retry, setRetry] = useState(0);
    useAdjustOnChange([frameKey], () => { setPaused(null); setRetry(0); });
    return { paused, setPaused, retry, retryUpdate: () => setRetry(v => v + 1) };
}

function RefreshNotice({ paused, retry }: { paused: UpdateState; retry: () => void }) {
    const { t } = useTranslation();
    if (!paused) return null;
    return (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
            {paused === 'pending' ? t('studio_visual.keep_input', 'This update could clear your input. Keep working here or discard the input to apply it.')
                : t('studio_visual.failed', 'The update could not be displayed. Undo the change or ask the assistant to repair it.')}
            {paused === 'pending' && <Button size="sm" variant="secondary" onClick={retry}>
                {t('studio_visual.discard', 'Discard input and update')}
            </Button>}
        </div>
    );
}

function viewerBoundary(user: unknown) {
    if (!isObject(user)) return null;
    return [user.id, user.orgId, user.organizationId, user.role, user.roles, user.permissions];
}

function useFrameSource({ name, appId, bundleRef, node, instance }: FrameProps) {
    const runtime = useRuntime();
    const editing = runtime.mode === 'edit';
    const editor = useOptionalAppEditor();
    const decls = runtime.appCodeComponents;
    const declaration = isObject(decls) ? decls[name] : null;
    const hot = !!editor && isObject(declaration) && declaration.visual === true;
    const key = runtime.projectScreen ? 'project' : [node.id, name];
    const frameKey = JSON.stringify([appId, key, viewerBoundary(runtime.currentUser), runtime.previewRole, editor?.previewRole, viewerBoundary(editor?.previewUser), hot]);
    // A failure on a live page is counted for the watch after going live, as a class only.
    const buildId = pinnedBuild(runtime.appCode);
    const failed = useCallback((kind: 'load' | 'render') => { if (!editing) reportCodeError(appId, { component: name, buildId, kind }); }, [editing, appId, name, buildId]);
    const loading = <T,>(load: () => Promise<T>) => () => load().catch((e: unknown) => { failed('load'); throw e; });
    const frameRuntime = useQuery({
        queryKey: [hot ? 'app-code-editor-runtime' : 'app-code-runtime'],
        queryFn: loading(hot ? async () => (await import('virtual:app-code-editor-runtime')).default : loadAppCodeRuntime),
        staleTime: Infinity, gcTime: Infinity,
    });
    const bundle = useQuery<string>({
        queryKey: ['app-code-artifact', appId, bundleRef], queryFn: loading(() => fetchCodeArtifact(appId, bundleRef)), staleTime: Infinity,
        placeholderData: (data, old) => hot && old?.queryKey[1] === appId ? data : undefined,
    });
    const onFrameLog = useCallback((line: { level: 'error' | 'warn' }) => { if (line.level === 'error') failed('render'); }, [failed]);
    const inputs = useMemo(() => valuesWithDefaults(runtime.appCodeComponents, name, instance.values), [runtime.appCodeComponents, name, instance.values]);
    return { hot, frameRuntime, bundle, onFrameLog, inputs, frameKey };
}

function useProjectScreen(name: string, instance: string) {
    const { projectScreen, scope } = useRuntime();
    const { t } = useTranslation();
    const placement = projectScreen ? instance : undefined;
    const title = projectScreen ? t('studio_visual.screen', 'App screen') : name;
    const screenId = isObject(scope.screen) ? scope.screen.id : '';
    const routing = (state: unknown) => projectScreen ? { __bfScreen: { name, instance, screenId, state } } : {};
    return { placement, title, routing };
}

/** The sealed frame of one live instance: its runtime, its bundle, its props, theme, events and calls. */
function CodeFrame({ node, appId, name, bundleRef, instance }: FrameProps) {
    const { t, locale } = useTranslation();
    const runtime = useRuntime();
    const editing = runtime.mode === 'edit';
    const hostRef = useRef<HTMLDivElement | null>(null);
    const { hot, frameRuntime, bundle, onFrameLog, inputs, frameKey } = useFrameSource({ name, appId, bundleRef, node, instance });
    const { paused, setPaused, retry, retryUpdate } = useRefreshState(frameKey);
    const scope = useBlockScope({ inputs }, runtime);
    const theme = useBlockTheme(hostRef, !!bundle.data);
    const fontCss = useFrameFontCss(useMemo(() => [theme.font, theme.fontHeading], [theme.font, theme.fontHeading]), useAssetTransport());
    const { placement, title, routing } = useProjectScreen(name, node.id);
    const { onFrameCall, frameState } = useCodeBroker({ appId, name, props: instance, runtime, placement });
    const { js, css, parts } = useVisualBundle(bundle.data, name, !!runtime.projectScreen);
    const { visual, studio, select } = useVisualPlacement({
        id: node.id, declarations: runtime.appCodeComponents, design: instance.design, name, editing, bundleRef, parts, css,
    });
    const compiled = useMemo(() => {
        if (!js) return '';
        return runtime.projectScreen ? projectModule(js) : instanceModule(js, name);
    }, [js, name, runtime.projectScreen]);
    const receive = (data: Record<string, unknown>) => {
        if (hot && data.event === 'studio.refresh' && isObject(data.value)) {
            const status = data.value.state;
            if (status === 'applied') setPaused(null);
            if (status === 'pending' || status === 'failed') setPaused(status);
        } else select(data);
    };
    const boxed = isBoxed(node);
    const [drawError, onFrameDraw] = useDrawError(appId, name, compiled, scope.values);
    // The maker looks at the canvas or the preview (no navigation there); a live reader gets no technical message.
    const maker = editing || !runtime.navigate;
    return (
        <div ref={hostRef} className={`relative w-full min-w-0 bfa-code_component__root${boxed ? ' h-full min-h-0' : ''}`} data-app-code-component="drawn">
            {drawError !== null ? (
                <Notice status="draw-failed" text={maker && !visual
                    ? t('studio_code.placeholder_draw_failed', 'This code component could not be drawn: {message}', { message: drawError })
                    : t('studio_code.placeholder_draw_failed_live', 'This part could not be drawn.')} />
            ) : null}
            <RefreshNotice paused={paused} retry={retryUpdate} />
            {compiled ? (
                <ReactFrame
                    key={frameKey}
                    refresh={hot ? { retry, loading: bundle.isPlaceholderData } : undefined}
                    runtime={frameRuntime.data ?? null}
                    compiled={compiled}
                    css=""
                    theme={appFrameTheme(theme)}
                    fontCss={fontCss}
                    props={{ ...scope.values, ...studio, ...routing(frameState) }}
                    placement={placement}
                    onFrameEvent={receive}
                    // The frame never shows a stack: a failed draw is the sentence above (`onFrameDraw`).
                    mode="public"
                    minHeight={24}
                    title={title}
                    lang={locale}
                    policy="sealed"
                    onFrameCall={paused || bundle.isPlaceholderData ? undefined : onFrameCall}
                    onFrameLog={editing ? undefined : onFrameLog}
                    onFrameDraw={onFrameDraw}
                    frameState={placement ? null : frameState}
                    fill={boxed}
                    limitToViewport={visual}
                />
            ) : null}
            {editing && !visual ? <div className="absolute inset-0" data-code-component-shield="true" aria-hidden="true" /> : null}
        </div>
    );
}

export default function CodeComponentHost({ node }: NodeProps<CodeComponentProps>) {
    const { t } = useTranslation();
    const runtime = useRuntime();
    // The headless renderer has no data scope: a component drawn on its own names its app there.
    const appId = useDataContext().appId || headlessCode()?.appId || '';
    const props = isObj(node.props) ? node.props : {};
    const name = typeof props.component === 'string' ? props.component : '';
    const editing = runtime.mode === 'edit';
    const pin = pinOf(runtime.appCode);
    if (props.enabled === false) return null;
    if (pin.off) return editing ? <Notice status="off" text={t('studio_code.placeholder_off', 'This code component is turned off.')} /> : null;
    if (!pin.bundle || !appId || !name) return editing ? <Notice status="not-built" text={t('studio_code.placeholder_not_built', 'This code component has no green build yet.')} /> : null;
    return <CodeFrame node={node} appId={appId} name={name} bundleRef={pin.bundle} instance={props} />;
}
