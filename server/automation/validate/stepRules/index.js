/** @typedef {import('../helpers').StepDef} StepDef */
// @typecheck
/**
 * Per-step-type field rules: everything the validator checks INSIDE one step —
 * integration_action, approval (incl. panel + stage chain), ai_step, condition,
 * guard/tokenize/untokenize, loop, parallel, forEach, code, notification,
 * http_request, layer_output, set, parse_json, datetime, wait, stop_error,
 * form_page, generate_document, switch, the collection ops, the table steps — plus the
 * reference-scoping pass over every binding the step carries, and the two
 * compliance findings a definition can justify on its own (complianceRules.js).
 *
 * The checker closes over the graph it validates (edges, known ids, the
 * outputs seen so far), so it is built per graph rather than imported as a
 * plain function: validate/graph.js hands those bindings to createStepChecker
 * and calls the returned checkStep for top-level and nested steps alike.
 */

const { NESTED_FORBIDDEN_RULES } = require('../constants');
const { createStepContext } = require('./stepContext');
const { checkPinnedOutput } = require('./pinnedOutput');
const { checkIntegrationAction, checkHttpRequest, checkAskOnce, checkCacheInto } = require('./integrationRules');
const { checkApproval } = require('./approvalRules');
const { checkDataExtraction } = require('./modelStepRules');
const { checkStepImages } = require('./imageRules.mts');
const { checkAiStep } = require('./aiStepRules');
const { checkAiStepReliability } = require('./aiStepReliabilityRules');
const { checkCondition, checkBranchWiring, checkPrivacyScan, checkSwitch } = require('./branchingRules');
const { checkLoop, checkParallel, checkForEach, checkCollectionOps } = require('./iterationRules');
const { checkTopics } = require('./topicRules');
const { checkRoutes } = require('./routeRules');
const { checkCode, checkLayerOutput, checkSet, checkParseJson, checkDatetime } = require('./dataShapingRules');
const { checkGenerateDocument, checkFillDocument, checkSlide, checkPresentation } = require('./documentRules');
const { checkKnowledgeWrite, checkKbQueryLog, checkDatatable } = require('./persistenceRules');
const { checkReadTable, checkWriteTable, checkTable } = require('./tableRules');
const {
    checkNotification, checkWait, checkWebhookResponse, checkStopError, checkReturnToApp, checkNote, checkFormPage,
} = require('./runFlowRules');
const { checkReferences } = require('./referenceScoping');
const { checkComplianceFindings } = require('./complianceRules');

/**
 * Build the per-step checker for ONE graph. `ctx` carries the graph-level
 * bindings the rules read: the graph itself (its edges), its trigger, the
 * known step ids, the set of ids whose output is available so far, the two
 * record sinks, and the optional catalogs the caller supplied.
 */
