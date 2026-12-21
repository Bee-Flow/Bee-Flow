import { setDemoTransport } from '@/utils/helpers';
import { context, errors, preview, promote, snapshot, total } from './rules.testkit';
import type { Rule, RulePreview, Snapshot } from './rules';
import { suggested } from './exampleData';

interface Submission {
    model: Snapshot['model'];
    expectedVersion: number;
    dryRun?: boolean;
    activateBusinessRules?: boolean;
    goLiveAcks?: string[];
}
interface Env {
    read: number;
    current: Snapshot;
    submissions: Submission[];
    report?: (dryRun: RulePreview) => RulePreview;
    intercept?: (request: Submission) => Response | undefined;
    get?: () => Response | undefined;
}

export function paired(rule: Rule = total): Rule {
    return { ...rule, examples: suggested(rule, context(snapshot().model)) };
}

export function draft(rule: Rule = paired()) {
    return snapshot({ active: [], draft: [rule] });
}

/** Only the app schema transport is simulated. Validate and run the actual server checks for every request. */
export function serve(initial = snapshot()): Env {
    const env: Env = { current: initial, read: 0, submissions: [] };
    setDemoTransport(async (url, init) => {
        if (!String(url).endsWith('/studio-apps/app-1/schema')) return Response.json({}, { status: 404 });
        if (init?.method !== 'PUT') {
            env.read++;
            return env.get?.() ?? Response.json(env.current);
        }
        const body: Submission = JSON.parse(String(init.body));
        env.submissions.push(body);
        const stop = env.intercept?.(body);
        if (stop) return stop;
        const { model, expectedVersion, dryRun, activateBusinessRules } = body;
        const next = { model, modelVersion: expectedVersion };
        if (expectedVersion !== env.current.modelVersion) return Response.json({ code: 'stale' }, { status: 409 });
        const invalid = errors(next);
        if (invalid.length) return Response.json({ code: 'business_rule_invalid', errors: invalid }, { status: 422 });
        if (dryRun) {
            const report = preview(next);
            return Response.json({ rulePreview: env.report?.(report) ?? report, currentVersion: expectedVersion });
        }
        const businessRules = activateBusinessRules ? promote(next).settings : model.businessRules;
        if (!businessRules) return Response.json({ code: 'business_rule_invalid' }, { status: 422 });
        env.current = { model: { ...model, businessRules }, modelVersion: expectedVersion + 1 };
        return Response.json({ version: env.current.modelVersion, model: env.current.model });
    });
    return env;
}
