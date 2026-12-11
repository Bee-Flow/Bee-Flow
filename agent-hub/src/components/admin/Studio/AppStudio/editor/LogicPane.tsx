import { useMemo } from 'react';
import type { ComponentType } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { actionWordsOfDefinition } from '../tests/actionWords';
import LogicaTabJs from './LogicaTab';
import LogicView from './LogicView';
import type { RevealTarget } from './header/headerModel';

// A typed view of LogicaTab, whose `= null` / `= []` defaults would otherwise
// type those props as null-only (or never[]).
const LogicaTab = LogicaTabJs as unknown as ComponentType<{
    app: unknown;
    definition: unknown;
    onCommit?: unknown;
    onReveal: (target: RevealTarget) => void;
    saveNotices?: unknown;
    disabled?: boolean;
}>;

export interface LogicPaneProps {
    app: { id: string };
    definition: { actions?: Record<string, unknown> | null } | null | undefined;
    onCommit?: unknown;
    saveNotices?: unknown;
    disabled?: boolean;
    onReveal: (target: RevealTarget) => void;
    /** The run log alone: "Run history" while Advanced mode is off. */
    runsOnly?: boolean;
    onOpenLogic?: () => void;
}

/**
 * The Logic view as the header mounts it: the logic table and the run log. Its own module, so the
 * editor loads it when the view opens (Advanced mode, or Run history) and not with the canvas.
 */
export default function LogicPane({ app, definition, onCommit, saveNotices, disabled = false, onReveal, runsOnly = false, onOpenLogic }: LogicPaneProps) {
    const { t } = useTranslation();
    // The run log names each action the way the Tests view does, never by its id.
    const actionWords = useMemo(() => actionWordsOfDefinition(definition?.actions, t), [definition?.actions, t]);
    return (
        <LogicView
            appId={app.id}
            actionIds={Object.keys(definition?.actions ?? {})}
            runsOnly={runsOnly}
            onOpenLogic={onOpenLogic}
            actionWords={actionWords}
            logic={<LogicaTab app={app} definition={definition} onCommit={onCommit} saveNotices={saveNotices} disabled={disabled} onReveal={onReveal} />}
        />
    );
}
