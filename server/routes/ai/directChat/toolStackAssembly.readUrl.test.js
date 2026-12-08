// @typecheck strict
/**
 * read_url in the direct-chat tool stack: offered wherever agent_search is,
 * removed together with it when the user turned web search off or the
 * disableSearchOnUpload policy applies; browse_web leaves with them (it is a
 * deeper way onto the internet). And generate_image and browse_web, taken out
 * for a message the composer's Image or Browse switch was off for; list_images,
 * offered whether or not an image model is set up.
 */

const test = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../../../testUtils/stubRequire');
const { READ_URL_TOOLS } = require('../../../integrations/readUrlTools');
const { AGENT_SEARCH_TOOLS } = require('../../../integrations/agentSearchTools');

const IMAGE_TOOL = { type: 'function', function: { name: 'generate_image', description: 'Make an image', parameters: { type: 'object', properties: {} } } };
const BROWSE_TOOL = { type: 'function', function: { name: 'browse_web', description: 'Open a site', parameters: { type: 'object', properties: {} } } };
/** What the stack builder adds besides the search tools: the image app's tools, when an image model is set up. */
let imageAppTools = [IMAGE_TOOL];
const SCREENSHOT_TOOL = { type: 'function', function: { name: 'web_screenshot', description: 'Photograph a page', parameters: { type: 'object', properties: {} } } };
const searchTools = () => [...AGENT_SEARCH_TOOLS.map(t => ({ ...t })), ...imageAppTools.map(t => ({ ...t })), { ...BROWSE_TOOL }, { ...SCREENSHOT_TOOL }];

const restore = installResolveStub({
    '../../../stores/agentStore': { getDirectConversation: async () => null, getDirectConversationMeta: async () => null },
    '../../../stores/configStore': { getConfig: async () => undefined },
    '../../../core/tools/directChatToolStack': {
        buildDirectChatToolStack: async () => ({ tools: searchTools(), n8nOrgId: null }),
    },
    '../../../auth/permissions': { hasPermission: async () => false },
    '../../../core/entitlements/entitlements': { hasCapability: async () => false },
    '../../../core/entitlements/betaFeatures': { userHasBetaFeature: async () => false },
});
const { assembleToolStack } = require('./toolStackAssembly');
test.after(() => restore());

async function names(over = {}) {
    const out = await assembleToolStack({
        req: { session: {} }, send: () => {}, userId: 'u1', conversationId: null, resolvedTier: 'fast',
        attachments: [], history: [], disabledMedia: null, webSearchEnabled: true, disableSearchOnUpload: false,
        message: 'hi', notebookspaceContent: undefined, activeSkillIds: [], userOrgForTiers: null,
        ...over,
    });
    return out.directChatTools.map(t => t.function?.name);
}

test('the web-search app carries read_url', () => {
    assert.deepStrictEqual(READ_URL_TOOLS.map(t => t.function.name), ['read_url']);
    assert.ok(AGENT_SEARCH_TOOLS.some(t => t.function.name === 'read_url'));
    assert.ok(AGENT_SEARCH_TOOLS.some(t => t.function.name === 'agent_search'));
});

test('read_url is present by default', async () => {
    const n = await names();
    assert.ok(n.includes('agent_search'));
    assert.ok(n.includes('read_url'));
});

test('read_url is removed when the user turned web search off', async () => {
    const n = await names({ webSearchEnabled: false });
    assert.ok(!n.includes('agent_search'));
    assert.ok(!n.includes('read_url'));
});

test('read_url is removed by disableSearchOnUpload when files are attached', async () => {
    const n = await names({ disableSearchOnUpload: true, attachments: [{ name: 'a.pdf' }] });
    assert.ok(!n.includes('agent_search'));
    assert.ok(!n.includes('read_url'));
    const kept = await names({ disableSearchOnUpload: true });
    assert.ok(kept.includes('read_url'), 'policy only applies once a file is in the conversation');
});

test('generate_image is offered when Image was on, and by a client without the switch', async () => {
    assert.ok((await names({ createImage: true })).includes('generate_image'));
    assert.ok((await names()).includes('generate_image'));
});

test('generate_image is taken out when the Image switch was off, and the turn knows it', async () => {
    const out = await assembleToolStack({
        req: { session: {} }, send: () => {}, userId: 'u1', conversationId: null, resolvedTier: 'fast',
        attachments: [], history: [], disabledMedia: null, webSearchEnabled: true, disableSearchOnUpload: false,
        message: 'a singing horse', notebookspaceContent: undefined, activeSkillIds: [], userOrgForTiers: null, createImage: false,
    });
    assert.ok(!out.directChatTools.some(t => t.function?.name === 'generate_image'));
    assert.strictEqual(out.imageSwitchedOff, true);
    assert.ok(out.directChatTools.some(t => t.function?.name === 'agent_search'), 'only the image tool goes');
});

test('browse_web has its own switch: off takes only the browser out', async () => {
    const off = await names({ browseWebEnabled: false });
    assert.ok(!off.includes('browse_web'));
    assert.ok(off.includes('agent_search') && off.includes('read_url'));
    assert.ok((await names()).includes('browse_web'), 'a client without the switch keeps it');
});

test('web search off means no internet: browse_web goes too, whatever the client says about Browse', async () => {
    const n = await names({ webSearchEnabled: false, browseWebEnabled: true });
    assert.ok(!n.includes('browse_web'));
    assert.ok(!n.includes('agent_search') && !n.includes('read_url'));
});

test('the files-attached search policy takes browse_web out with web search', async () => {
    const n = await names({ disableSearchOnUpload: true, attachments: [{ name: 'a.pdf' }], browseWebEnabled: true });
    assert.ok(!n.includes('browse_web'));
    assert.ok((await names({ disableSearchOnUpload: true })).includes('browse_web'), 'no file in the conversation: nothing changes');
});

test('list_images is offered without an image model, and once when the image app brings it too', async () => {
    const { LIST_IMAGES_TOOL } = require('../../../core/tools/imageGenTool');
    try {
        imageAppTools = [];
        const without = await names();
        assert.ok(!without.includes('generate_image'));
        assert.strictEqual(without.filter(n => n === 'list_images').length, 1, 'the pictures the person attached still get a ref');
        imageAppTools = [IMAGE_TOOL, LIST_IMAGES_TOOL];
        assert.strictEqual((await names()).filter(n => n === 'list_images').length, 1);
        assert.ok((await names({ createImage: false })).includes('list_images'), 'the Image switch takes only generate_image');
    } finally {
        imageAppTools = [IMAGE_TOOL];
    }
});

test('a web screenshot is internet too: web search off and the files-attached policy take it out', async () => {
    assert.ok((await names()).includes('web_screenshot'), 'offered by default');
    assert.ok(!(await names({ webSearchEnabled: false })).includes('web_screenshot'));
    assert.ok(!(await names({ disableSearchOnUpload: true, attachments: [{ name: 'a.pdf' }] })).includes('web_screenshot'));
});
