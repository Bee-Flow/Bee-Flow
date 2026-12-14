import type { ReactNode } from 'react';
import { initialVariableValues } from '@shared/appDefinition/variableScopes.mjs';
import type { AppDefinition } from './components/admin/Studio/AppStudio/inspector/appDefinition';
import { appDesignProps } from './components/admin/Studio/AppStudio/runtime/appDesign';
import AppCustomCss from './components/admin/Studio/AppStudio/runtime/AppCustomCss';
import AppRenderer from './components/admin/Studio/AppStudio/runtime/AppRenderer';
import type { DataState } from './components/admin/Studio/AppStudio/runtime/DataContext';
import { CANVAS_GROUND, themeVars } from './components/admin/Studio/AppStudio/runtime/themeVars';
import { mergeRecord, type ScreenshotView } from './appRuntimeScreenshot';

/**
 * The pieces the headless entries (appRuntimeHeadless.tsx, appRuntimeProbe.tsx) draw a screen
 * with: the themed ground the app sits on and the starting variables of a screen.
 */
const noop = () => {};

export interface HeadlessDefinition extends AppDefinition {
    theme?: { appearance?: string };
}

export interface HeadlessScreenProps {
    definition?: HeadlessDefinition;
    previewRole?: string | null;
    screenId?: string;
    dataState?: DataState | null;
    currentUser?: { id: string; name: string; email: string; roleKey: string };
    /** Screenshot mode (appRuntimeScreenshot.tsx); absent = the plain headless render. */
    screenshot?: ScreenshotView | null;
    /** One code component drawn on its own (runtime/code/headlessCode.ts); needs screenshot mode. */
    code?: unknown;
}

/**
 * The starting values: the declared defaults, a screenshot's own values over them, then the
 * derived variables (schema 3) worked out over the screen-level roots, as the render service
 * does when it keys the data (initialVariableValues on both sides).
 */
export function headlessVars({ definition, screenId, currentUser, screenshot }: HeadlessScreenProps): Record<string, unknown> {
    const screen = definition?.screens?.find((s) => s.id === screenId);
    return initialVariableValues(definition?.variables, {
        currentUser: currentUser || null,
        vars: mergeRecord({}, screenshot?.vars),
        forms: mergeRecord({}, screenshot?.forms),
        screen: { params: mergeRecord({}, screenshot?.screenParams), id: screenId, name: screen?.name },
        today: new Date().toISOString().slice(0, 10),
    });
}

export type GroundProps = Omit<HeadlessScreenProps, 'screenshot'> & { vars?: Record<string, unknown>; children?: ReactNode };

/** The themed ground with the plain renderer in it, or with `children` in its place. */
export function HeadlessGround({ definition, screenId, dataState, currentUser, previewRole, vars, children }: GroundProps) {
    const design = appDesignProps(definition);
    return (
        <div
            className={`app-shell flex flex-col w-full${design.className ? ` ${design.className}` : ''}`}
            data-app-appearance={definition?.theme?.appearance || 'auto'}
            style={{
                minHeight: '100vh',
                ...themeVars(definition?.theme),
                ...design.style,
                background: CANVAS_GROUND,
                color: 'var(--text-primary)',
            }}
        >
            <main className="flex flex-col flex-1 min-h-0">
                <AppCustomCss definition={definition} />
                {children ?? (
                    <AppRenderer
                        definition={definition}
                        screenId={screenId}
                        mode="run"
                        actionState={{}}
                        dataState={dataState || {}}
                        runAction={noop}
                        currentUser={currentUser || null}
                        previewRole={previewRole || null}
                        vars={vars}
                    />
                )}
            </main>
        </div>
    );
}

