/**
 * An A2UI Button. `action.event` sends the action to the AI as the person's next message (./actions.ts);
 * `action.functionCall` runs here, with the click as the user gesture (openUrl: ./links.ts). A failing `@checks` rule
 * disables it and says why under it; an event button also waits while a turn runs or the chat cannot send.
 * A borderless button is a link: small muted text that underlines on hover (a widget's source, a record's links).
 */
import { useContext, useId } from 'react';
import { evaluateChecks, evaluateDynamic } from '@shared/a2ui/index.mjs';
import { Button, type ButtonVariant } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { openA2uiUrl } from './links';
import type { NodeProps } from './nodeProps';
import { Child } from './children';
import { evalContext, InlineTextContext, PressOverrideContext, propString, useA2uiEnv, type A2uiEnv, type NodeAt } from './renderEnv';
import { CheckMessages, failingChecks } from './checks';

const VARIANT: Record<string, ButtonVariant> = { primary: 'primary', default: 'secondary' };

/** A borderless button as a quiet link; its Text takes the link's size and colour (a2ui.css, .a2ui-link). */
const LINK = cx(
    'a2ui-link inline-flex max-w-full cursor-pointer items-center rounded-[var(--ui-radius-sm)] text-left text-[var(--ui-text-muted)] underline-offset-2',
    'enabled:hover:text-[var(--ui-text)] enabled:hover:underline disabled:cursor-not-allowed disabled:opacity-50',
    TEXT_SM, FOCUS_RING,
);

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
    const label = (
        <PressOverrideContext.Provider value={null}>
            <InlineTextContext.Provider value={true}>
                <Child id={c.child} at={at} />
            </InlineTextContext.Provider>
        </PressOverrideContext.Provider>
    );
    const variant = propString(c, 'variant', 'default');
    const describedBy = failing.length > 0 ? hintId : undefined;
    return (
        <div data-a2ui="Button" data-variant={variant} className={cx('flex min-w-0 flex-col items-start gap-1', shell.className)}>
            {variant === 'borderless' ? (
                <button {...shell.aria} type="button" disabled={disabled} onClick={onClick} aria-describedby={describedBy} className={LINK}>
                    {label}
                </button>
            ) : (
                <Button
                    {...shell.aria}
                    variant={VARIANT[variant] ?? 'secondary'}
                    disabled={disabled}
                    onClick={onClick}
                    aria-describedby={describedBy}
                    className="h-auto min-h-[var(--ui-height-control)] max-w-full whitespace-normal py-1.5 text-left"
                >
                    {label}
                </Button>
            )}
            <CheckMessages id={hintId} results={failing} className={cx(TEXT_XS, 'text-[var(--ui-text-muted)]')} />
        </div>
    );
}
