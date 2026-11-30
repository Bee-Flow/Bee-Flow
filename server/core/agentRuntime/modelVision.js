// @typecheck strict
'use strict';
/**
 * Whether a model takes images, by its id: the PDF-vision fallback (./attachmentProcessor) and the
 * files-on-demand tools of a turn (./chatStream/turnPrepare) ask the same question.
 */

// Decide whether a model ID supports vision for the PDF-vision-fallback
// decision, independently of which adapter the agent ultimately selects.
//
// A standalone regex that "mirrors the supportsVision regexes
// in the individual provider adapters" drifts out of sync with them:
// it omitted claude-sonnet-5, claude-opus-5 and claude-fable, silently turning
// the PDF-vision fallback OFF for models we already ship. Claude therefore answers
// from the same catalog the adapter reads, so the two cannot diverge.
/**
 * @param {string} modelId
 */
function modelSupportsVisionById(modelId) {
    if (!modelId) return false;
    if (/claude|anthropic/i.test(modelId)) {
        const { describeClaudeModel } = require('../providers/claudeModels');
        return describeClaudeModel(modelId).vision;
    }
    // Mistral from its catalog: vision is no longer Pixtral-only — Large 3,
    // Medium 3.5, Small 4 and Ministral 3 all take images.
    if (/^(mistral|ministral|magistral|codestral|devstral|pixtral)-/i.test(modelId)) {
        const { describeMistralModel } = require('../providers/mistralModels');
        return describeMistralModel(modelId).vision;
    }
    return /gpt-4o|gpt-4\.1|gpt-5|o4|gemini/i.test(modelId);
}

module.exports = { modelSupportsVisionById };
