/** The model gets a bounded, framed answer. The person's transcript stores
 * neither the application source nor the contents of the protected checks. */
import type { BuildCtx, LoopState } from './buildRound.js';
import type { ToolResult } from './toolCallEvents.js';
import { createRequire } from 'node:module';
import { frameAppData } from '../../../appStudio/builderPrompt/appDataFrame.mts';
import { DATA_RESULT_CHARS } from '../../../appStudio/dataPack/dataTurnBudget.mts';
import { isObject } from '../../../appStudio/code/codeComponents.mts';
import { editableApp } from '../../../appStudio/appTests/testRelease.mts';
import { defaultTestDeps, type TestDeps } from '../../../appStudio/appTests/runTests.mts';

const nodeRequire = createRequire(import.meta.url);
const { truncateJson } = nodeRequire('./turnLoop') as typeof import('./turnLoop.js');
type Obj = Record<string, unknown>;

/** Only author-defined control names, never fill values, assertions, mocks,
 * actual output or the contents of other components' tests. */
function controlNames(rows: { spec: Obj }[]) {
    const labels = new Set<string>();
    for (const { spec } of rows) {
        if (!Array.isArray(spec?.journey)) continue;
        for (const step of spec.journey) {
            const label = isObject(step) && (step.click ?? step.fill);
            if (typeof label === 'string' && label && label.length <= 160) labels.add(label);
            if (labels.size >= 24) return [...labels];
        }
    }
    return [...labels];
}

function componentsOf(declarations: unknown, path: string) {
    if (!isObject(declarations)) return [];
    return Object.keys(declarations).filter(name => {
        const decl = declarations[name];
        return isObject(decl) && (decl.entry === path || path.startsWith(`components/${name}/`));
    });
}

export async function savedControls(ctx: Pick<BuildCtx, 'beforeCall' | 'dataView' | 'draftWrap' | 'userId'>, path: string, deps?: TestDeps) {
    const { draftWrap, userId } = ctx;
    if (ctx.beforeCall || ctx.dataView || !draftWrap.appId || !userId || draftWrap.buildRole === 'builder') return [];
    const targetKeys = componentsOf(draftWrap.def?.codeComponents, path);
    if (!targetKeys.length) return [];
    const tests = deps ?? defaultTestDeps();
    const app = await editableApp(tests, draftWrap.appId, userId);
    if ('error' in app || app.userId !== userId) return [];
    const rows = await tests.store().listTests(app.id, { kinds: ['component'], targetKeys });
    return controlNames(rows.filter(row => row.kind === 'component' && targetKeys.includes(row.targetKey)));
}

/** A screenshot travels separately as an image for a vision-capable model.
 * Never repeat a data URL in text, including with a text-only provider. */
function screenshotContent(result: ToolResult, ctx: BuildCtx, ls: LoopState) {
    if (result._screenshotDataUrl) {
        const m = /^data:([^;]+);base64,(.+)$/s.exec(result._screenshotDataUrl);
        if (m) ctx.send('image', { data: m[2], mimeType: m[1], caption: result._screenshotCaption || 'Screenshot', ...(result._screenshotViewport ? { viewport: result._screenshotViewport } : {}) });
        if (ctx.modelSupportsVision) ls.pendingVisionImages.push(result._screenshotDataUrl);
    }
    return frameAppData('app_screenshot', String(result.content || 'Screenshot captured.'));
}

// Keep the text, calls and interaction verdict even for large renders.
// The canvas already shows individual components during editing.
function componentPreview(result: ToolResult, ctx: BuildCtx, ls: LoopState) {
    const { _screenshotDataUrl: image, _screenshotCaption: caption, ...details } = result;
    void caption;
    if (ctx.modelSupportsVision && typeof image === 'string' && image.startsWith('data:image/png;base64,')) {
        ls.pendingVisionImages.push(image);
    }
    return frameAppData('app_code_render', truncateJson(details));
}

export async function modelToolContent(name: string, result: ToolResult | string, ctx: BuildCtx, ls: LoopState) {
    if (name === 'app_screenshot' && result && typeof result === 'object') return screenshotContent(result, ctx, ls);
    if (typeof result === 'string') return frameAppData(name, result);
    if (name === 'app_code_render' && isObject(result)) return componentPreview(result, ctx, ls);
    if (name === 'app_code_read' && isObject(result) && !result.error && typeof result.path === 'string') {
        const labels = await savedControls(ctx, result.path);
        if (labels.length) {
            const checks = { keepExactAccessibleNames: labels };
            return frameAppData(name, truncateJson({ ...checks, ...result }));
        }
    }
    return frameAppData(name, truncateJson(result, ctx.dataView ? DATA_RESULT_CHARS : undefined));
}
