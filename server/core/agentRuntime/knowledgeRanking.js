// @typecheck
/**
 * The ranking half of the agent knowledge search (./knowledgeSearch): score
 * floors, near-duplicate removal, the per-passage trim, and the prompt block
 * the surviving passages are injected as.
 *
 * The config store is handed in by ./knowledgeSearch: it sits in the
 * server's large import cycle, which this module stays out of.
 */
const { settingValue } = require('../../config/serverSettings/current.mts');
const { estimateTokens, fitIntoTokenBudget } = require('../llm/tokenBudget');
const log = require('../../telemetry/log');

// Rough budget for knowledge injection. Exposed as env vars so we can tune
// per model-family without a code change. The EMAIL_KB_* names are the
// pre-rename spelling of the same knobs — an operator who tuned those must
// not silently fall back to the defaults on upgrade.
const PER_CHUNK_TOKEN_CAP = parseInt(
    settingValue('KB_PER_CHUNK_TOKENS') || process.env.EMAIL_KB_PER_CHUNK_TOKENS || '800', 10);
const GLOBAL_INJECT_TOKEN_CAP = parseInt(
    settingValue('KB_INJECT_TOKENS') || process.env.EMAIL_KB_INJECT_TOKENS || '4000', 10);

const { answerLanguage, relevant, uniquePassages } = require('../kb/retrievalPolicy');

/**
 * Whether the scores are CALIBRATED 0-1 (Azure Cohere or the GPU sidecar).
 *
 * DO NOT add the llama.cpp reranker (`llamacpp_rerank_enabled`) to this
 * check, however much it looks like an oversight. Calibration is what lets
 * the 0.72 floor be meaningful. Cohere's scores are; a sigmoid over
 * bge-reranker-v2-m3's logits is NOT. Measured on one Dutch corpus, the
 * correct passage ranked #1 for all five phrasings of the same question while
 * its absolute score ranged from 0.04 to 0.9997 — "hoe vaak inspecteren"
 * scored it 0.296 and "inspectie" 0.045. Turning this flag on for llama.cpp
 * would apply the 0.72 floor and throw the right answer away for two of
 * those five queries.
 *
 * Leaving it false keeps the floor at 0.01, which suits sigmoid scores well:
 * it still drops the unrelated passages (they come back at 0.000) without
 * pretending the score is a probability. Its RANKING is trustworthy; its
 * absolute value is not.
 */
async function hasCalibratedReranker(configStore) {
    const azureRerankerEndpoint = await configStore.getConfig('azure_reranker_endpoint') || process.env.AZURE_RERANKER_ENDPOINT;
    // A provider rerank tier (rerank_provider_id + rerank_model) returns 0..1 scores too.
    const providerRerank = !!(await configStore.getConfig('rerank_provider_id') && await configStore.getConfig('rerank_model'));
    return !!(azureRerankerEndpoint || process.env.RERANKER_URL || providerRerank);
}

/**
 * Filter, sort and dedupe the retrieved results. Resolves to
 * `{ filtered, topResults, hasReranker }`: everything that passed the score
 * floors (sorted), and the passages that will be shown.
 * @param {Array<{content: string, document_id?: string, score: number, score_kind?: string}>} results
 * @param {object} configStore
 */
async function rankKnowledgeResults(results, configStore) {
    const hasReranker = results.some(r => !r.score_kind)
        ? await hasCalibratedReranker(configStore)
        : results.some(r => r.score_kind !== 'rrf');
    const filtered = results.filter(r => relevant(r, hasReranker ? 0.72 : 0.01));
    filtered.sort((a, b) => b.score - a.score);
    return { filtered, topResults: uniquePassages(filtered).slice(0, 10), hasReranker };
}

/**
 * Per-chunk content cap (token-aware) + strip repeated heading breadcrumbs,
 * in place. Returns whether any chunk was truncated.
 */
