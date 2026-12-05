/**
 * The assistant column's words, read from the web's own implementation (generated into ../bindings/mirror/builderWords):
 * the plain vocabulary (plainTerm, stepLabelsOf, describeBinding, fieldPathLabel), a template named by its references
 * (humanizeTemplate), and the shape of a proposal's changes. components/ai reads them through here.
 */

export { describeBinding, fieldPathLabel, plainTerm, stepLabelsOf } from '../bindings/mirror/builderWords/plainWords';
export type { PlainTerm, StepLabels } from '../bindings/mirror/builderWords/plainWords';
export { humanizeTemplate } from '../bindings/mirror/builderWords/templateWords';
export type { FieldChange, ProposalChange } from '../bindings/mirror/builderWords/proposalChangeTypes';
