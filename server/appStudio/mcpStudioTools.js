// @typecheck strict
'use strict';

const tests = require('./builderTools/testSchemas.mts');

/** The MCP-only tools, in the same OpenAI shape as TOOL_SCHEMAS. */
const GIVEN_ROWS = {
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'object' } },
    description: 'Synthetic given rows keyed by table.',
};

const STUDIO_TOOLS = [
    {
        name: 'studio_get_guide',
        description: 'The App Studio builder guide: how to compose screens/sections/components, the full component catalog with every prop and style knob, the action and sequence-step vocabulary, binding kinds and the formula functions. CALL THIS FIRST, once per session, before authoring anything — the app_* tool descriptions teach the call protocol only, not the vocabulary, and ids/props invented without the catalog get rejected by the validator.',
        parameters: { type: 'object', properties: {} },
    },
    {
        name: 'studio_list_apps',
        description: 'List the App Studio apps this token\'s user owns (id, name, description, version, published state, template provenance). Start here to find the appId to work on.',
        parameters: { type: 'object', properties: {} },
    },
    {
        name: 'studio_create_app',
        description: 'Create a new, empty App Studio app owned by this token\'s user and return its appId. Optionally start from a built-in template (see app_list_templates for ids) — a template gives you screens, tables and seed rows to edit rather than a blank canvas.',
        parameters: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'App name (max 80 chars).' },
                description: { type: 'string', description: 'One or two sentences on what the app does.' },
                icon: { type: 'string', description: 'Lucide icon name, e.g. "ClipboardList".' },
                templateId: { type: 'string', description: 'Optional template id to install into the new app (app_list_templates lists them).' },
            },
            required: ['name'],
        },
    },
    {
        name: 'app_run_action',
        description: 'Run one action of the app on the server to TEST it, as the app OWNER, and get a per-step report { ok, dryRun, free, mocked, steps:[{ path, kind, status: ok|skipped|refused|error, result?, error?, code?, ms, mocked?, iteration?, attempts?, handled? }], vars, notes, definitionVersion }. Only the app owner may call it (an editor with write access is refused: it would use the owner\'s mailbox, connectors and AI budget). It runs the latest saved draft (read fresh on every call), not the published copy; pass expectVersion to refuse a draft that changed since you read it. Default dryRun true: nothing is written and nothing is sent. Record writes come back as skipped with { wouldWrite: { kind, tableId, values?, recordId? } }; file generators, automations and approvals as "would run"; send_email is NEVER executed (skipped with { wouldSend: { to, subject } }, no body); ai_extract, ai_generate, kb_query and dataset_query DO run (without their writeTo) and cost the owner\'s AI budget like a click, unless `mock` gives them a fixed answer. Client steps (toast, navigate, confirm, open_modal, ...) are skipped. condition, switch and loop are followed; record, records and aggregate bindings are READ on the server like a click (a loop over a records binding iterates its rows: default limit 50, at most 200). With dryRun false the steps run FOR REAL (records are written, files made) except: send_email runs only with mode "draft" (a draft in the mailbox, never sent) and never inside a loop; run_automation, request_approval, ai_browse and copy_document are refused. An error stops the run (as in the product) unless the step has onError: then the step reports handled: true, its handler runs ("steps[0].onError.steps[0]") with error.* in scope and the run goes on (stop: true ends it quietly, ok stays true). A step with retry is tried again while the error is retryable (attempts: n). A transaction in a dry run is skipped with { wouldWrite: [{ kind, tableId }] }; live it commits all its record writes or none. A skipped or refused step does not stop the run. Rate limit per user (default 10 per minute): a live run pays up front, a dry run only when an unmocked AI or read step runs, so a fully mocked dry run is free (free: true). Time-boxed, results trimmed. scope: { vars?, form?, item?, params? } is what a click would have in scope. call_action is followed into the called action (params.<name> in scope, paths "steps[0].call.steps[0]"); scope.params tests a called action alone. Save repeatable cases with app_save_test and run them with app_run_tests.',
        parameters: {
            type: 'object',
            properties: {
                actionId: { type: 'string', description: 'The action to run (act_… id from app_get_draft).' },
                scope: {
                    type: 'object',
                    description: 'What the click would have in scope: vars (variable values), form (submitted form values by input name), item (the row of a list/grid click), params (what a call_action would pass, to test a called action alone), value (what the click hands its action: the column a card is dropped on, a field\'s new value), trigger (a mocked trigger root, for an action a trigger starts: { kind: "record", record: { event, row, before, changed, … } } or { kind: "webhook", webhook: { body, headers } }; a test with it still starts no trigger). All optional, together at most what a click may send (1 MB unless the instance sets STUDIO_APP_RUN_BODY_BYTES).',
                    properties: { vars: { type: 'object' }, form: { type: 'object' }, item: {}, params: { type: 'object' }, trigger: { type: 'object' } },
                },
                testJob: { type: 'string', enum: ['start', 'status', 'cancel'], description: 'Owner-only async test. Poll status or cancel with the same appId, actionId and jobId. By default uses an isolated Postgres test copy with synthetic rows, restored afterwards. Supply mocks for models and integrations. Only explicit modelPreview opts into live reads and paid AI. Background step and time budgets apply. Reports contain counters and failure codes.' },
                modelPreview: {
                    type: 'object', additionalProperties: false, required: ['allowLiveModels', 'maxModelSteps'],
                    description: 'Only with testJob start, explicit dryRun true and expectVersion. Requires owner approval to send real app data to the configured model and spend the normal AI budget. Reads live rows and stored files. No given or mock. Writes, mail, web tools and external integrations are disabled. Use sourceReport:true on AI steps for coverage counters.',
                    properties: {
                        allowLiveModels: { type: 'boolean', enum: [true] },
                        maxModelSteps: { type: 'integer', minimum: 1, maximum: 50, description: 'Maximum AI step attempts, including step retries. A step can include multiple model requests.' },
                    },
                },
                jobId: { type: 'string', description: 'The jobId returned by testJob start, for status or cancel.' },
                given: { type: 'object', description: 'Optional synthetic rows grouped by table for testJob start only, as in a saved action test.' },
                dryRun: { type: 'boolean', description: 'Default true: write nothing, send nothing. false: really run the steps (send_email only as a draft).' },
                mock: {
                    type: 'object',
                    description: 'Fixed MODEL answers per step path (the paths of this report: "steps[0]", "steps[1].then[0]", "steps[2].steps[0]" for a loop body, "steps[0].call.steps[0]" inside a called action). Only ai_generate, ai_extract, kb_query and dataset_query steps. ai_generate: a string (or { text }), an object for output "structured"; ai_extract: { rows: [...] }; kb_query: [results]; { "$error": "text", "$code"?, "$retryable"? } makes the step fail; { "$sequence": [answer, …] } gives one answer per attempt of a step with retry (the last repeats). The step\'s schema coercion still runs on the answer. A mocked step costs nothing and writes nothing.',
                },
                expectVersion: { type: 'integer', description: 'Optional: the draft version you expect (app_get_action / app_set_action return it). A different saved version is refused before anything runs.' },
            },
            required: ['actionId'],
        },
    },
    {
        name: 'app_save_test',
        description: 'The older name of app_upsert_test for an action test: save (or extend, by actionId + name) a TEST of one action: a scope, mocks and expectations, kept with the app (not in its definition, so it never ships to viewers). Run saved tests with app_run_tests. expect: [{ path, op, value }], path roots: ok, stopped, vars.<name>…, result… (the last server step\'s result), sent / wouldWrite / effects (what the run recorded instead of sending, writing or starting: .count, .items[0].to, .items[0].tableId, …), or a step path with .status / .result… / .error / .prompt / .count / .mocked / .attempts / .handled (e.g. "steps[0].result.rows[0].customer", "steps[1].status" = ok|error|skipped|refused|not_run). op: is, isNot, eq, neq, contains, notContains, startsWith, endsWith, gt, gte, lt, lte, isEmpty, isNotEmpty. mock: a fixed answer for every step that reads from outside (ai_generate, ai_extract, kb_query, dataset_query, http_request { status?, body }, ai_browse { answer }, kb_log_query, sanctions_screen); a test never reaches outside Bee Flow, so such a step without a mock ends the test in error needs_mock. A saved test only grows: an expectation is never dropped or changed here, and only app_delete_test removes a test over MCP. Returns hints (e.g. a step that is not mocked).',
        parameters: {
            type: 'object',
            properties: {
                actionId: { type: 'string', description: 'The action the test runs (act_… id).' },
                name: { type: 'string', description: 'The test name, unique per action (1-80 characters).' },
                scope: { type: 'object', description: 'As app_run_action scope: { vars?, form?, item?, params?, trigger?, value? }.', properties: { vars: { type: 'object' }, form: { type: 'object' }, item: {}, params: { type: 'object' }, trigger: { type: 'object' }, value: {} } },
                mock: { type: 'object', description: 'As app_run_action mock: { "<step path>": <model answer> }.' },
                expect: {
                    type: 'array',
                    description: '1-50 expectations; each must hold. A test with no expectation on ok/stopped also fails when the run stops on an error.',
                    items: {
                        type: 'object',
                        properties: { path: { type: 'string' }, op: { type: 'string' }, value: {} },
                        required: ['path', 'op'],
                    },
                },
            },
            required: ['actionId', 'name'],
        },
    },
    {
        name: 'app_list_tests',
        description: tests.listTestsDescription,
        parameters: tests.listTestsSchema,
    },
    {
        name: 'app_get_test',
        description: 'Read one current test with its full spec before extending it. Use a test id from app_list_tests. This does not run the test.',
        parameters: { type: 'object', properties: { testId: { type: 'string' } }, required: ['testId'] },
    },
    {
        name: 'app_delete_test',
        description: 'Permanently remove exactly one saved test, including its revisions, baselines and saved test results. Use the id from app_list_tests and the revision from app_get_test. Only delete when requested, never to fix a failure.',
        parameters: {
            type: 'object', additionalProperties: false,
            properties: {
                testId: { type: 'string', minLength: 1, maxLength: 80, description: 'The exact saved test id. Names and lists are not accepted.' },
                expectRevision: { type: 'integer', minimum: 1, description: 'Refuse deletion if this revision has changed.' },
            },
            required: ['testId'],
        },
    },
    {
        name: 'app_upsert_test',
        description: tests.upsertTestDescription + ' Set verify to run only this saved revision. Check verification.status separately from save success. Only a person can change existing expectations.',
        parameters: {
            ...tests.upsertTestSchema,
            properties: { ...tests.upsertTestSchema.properties, verify: { type: 'boolean', description: 'Verify the saved revision immediately. Defaults to false.' } },
        },
    },
    {
        name: 'app_repair_test_data',
        description: 'Owner only. Preview a replacement of the synthetic given rows of one saved action test. Use app_list_tests for the id and app_get_test for its current revision. Pass the full rows by table, or an empty object to clear them. Set dryRun to false to save. A changed save creates a revision and requires a fresh run and human confirmation. The response includes row counts, changed table ids and the saved revision.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                testId: { type: 'string', description: 'The exact saved action test id.' },
                expectRevision: { type: 'integer', minimum: 1, description: 'The current saved revision of this test.' },
                given: GIVEN_ROWS,
                dryRun: { type: 'boolean', default: true, description: 'Preview by default. Pass false to save.' },
            },
            required: ['testId', 'expectRevision', 'given'],
        },
    },
    {
        name: 'app_propose_expectation',
        description: 'Propose that saved tests expect something else, after a change made on purpose. Over MCP this is always refused: a change of what a test expects waits for a person, who confirms it in the App Studio editor. Say in your answer which expectation should change and why.',
        parameters: {
            type: 'object',
            properties: {
                cause: { type: 'string', description: 'One sentence: why the tests should expect something else.' },
                changes: { type: 'array', items: { type: 'object', properties: { test: { type: 'string' }, path: { type: 'string' }, op: { type: 'string' }, value: {}, remove: { type: 'boolean' } } }, description: 'The expectations this cause moves.' },
            },
            required: ['cause', 'changes'],
        },
    },
    {
        name: 'app_propose_baseline',
        description: 'Propose how a screen looks now as the baseline of a screen test (kind "screen", or a public page, with baseline: true). The test runs once in the app\'s test copy and its drawing waits as a proposal. You never approve a baseline: a person approves it in the App Studio editor (Tests view). Say in your answer what you changed and why the new look is right.',
        parameters: {
            type: 'object',
            properties: { testId: { type: 'string', description: 'The id or name of the screen test (app_list_tests).' } },
            required: ['testId'],
        },
    },
    {
        name: 'app_run_tests',
        description: tests.runTestsDescription + ' Read details later with app_get_test_run and the returned roundId when historyAvailable is true.',
        parameters: tests.runTestsSchema,
    },
    {
        name: 'app_list_test_runs',
        description: 'List saved test rounds for this app or one test, newest first. Owner only. Shows the original summary and verdict, duration and roundId. Up to 50 non-empty rounds within the run retention period.',
        parameters: {
            type: 'object', additionalProperties: false,
            properties: {
                testId: { type: 'string', description: 'Filter by the exact saved test id and include its status in each round.' },
                limit: { type: 'integer', minimum: 1, maximum: 50 }, offset: { type: 'integer', minimum: 0 },
            },
        },
    },
    {
        name: 'app_get_test_run',
        description: 'Read one test round and the outcomes of its tests. Owner only. Use roundId from app_run_tests or app_list_test_runs, testId alone for the latest run of a test, or its logged action runId. Includes failed checks, counters and available step timings. Free text, business numbers and complex values are masked. Read names with app_get_test. For more results pass roundId and set offset to nextOffset. Use app_get_run with a logged runId to drill into an action.',
        parameters: {
            type: 'object', additionalProperties: false,
            properties: {
                roundId: { type: 'string' }, testId: { type: 'string' }, runId: { type: 'string' },
                limit: { type: 'integer', minimum: 1, maximum: 10 }, offset: { type: 'integer', minimum: 0 },
            },
        },
    },
    {
        name: 'app_propose_test_data',
        description: require('./builderTools/tools/app_propose_test_data.js').description,
        parameters: require('./builderTools/tools/app_propose_test_data.js').schema,
    },
    {
        name: 'app_upsert_test_data',
        description: require('./builderTools/tools/app_upsert_test_data.js').description,
        parameters: require('./builderTools/tools/app_upsert_test_data.js').schema,
    },
    {
        name: 'app_list_runs',
        description: 'The run log of the app, newest first (owner only, read-only): every action run from a click, a public page, app_run_action (origin mcp), app_run_tests (test), a background job or a mailbox hook. Per run { id, actionId, origin, status: running|success|error|interrupted|cancelled|refused, endedBy, startedAt, durationMs, stepCount, failedSteps, handledErrors, error, errorCode, errorStep, ai: { calls, promptTokens, completionTokens, costByCurrency } (cost is an estimate), actor: { kind: owner|user|visitor|system, isYou, ref } }. People are never named: ref is the same for one person within this app. Filter with actionId, status, origin, user (me|others|visitors|system) and since; page with the nextCursor. Runs are kept for retentionDays. Read one with app_get_run.',
        parameters: {
            type: 'object',
            properties: {
                actionId: { type: 'string', description: 'Only runs of this action.' },
                status: { type: 'string', enum: ['running', 'success', 'error', 'interrupted', 'cancelled', 'refused'], description: 'Only runs that ended like this ("error" finds the failing ones).' },
                origin: { type: 'string', description: 'Comma list of click, public, mcp, test, background, mailbox_hook.' },
                user: { type: 'string', enum: ['me', 'others', 'visitors', 'system'], description: 'Who ran it: you, other signed-in people, public-page visitors, or the system (mailbox hook).' },
                since: { type: 'string', description: 'Only runs started at or after this ISO 8601 date and time.' },
                limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Runs per page (default 20).' },
                cursor: { type: 'string', description: 'The nextCursor of the previous page.' },
            },
        },
    },
    {
        name: 'app_get_run',
        description: 'One run of the app\'s run log with its steps in order (owner only, read-only): per step { path (as in app_run_action: "steps[0]", "steps[1].then[0]", "steps[0].call.steps[0]"; "#<n>" when a browser step could not be placed), kind, status: ok|error|skipped|refused|deferred, durationMs, error?, code?, attempts?, handled?, mocked?, iteration?, ai?: { calls, model, tier, promptTokens, completionTokens, cost, currency }, trace? }. trace (an AI step with tools, e.g. lookupTables) is what happened INSIDE the step, in order: { stepMs, rounds, modelMs, lookupCalls, lookupMs, maxLookupCalls, lookupCapHit, refusedLookups, omitted, events: [ { type: "model", round, kind: round|forced_answer|final_after_round_cap, ms, toolCalls, inputTokens, outputTokens, cachedTokens? }, { type: "lookup", call, table, ms, ask: { search, filters, sort, aggregate, distinct, findValues, lookups, limit, … }, got: { returned, total, totalCapped, hasMore, groups, error, code, notes } }, … ] }: which words the AI searched, what came back and the notes it read. The first failing step is the run\'s errorStep. No results, rows, inputs or prompts are kept, only what happened and how long it took (the trace keeps the AI\'s own search words and the notes it got).',
        parameters: {
            type: 'object',
            properties: {
                runId: { type: 'string', description: 'The id app_list_runs, app_run_action or app_run_tests returned (sar_…).' },
            },
            required: ['runId'],
        },
    },
    {
        name: 'app_list_table_jobs',
        description: 'The older name of app_list_data_runs. The background jobs over the app\'s tables, newest first per table (read-only, the app\'s editors): the derive runs that fill derived fields over the rows a table holds (app_run_derive { dryRun: false } starts one), and runs: the load runs of the app\'s sources. Per job { tableId, table, kind, jobId, status: running|done|failed|interrupted, startedAt, endedAt, durationMs, rows (at the start), done, changed, errors, error? (a sentence, never a row value) }; behind: the tables whose derived values are marked as behind (a write that could not derive them waits for the background pass), with the reason and since when. Follow a run you started until its status is no longer running; a job silent for two minutes reads as interrupted (running it again finishes the rest).',
        parameters: {
            type: 'object',
            properties: {
                tableId: { type: 'string', description: 'Only the jobs of this table.' },
                kind: { type: 'string', enum: ['derive'], description: 'Only jobs of this kind.' },
                perTable: { type: 'integer', minimum: 1, maximum: 20, description: 'Jobs per table (default 3).' },
            },
        },
    },
];

module.exports = { STUDIO_TOOLS };