function createStepChecker({
    graph, trigger, ids, seenSoFar, pushE, pushW,
    availableTools, toolRequiredParams, knownConnectionIds, knownVarNames, writtenVars, availableAgents, topicClassifier, imageModels, isContractScope,
}) {
    const base = createStepContext({
        graph, trigger, ids, seenSoFar, pushE, pushW,
        availableTools, toolRequiredParams, knownConnectionIds, knownVarNames, writtenVars, availableAgents, topicClassifier, imageModels, isContractScope,
    });
    const { outgoingLabelsFor } = base;

    // Per-step validation + reference scoping. `checkStep` holds ALL the
    // per-type field rules and runs for top-level steps AND (via the nested
    // walker below) for every step inside a loop body / parallel branch —
    // those would skip per-type validation entirely, so an HTTP Request
    // with an empty URL nested in a loop would activate green and only fail at
    // run time (node-audit C3/C4).
    //
    // Edge-dependent rules (condition/switch branch wiring) stay top-level
    // only: bodies are linear step arrays with no edges — the runtime
    // synthesizes brancher-aware chains itself (engine buildLinearEdges).
    //
    // opts:
    //   nested     — true inside a body/branch (switches a few rules)
    //   idsForRefs — known step ids for ref checks (top-level ∪ container chain)
    //   seen       — ids whose output is available at this point
    /**
     * @param {string} at
     * @param {StepDef} step
     */
    const checkStep = (step, at, { nested = false, idsForRefs = null, seen = null } = {}) => {
        const refIds = idsForRefs || ids;
        const refSeen = seen || seenSoFar;
        const ctx = { ...base, nested, refIds, refSeen };

        // Pinned sample data — type-agnostic, so it runs before the per-type
        // rules. The edge-dependent half is top-level only: a loop body /
        // parallel branch has no authored edges of its own.
        checkPinnedOutput(step, at, { pushE, outgoingLabels: nested ? null : outgoingLabelsFor(step.id) });

        // A step that cannot exist in a loop body / parallel branch —
        // see NESTED_FORBIDDEN_RULES for the two families and the mechanism
        // per family. This is the ONLY place that checks nested placement:
        // the contract-scope rules in graph.js look only at top-level
        // steps, so what is not here validates cleanly inside a loop.
        // The rule once lived in the form_page block itself, so `approval`
        // (which pauses via the same machinery) had no counterpart; and the
        // new end step `return_to_app` had none for the same reason.
        if (nested) {
            const nestedRule = NESTED_FORBIDDEN_RULES.get(step.type);
            if (nestedRule) {
                pushE({ code: nestedRule.code, severity: 'error', path: at + '.type', message: nestedRule.message(step.id), hint: nestedRule.hint });
            }
        }

        // Step-type-specific structural checks, in the order they have always
        // run: the record arrays are built by appending, so the order is part
        // of what every caller sees.
        checkIntegrationAction(ctx, step, at);
        checkApproval(ctx, step, at);
        checkAiStep(ctx, step, at);
        checkAiStepReliability(ctx, step, at);
        checkCondition(ctx, step, at);
        checkBranchWiring(ctx, step, at);
        checkPrivacyScan(ctx, step, at);
        checkLoop(ctx, step, at);
        checkParallel(ctx, step, at);
        checkForEach(ctx, step, at);
        checkCode(ctx, step, at);
        checkNotification(ctx, step, at);
        checkHttpRequest(ctx, step, at);
        checkLayerOutput(ctx, step, at);
        checkSet(ctx, step, at);
        checkParseJson(ctx, step, at);
        checkDatetime(ctx, step, at);
        checkWait(ctx, step, at);
        checkWebhookResponse(ctx, step, at);
        checkStopError(ctx, step, at);
        checkReturnToApp(ctx, step, at);
        checkNote(ctx, step, at);
        checkFormPage(ctx, step, at);
        checkGenerateDocument(ctx, step, at);
        checkFillDocument(ctx, step, at);
        checkSlide(ctx, step, at);
        checkPresentation(ctx, step, at);
        checkDataExtraction(ctx, step, at);
        checkStepImages(ctx, step, at);
        checkSwitch(ctx, step, at);
        checkRoutes(ctx, step, at);
        checkCollectionOps(ctx, step, at);
        checkTopics(ctx, step, at);
        checkAskOnce(ctx, step, at);
        checkCacheInto(ctx, step, at);
        checkKnowledgeWrite(ctx, step, at);
        checkKbQueryLog(ctx, step, at);
        checkDatatable(ctx, step, at);
        checkReadTable(ctx, step, at);
        checkWriteTable(ctx, step, at);
        checkTable(ctx, step, at);
        checkReferences(ctx, step, at);
        // Last, and never in front of a field rule: a compliance warning is
        // about a step that is already wired, so it reads after the step's own
        // shape has been reported. Warnings only — see complianceRules.js.
        checkComplianceFindings(ctx, step, at);
    };

    return checkStep;
}

module.exports = { createStepChecker, checkPinnedOutput };
