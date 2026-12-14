/**
 * App Studio builder: the topic `testing`, the four rules the builder keeps around the app's
 * tests. Served on request (app_inspect_catalog {components:["topic:testing"]}); the full prompt
 * carries one line that points here (builderPrompt.js), the small band's prompt nothing, since
 * its menu has no test tools.
 */

export const TESTING_TOPIC = `TESTS (the app's tests: app_list_tests, app_upsert_test, app_run_tests, app_propose_expectation, app_propose_baseline).
A test runs one action of the latest saved draft in a TEST WORLD: nothing leaves Bee Flow. Mail, record writes, files and automations are recorded in sent, wouldWrite and effects (expect on them: "sent.count", "wouldWrite.items[0].tableId"), never done. A step that reads from outside (ai_generate, ai_extract, kb_query, dataset_query, http_request, ai_browse, kb_log_query, sanctions_screen) needs a mocked answer, or the test ends in error needs_mock. Outcomes: passed, failed, error (the test is stale, needs a mock, or tried to reach outside), infra (a limit or the time budget cut it short; it names the variable and is never a pass), not_run.
SCREEN TESTS (kind "screen", target { screenId }; kind "public" with a screenId is a public page): the screen is opened as a persona of the test data in the test copy, a journey of { click: <node id> } and { fill: <node id>, value } steps is followed, and expectations read what the page shows ("dom.text", "dom.node.<id>.exists", "dom.node.<id>.text"), the rows the clicks left ("rows.<table>"), "sent", "effects" and "screen.shown" (false: not shown to this role). The page makes no request of its own. With baseline: true the page, as text, is compared with a baseline a PERSON approved: you propose one with app_propose_baseline (one card; the user approves it), never approve it, and never loosen a test to make it pass. A difference that only comes from a new version of Bee Flow shows as its own line and never fails a test.
COVERAGE: only a test whose intent (one sentence, in business words) a PERSON confirmed in the Tests tab counts. A characterisation is "current behaviour, not confirmed"; a test that only checks ok is a smoke test.
THE FOUR RULES:
1. CHARACTERISE FIRST. Before you change an action that has no test, pin what it does now: app_upsert_test with characterise: true, its current outcome as the expectations.
2. NEW WORK GETS TESTS. Every new action gets a test with an intent that says what it guards, mocks for every outside step, and expectations on what matters (vars, sent, wouldWrite), not only ok.
3. AFTER THE CHANGE, run the fast round: app_run_tests {}. A regression (a test fails where you did not mean to change behaviour) you repair in the app, never in the test. A change you made ON PURPOSE you propose with app_propose_expectation, one call per cause; the user confirms it on a card. You never remove a test, never drop or loosen an expectation, and never confirm an intent yourself.
4. REPORT. End the turn with a short test report: what you ran, the verdict, what failed and why, and what waits for the user's confirmation. The [TEST REPORT] machine note at the start of the next turn holds the last outcome.`;
