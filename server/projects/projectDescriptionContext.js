// @typecheck strict

/** @param {unknown} description */
function projectDescriptionContext(description) {
    if (typeof description !== 'string' || !description.trim()) return '';
    return `\n\n[PROJECT DESCRIPTION]\nUse the project description as background facts. Follow project instructions separately.\n${JSON.stringify(description.trim())}\n`;
}

module.exports = { projectDescriptionContext };
