// GENERATED from agent-hub/src/components/admin/Studio/AppStudio/editor/logicTriggers.ts by scripts/gen-shared-mirror.mjs — do not edit
import { codeEvents } from './codeDeclarations';
import { componentActionRefs } from './definition/actionRefs.mjs';
import { slotActionIds } from './definition/clientTriggers.mjs';
import type { TranslateFn } from '@/core/i18n';
import type { AppDefinition, AppNode, AppScreen } from '../core/types';
import { actionSites, isObject, ownAction } from './actionSteps';
import { screenTimers, definitionWatchers } from '../core/logic/triggerInputs';
import { definitionTriggers } from '../core/logic/triggerInputs';
import { triggerWhen } from '../core/logic/events';
import { visualNodeName } from './visualIdentity';
import type { RowCommon, RowExtra } from '../core/logic/rows';
import type { Emitter } from '../core/logic/rows';

function humanName(name: string) {
    return name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim() || name;
}

export function instanceName(node: AppNode) {
    const props = node.props;
    const label = [props?.label, props?.title, props?.text, props?.component]
        .find((s): s is string => typeof s === 'string' && !!s.trim());
    return label?.trim().slice(0, 100) || null;
}

export function emitSlot(row: RowExtra, slot: unknown, emit: Emitter, t: TranslateFn) {
    const ids = slotActionIds(slot);
    if (!ids.length) emit.plain(row);
    ids.forEach((actionId, i) => {
        if (ids.length === 1) emit.wired(row, actionId);
        else emit.wired({
            ...row,
            key: `${row.key}:${i}`,
            when: t('studio_logic.ordered', '{trigger} · {step} of {total}', { trigger: row.when, step: i + 1, total: ids.length }),
        }, actionId);
    });
}

export function componentEvents(node: AppNode, common: RowCommon, emit: Emitter, t: TranslateFn, definition: AppDefinition | null) {
    const actions = new Map(componentActionRefs(node).map(({ via, actionId }) => [via, actionId]));
    const events = new Map(codeEvents(definition, node).map(([name, decl]) => [`events.${name}`, decl]));
    for (const via of new Set([...events.keys(), ...actions.keys()])) {
        const name = via.slice(via.indexOf('events.') + 'events.'.length);
        const label = events.get(via)?.label;
        const row = {
            ...common, key: `${node.id}:${via}`, event: name, surface: via,
            surfaceLabel: visualNodeName(definition, node, t) ?? instanceName(node),
            path: `${common.path}.props.${via}`,
            when: t('studio_logic.named_event', 'On “{name}”', { name: typeof label === 'string' && label.trim() ? label : humanName(name) }),
        };
        const action = actions.get(via);
        if (action) emit.wired(row, action);
        else emit.plain(row);
    }
}

export function screenTriggers(screen: AppScreen, index: number, emit: Emitter, t: TranslateFn) {
    const common = { screenId: screen.id, screenName: screen.name || '', kind: 'screen_trigger' } as const;
    const open = isObject(screen.events) ? screen.events.onOpen : null;
    if (slotActionIds(open).length) emitSlot({
        ...common, event: 'onOpen', key: `${screen.id}:open`, path: `screens[${index}].events.onOpen`,
        when: t('app_studio.logic.when_screen_opens', 'When the screen is opened'),
    }, open, emit, t);
    screenTimers(screen).forEach(({ actionId, everySeconds }, i) => {
        if (actionId) emit.wired({
            ...common, key: `${screen.id}:timer:${i}`, path: `screens[${index}].timers[${i}]`,
            when: t('studio_logic.timer', 'Every {seconds}s while visible', { seconds: everySeconds }),
        }, actionId);
    });
}

function whenTriggered(kind: string, t: TranslateFn) {
    if (kind === 'measureThreshold') return t('studio_logic.threshold', 'When a measure crosses its limit');
    if (kind === 'dataReady') return t('studio_logic.data_ready', 'When new data is ready');
    return triggerWhen(t, kind);
}

export function appTriggers(definition: AppDefinition | null, emit: Emitter, t: TranslateFn) {
    definitionWatchers(definition).forEach(({ id, actionId }, i) => {
        if (actionId) emit.wired({
            key: `watcher:${i}`, kind: 'watcher', path: `watchers[${i}]`, surfaceLabel: id,
            when: t('studio_logic.watch', 'When a watched value changes'),
        }, actionId);
    });
    definitionTriggers(definition).forEach(({ id, kind, actionId, enabled }, i) => {
        const label = whenTriggered(kind, t);
        if (actionId) emit.wired({
            key: `trigger:${i}`, kind: 'trigger', path: `triggers[${i}]`, surfaceLabel: id,
            when: enabled === false ? t('studio_logic.disabled_trigger', '{trigger} (off)', { trigger: label }) : label,
        }, actionId);
    });
}

/** The emitter adds newly reached actions to this Set. Iterating it visits each parent just once, even in an invalid cycle. */
export function calledActions(definition: AppDefinition | null, reached: Set<string>, emit: Emitter, t: TranslateFn) {
    for (const id of reached) {
        const action = ownAction(definition?.actions, id);
        for (const { step, path } of actionSites(action)) {
            if (step.kind !== 'call_action' || typeof step.actionId !== 'string' || !step.actionId) continue;
            emit.wired({
                key: `call:${id}:${path}`, kind: 'call', path: `actions.${id}.${path}`, parentActionId: id,
                when: t('studio_logic.called_by', 'From “{name}”', { name: humanName(id) }),
            }, step.actionId);
        }
    }
}
