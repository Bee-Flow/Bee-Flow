// @typecheck strict
const { z } = require('../../utils/zod');
const { draftRevision } = require('../../automation/draftRevision');
const { projectForViewer, roleSatisfies } = require('../../automation/access');

const ExpectedRevision = z.string().regex(/^[a-f0-9]{64}$/, 'Use the draftRevision returned with this automation.').optional();

// Revisions are for the editing surface. Avoid hashing entire libraries
// and never derive a public token from a run-only reader's hidden steps.
/**
 * @param {NonNullable<Awaited<ReturnType<typeof import('../../stores/automationStore').getAutomation>>>} automation
 * @param {Parameters<typeof projectForViewer>[1]} access
 */
function editorDraft(automation, access) {
    const row = projectForViewer(automation, access);
    if (roleSatisfies(access?.role, 'edit')) row.draftRevision = draftRevision(automation);
    if (row.builderSession) {
        const { clientSnapshot } = require('../../usecases/ai/automationBuilder/proposalPayload');
        row.builderSession = clientSnapshot(row.builderSession);
    }
    return row;
}

module.exports = { editorDraft, ExpectedRevision };