function trimPassages(topResults) {
    const seenDocHeadings = new Map();
    let anyChunkTruncated = false;
    for (const result of topResults) {
        // Strip heading lines already seen from the same source document
        const docKey = result.metadata?.source || 'unknown';
        const seen = seenDocHeadings.get(docKey);
        if (seen && result.content) {
            result.content = result.content.split('\n').filter(line => {
                if (/^#{1,6}\s+/.test(line) && seen.has(line.trim())) return false;
                return true;
            }).join('\n').replace(/^\n+/, '');
        }
        const headings = (result.content || '').match(/^#{1,6}\s+.+$/gm) || [];
        if (!seen) {
            seenDocHeadings.set(docKey, new Set(headings.map(h => h.trim())));
        } else {
            headings.forEach(h => seen.add(h.trim()));
        }
        if (result.content) {
            const fit = fitIntoTokenBudget(result.content, PER_CHUNK_TOKEN_CAP);
            result.content = fit.text;
            if (fit.truncated) anyChunkTruncated = true;
        }
    }
    return anyChunkTruncated;
}

/** The label each passage is shown under in the prompt. */
function passageSource(k) {
    const meta = k.metadata || {};
    let source = meta.source || meta.source_uri || 'Unknown Source';
    if (meta.type === 'url_import' && meta.source) source = meta.source;
    return source;
}

/** The system-prompt block for the passages found (`labels` from the shield strip, when it ran). */
function knowledgePromptBlock({ topResults, labels, includeRefs, isStrictKnowledge, anyChunkTruncated }) {
    let knowledgeText = topResults.map((k, i) => {
        const source = Array.isArray(labels) ? labels[i] : passageSource(k);
        return `### Source ${i + 1}: ${source}\n${k.content}\n`;
    }).join('\n');

    // Global cap: protect against the combined knowledge block blowing
    // the context window even when individual chunks already fit.
    const fitGlobal = fitIntoTokenBudget(knowledgeText, GLOBAL_INJECT_TOKEN_CAP);
    knowledgeText = fitGlobal.text;
    const truncationNote = (fitGlobal.truncated || anyChunkTruncated)
        ? '\nSome retrieved sources were truncated to fit the context window.'
        : '';
    log.info(`[KnowledgeSearch] Inject tokens: ~${estimateTokens(knowledgeText)} (cap ${GLOBAL_INJECT_TOKEN_CAP}, chunkCap ${PER_CHUNK_TOKEN_CAP}, truncated=${fitGlobal.truncated || anyChunkTruncated})`);

    const citationInstruction = includeRefs
        ? 'Do NOT include inline citations or source references (e.g. [Source 1] or "(Bron: ...)") in your response text. Source references are shown separately below your answer.'
        : 'Do NOT include citations (e.g. [Source 1]) or source references in your final response.';

    if (isStrictKnowledge) {
        return `\n\n## KNOWLEDGE BASE RESULTS
The following information was retrieved from your knowledge base. Answer ONLY from this data.
If the user's question cannot be answered from the information below, you MUST say you don't have that information.
${answerLanguage}
${citationInstruction}${truncationNote}

${knowledgeText}
`;
    }
    return `\n\n## RELEVANT KNOWLEDGE BASE
The following information from your knowledge base was retrieved based on the user's request.
Use this information to answer the question.
${answerLanguage}
${citationInstruction}${truncationNote}

${knowledgeText}
`;
}

/** Strict-knowledge mode with nothing to show: the "say you don't know" block. */
const NO_RESULTS_BLOCK = `\n\n## KNOWLEDGE BASE RESULTS
No relevant information was found in your knowledge base for this query.
You MUST tell the user you don't have information about this topic. Do NOT answer from general knowledge.
Suggest the user rephrase their question or ask about topics covered in your knowledge base.
`;

/** Strict-knowledge mode with no knowledge base attached at all. */
const EMPTY_KB_BLOCK = `\n\n## KNOWLEDGE BASE RESULTS
Your knowledge base is empty. No information has been added yet.
You MUST tell the user that your knowledge base has not been set up yet and you cannot answer questions until knowledge is added.
Do NOT answer any questions from general knowledge.
`;

module.exports = {
    hasCalibratedReranker, rankKnowledgeResults,
    trimPassages, passageSource, knowledgePromptBlock, NO_RESULTS_BLOCK, EMPTY_KB_BLOCK,
};
