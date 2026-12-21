/** The version being restored to live keeps its own build and runs against today's data. */
import { hashDefinition } from '../../core/packaging/definitionHash.mts';
import type { RecoveryGuard, RecoveryReason } from '../../stores/studioApp/republish.mts';
import type { ApprovalDecision } from '../../stores/studioApp/releaseRead.mts';
import type { PublicationSnapshot } from '../../stores/studioApp/goLiveReports.mts';
import { retainedCodeMatches, usesCode } from '../code/publishGate.mts';
import { releaseModel } from './fingerprint.mts';
import { policyNow, projectAccess, releaseKeys, scopeOf } from './release.mts';
import type { EffectivePolicy } from './policy.mts';
import type { RollbackApp, RepublishAnswer } from './rollback.mts';
import { say } from './say.mts';

export function recoveryRefusal(reason: RecoveryReason): RepublishAnswer {
    const { text, msg } = say(`studio_release.${reason}`);
    return { ok: false, status: 409, code: `golive.${reason}`, error: text, msgs: [msg] };
}

function checkedState(app: RollbackApp, target: Omit<PublicationSnapshot, 'tests'>, model: unknown, policy: EffectivePolicy) {
    return hashDefinition({
        live: app.publishedDefinition ?? null, version: app.publishedVersion ?? null, scope: scopeOf(app),
        target: target.id, definition: target.definition, publishedVersion: target.publishedVersion,
        publishedModel: releaseModel(target.dataModel), model: releaseModel(model), policy,
    });
}

/** Check what the user approved while the store has the app locked. No rebuild or live-data write. */
export function recoveryGuard(app: RollbackApp, snap: PublicationSnapshot, model: unknown, policy: EffectivePolicy, decisions: ApprovalDecision[] = []): RecoveryGuard {
    const scope = scopeOf(app);
    const expected = checkedState(app, snap, model, policy);
    return {
        keys: releaseKeys(scope, snap.definition),
        async verify(current, target) {
            const orgId = scope.organizationId;
            const now = policyNow(current, orgId, !!orgId || !!scope.sharedGroups.length);
            if (expected !== checkedState(current.app, target, current.model, now)) return 'release_changed';
            if (!await current.audienceCurrent(scope, decisions)) return 'release_changed';
            if (!usesCode(target.definition)) return null;
            const project = projectAccess(current.config, orgId);
            if (!project.enabled) return 'code_disabled';
            const valid = await retainedCodeMatches({
                appId: app.id, ownerId: app.userId, def: target.definition, orgId,
                dataModel: current.model, store: current.code, libraryStore: current.libraries,
            }, project.packages, target.dataModel);
            return valid ? null : 'incompatible_build';
        },
    };
}
