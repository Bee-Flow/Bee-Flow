import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { errorStatus } from '@/utils/caughtError';
import { deepEqual } from '@/utils/deepEqual';
import { useEditorChrome } from '../editor/EditorChromeContext';
import type { AppDefinition } from '../inspector/appDefinition';
import { studioAppsApi } from '../studioAppsApi';
import type { GoLiveSaveRefusal } from '../tables/MigrationPreviewDialog';
import type { GoLiveAnswers } from '../tests/goLiveApi';
import { invalidateTestResults } from '../tests/testsApi';
import { askAboutSave } from '../tables/askSecondPerson';
import type { RulePreview, Snapshot } from './rules';

interface Request { snapshot: Snapshot; activate?: boolean }
interface Refusal { request: Request; gate: GoLiveSaveRefusal }
interface Status {
    ok?: boolean; conflict?: boolean; invalid?: boolean; code?: string;
    managed?: unknown; error?: string; goLive?: GoLiveSaveRefusal['goLive'];
    definition?: AppDefinition; definitionVersion?: number;
    rulePreview?: RulePreview; model?: Snapshot['model']; version?: number;
}

async function readRules(appId: string): Promise<Snapshot | null> {
    try {
        const response = await studioAppsApi.getSchema(appId) as Snapshot | null;
        if (!response?.model) return null;
        if (!Number.isInteger(response.modelVersion) || !Array.isArray(response.model.tables)) throw new Error('schema');
        return response;
    } catch (error) {
        if (errorStatus(error) === 404) return null;
        throw error;
    }
}

export function useRuleModel(appId: string) {
    const { client } = useOptionalQueryClient();
    return useQuery({
        queryKey: ['studio-app-schema', appId, 'business-rules'],
        queryFn: () => readRules(appId),
        retry: false,
    }, client);
}

export function useRulePreview(appId: string, snapshot: Snapshot) {
    const { client } = useOptionalQueryClient();
    return useQuery({
        queryKey: ['studio-business-rule-preview', appId, snapshot.modelVersion],
        queryFn: async () => {
            const answer = await studioAppsApi.previewSchema(appId, snapshot.model, { expectedVersion: snapshot.modelVersion });
            const { rulePreview, currentVersion } = answer as { rulePreview?: RulePreview; currentVersion?: number };
            if (currentVersion !== undefined && currentVersion !== snapshot.modelVersion) {
                await client.invalidateQueries({ queryKey: ['studio-app-schema', appId] });
                throw new Error('conflict');
            }
            if (!Array.isArray(rulePreview?.conflicts) || !Array.isArray(rulePreview?.tests)) throw new Error('preview');
            return rulePreview;
        },
        retry: false,
        gcTime: 0,
        refetchOnWindowFocus: false,
    }, client);
}

function stale(t: TranslateFn) {
    return t('studio_business_rules.stale', 'The data model changed. Close this window and review the latest version before trying again.');
}

export function previewFailure(error: unknown, t: TranslateFn) {
    if (errorStatus(error) === 409 || (error instanceof Error && error.message === 'conflict')) return stale(t);
    if (errorStatus(error) === 422) return t('studio_business_rules.invalid', 'Check the selected tables, fields, roles and examples. The data model refused this change.');
    return t('studio_business_rules.preview_failed', 'The check could not finish. Check your connection and try again. No rules were activated.');
}

function refused(result: Status, t: TranslateFn) {
    if (result.managed) return t('studio_business_rules.managed', 'This app is managed in another environment. Make your changes there.');
    if (result.code === 'business_rule' || result.rulePreview?.conflicts.length) {
        return t('studio_business_rules.conflict', 'Existing records conflict with the draft. Check the changes again. The active rules are unchanged.');
    }
    if (result.conflict) return stale(t);
    if (result.code === 'business_rule_invalid' || result.invalid) return t('studio_business_rules.invalid', 'Check the selected tables, fields, roles and examples. The data model refused this change.');
    return t('studio_business_rules.failed', 'Could not save your changes. Check the app permissions and try again.');
}

/** The second person reviews the proposed active version. The write itself still submits the untouched draft. */
function approvalSubject({ snapshot: { model, modelVersion }, activate }: Request) {
    if (!activate || !model.businessRules?.draft) return model;
    return { ...model, businessRules: { active: model.businessRules.draft, activeVersion: modelVersion + 1 } };
}

function activated(result: Status, { model, modelVersion }: Snapshot) {
    const rules = result.model?.businessRules;
    return result.version === modelVersion + 1 && rules?.activeVersion === result.version &&
        !rules.draft && !!model.businessRules?.draft && deepEqual(rules.active, model.businessRules.draft);
}

/** No automatic conflict retry. An acknowledgement and activation apply to the exact version the owner saw. */
export function useRuleSave(appId: string, done: (activated: boolean) => void) {
    const { client } = useOptionalQueryClient();
    const chrome = useEditorChrome();
    const { t } = useTranslation();
    const [saving, busy] = useState(false);
    const [error, fail] = useState('');
    const [refusal, gate] = useState<Refusal | null>(null);
    const pending = useRef(false);
    const refresh = () => client.invalidateQueries({ queryKey: ['studio-app-schema', appId] });
    async function handle(request: Request, result: Status) {
        const { snapshot, activate } = request;
        if (result.goLive) {
            gate({ request, gate: {
                goLive: result.goLive, code: result.code || '', sentence: result.error || '', model: snapshot.model,
            } });
            return;
        }
        gate(null);
        if (!result.ok) {
            fail(refused(result, t));
            if (result.conflict) await refresh();
            return;
        }
        if (activate && !activated(result, snapshot)) throw new Error('activation');
        if (result.definition && result.definitionVersion !== undefined) {
            chrome?.adoptServerDefinition?.(result.definition, result.definitionVersion);
        }
        await Promise.all([refresh(), activate && invalidateTestResults(client, appId)]);
        done(!!activate);
    }
    async function save(request: Request, answers?: GoLiveAnswers) {
        if (pending.current) return;
        pending.current = true;
        busy(true);
        fail('');
        const { snapshot, activate } = request;
        const { model, modelVersion } = snapshot;
        try {
            const flushed = await chrome?.flush?.();
            if (flushed?.ok === false) {
                gate(null);
                fail(t('studio_business_rules.unsaved_design', 'Save the pending screen changes first, then try again.'));
                return;
            }
            const result = await studioAppsApi.saveSchema(appId, model, modelVersion, {
                ...answers, ...(activate && { activateBusinessRules: true }),
            }) as Status;
            await handle(request, result);
        } catch {
            gate(null);
            fail(t('studio_business_rules.save_unknown', 'Could not confirm the save. Check the latest version before trying again.'));
            await refresh();
        } finally {
            busy(false);
            pending.current = false;
        }
    }
    return {
        save, saving, error, clearError: () => { gate(null); fail(''); },
        gateProps: refusal && {
            refusal: refusal.gate, saving, onCancel: () => gate(null),
            onSave: (answers: GoLiveAnswers) => void save(refusal.request, answers),
            onAskSecondPerson: (keys: string[]) => void askAboutSave(appId, keys, approvalSubject(refusal.request), t),
        },
    };
}
