import { createRequire } from 'node:module';
import { isStagePrincipal, isBoundPrincipal, rightsOf, type StageRights } from '../../shared/stagePrincipal.mts';

const nodeRequire = createRequire(import.meta.url);
const { walkAllSteps } = nodeRequire('../packaging/walkers.js') as typeof import('../packaging/walkers.js');

type Row = Record<string, unknown>;

// Deliberately opt in. New actions never inherit an organisation's authority.
// Local flowlets and nested branches are walked by the same graph traversal
// the release scrubber uses. External blocks, scripts, AI and personal tools
// require a human owner.
const localSteps = new Set([
    'set', 'parse_json', 'datetime', 'condition', 'switch', 'loop', 'parallel', 'wait', 'stop_error',
    'filter', 'limit', 'dedupe', 'flatten', 'aggregate', 'summarize', 'note', 'guard', 'tokenize',
    'untokenize', 'call_layer', 'layer_output',
]);

const row = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : null;

function actionIssue(node: Row, rights: StageRights): string | null {
    if (node.type === 'webhook_response') return rights.allowWebhooks ? null : 'Enable webhooks for this stage.';
    if (node.type === 'parse_json' && node.mode === 'ai') return 'AI parsing requires a person as the stage owner.';
    if (node.type === 'wait' && node.waitMode === 'callback' && !rights.allowWebhooks) return 'Enable callbacks for this stage.';
    if (node.type === 'http_request') return httpIssue(node, rights);
    return localSteps.has(String(node.type)) ? null : 'This action requires a person as the stage owner.';
}

function httpIssue(node: Row, rights: StageRights): string | null {
    if (node.sendWaitCallback === true && !rights.allowWebhooks) return 'Enable callbacks for this stage.';
    if (!rights.allowHttp) return 'This organisation identity cannot send HTTP requests.';
    if (node.cacheInto) return 'An organisation identity cannot use a personal request cache.';
    const auth = row(node.auth);
    if (auth?.connectionId && !rights.connectionIds.includes(String(auth.connectionId))) {
        return 'Choose an HTTP connection approved for this organisation identity.';
    }
    return null;
}

function triggerIssue(node: Row, rights: StageRights): string | null {
    if (node.kind === 'manual' || node.kind === 'schedule' || (rights.allowWebhooks && node.kind === 'webhook')) return null;
    return 'Use a manual start, a schedule or an authorised webhook for an organisation identity.';
}

export function principalIssue(definition: unknown, rights: StageRights | null): string | null {
    if (!rights?.enabled) return 'The organisation identity is disabled or unavailable.';
    const def = row(definition);
    if (!def || !row(def.trigger) || !Array.isArray(def.steps)) return 'Check the automation definition before running it.';
    if (row(def.runPolicy)?.connections === 'caller') return 'An organisation identity cannot borrow a caller’s connections.';
    let issue: string | null = null;
    walkAllSteps(def, (node: Row, layer: string | null, trigger: boolean) => {
        if (issue) return;
        issue = trigger ? (layer ? null : triggerIssue(node, rights)) : actionIssue(node, rights);
    });
    return issue;
}

interface Stage {
    projectId?: string;
    runAsUserId?: string | null;
    identityPolicy?: unknown;
}

export function stageIssues(stage: Stage, parts: Iterable<{ kind: string; ref?: string; entity?: Row }>) {
    if (!isStagePrincipal(stage.runAsUserId)) return [];
    const rights = isBoundPrincipal(stage) ? rightsOf(stage.identityPolicy) : null;
    const issues = [];
    for (const { kind, ref, entity } of parts) {
        const message = kind === 'automation' && (!entity?.kind || entity.kind === 'automation')
            ? principalIssue(entity?.definition, rights)
            : 'A stage with an organisation identity can contain automations only.';
        if (message) issues.push({ code: 'stage_identity_scope', severity: 'blocking', ref, message });
    }
    return issues;
}
