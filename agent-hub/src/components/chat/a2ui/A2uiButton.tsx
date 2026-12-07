/**
 * An A2UI Button. `action.event` sends the action to the AI as the person's next message (./actions.ts);
 * `action.functionCall` runs here, with the click as the user gesture (openUrl: ./links.ts). A failing `@checks` rule
 * disables it and says why under it; an event button also waits while a turn runs or the chat cannot send.
 */
import { useContext, useId } from 'react';
import { evaluateChecks, evaluateDynamic } from '@shared/a2ui/index.mjs';
import { Button, type ButtonVariant } from '@/ui/Button';
import { cx, TEXT_XS } from '@/ui/cx';
import { openA2uiUrl } from './links';
import type { NodeProps } from './nodeProps';
import { Child } from './children';
import { evalContext, InlineTextContext, PressOverrideContext, propString, useA2uiEnv, type A2uiEnv, type NodeAt } from './renderEnv';
import { CheckMessages, failingChecks } from './checks';

const VARIANT: Record<string, ButtonVariant> = { primary: 'primary', borderless: 'ghost', default: 'secondary' };

function actionOf(c: NodeProps['c']): Record<string, unknown> {
    const a = c.action;
    return a && typeof a === 'object' && !Array.isArray(a) ? (a as Record<string, unknown>) : {};
}

/** Run a local function call; false when the core refused it. */
function runLocal(env: A2uiEnv, at: NodeAt, call: unknown): boolean {
    try {
        evaluateDynamic(call, evalContext(env, at, { userActivated: true, openUrl: openA2uiUrl }));
        return true;
    } catch {
        return false;
    }
}

export function A2uiButton({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const override = useContext(PressOverrideContext);
    const hintId = useId();
    const failing = failingChecks(evaluateChecks(c['@checks'], evalContext(env, at)));
    const blocked = failing.some(r => (r.severity ?? 'error') === 'error');
    const action = actionOf(c);
    const isEvent = !!action.event;
    // A read-only version keeps only what opens in place (a Modal's trigger); its actions are inert.
    const disabled = blocked || (!override && (env.readOnly || (isEvent && !env.canSend)));
    const onClick = () => {
        if (override) override();
        else if (isEvent) env.sendEvent(c, at);
        else if (action.functionCall) runLocal(env, at, action.functionCall);
    };
    return (
        <div data-a2ui="Button" className={cx('flex min-w-0 flex-col items-start gap-1', shell.className)}>
            <Button
                {...shell.aria}
                variant={VARIANT[propString(c, 'variant', 'default')] ?? 'secondary'}
                disabled={disabled}
                onClick={onClick}
                aria-describedby={failing.length > 0 ? hintId : undefined}
                className={cx('h-auto min-h-[var(--ui-height-control)] max-w-full whitespace-normal py-1.5 text-left', propString(c, 'variant', '') === 'borderless' && 'underline-offset-2 enabled:hover:underline')}
            >
                <PressOverrideContext.Provider value={null}>
                    <InlineTextContext.Provider value={true}>
                        <Child id={c.child} at={at} />
                    </InlineTextContext.Provider>
                </PressOverrideContext.Provider>
            </Button>
            <CheckMessages id={hintId} results={failing} className={cx(TEXT_XS, 'text-[var(--ui-text-muted)]')} />
        </div>
    );
}
