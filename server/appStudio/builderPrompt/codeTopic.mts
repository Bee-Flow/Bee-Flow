/**
 * App Studio builder: the topic `code_components` (not `code`: that is a step kind, and a topic
 * name never shadows one), how the builder writes an app's code components with the
 * app_code_* tools. Served on request (app_inspect_catalog {components:["topic:code_components"]}); the full
 * prompt carries one line that points here (builderPrompt.js).
 *
 * While code components are off for an organisation the tools refuse with a sentence; the topic
 * says to fall back to the catalogue and the react_block then. The libraries it names are the ones
 * this server offers (code/vendorPackage.mts frameModules), so the topic never promises an import
 * the build refuses.
 */

import { CORE_MODULES, frameModules } from '../code/vendorPackage.mts';

/** The import line: the frame's own modules, then each library this server offers. */
function importsLine(): string {
    const libraries = frameModules().filter((m) => !CORE_MODULES.includes(m));
    return `Imports: react, @beeflow/app, @beeflow/ui, ${libraries.length ? `${libraries.join(', ')}, ` : ''}relative files; anything else fails the build.`;
}

export const renderCodeTopic = (): string => `CODE COMPONENTS (app_code_list, app_code_read, app_code_write, app_code_edit, app_code_delete, app_code_component, app_code_build, app_code_types, app_code_promote_block, app_code_screen, app_code_render, app_code_export, app_code_import).
WHEN WHICH TOOL:
- a form, a sortable table, a list with filters, per-field rules: the catalogue, never code;
- the user asks for a code component or for custom code, or a bespoke surface or a widget the catalogue would make generic (a timeline, a planner, a custom chart, an interactive card grid): a code component;
- a react_block already in the app: keep it working, and OFFER app_code_promote_block { nodeId, name } to turn it into a code component; never start a new react_block while the code tools work.
- the code tools are not on your menu or refuse with a sentence (code components are off here): tell the user so in one sentence, in their language, then build it from the catalogue, or as a react_block when nothing else fits.
THE ORDER:
1. app_code_component { name, props, events, … }: the schema first. A prop is a value (string, int, number, boolean, enum with values, icon, url, markdown, stringList) or a binding (type "binding", bindingKinds ["records"], shape { table: "<table id>" } or { fields: { name: "string", … } }); a binding never names a raw table. events: the names the code emits; vars: app variables it may read (write: true to set); targets: screens it may open. Rename a prop with renameProp { from, to }: the value of every placed instance moves with it.
2. app_code_types { component }: the declarations the code is checked against: <Name>Props (each prop, a records binding as Row[] | null, and emit), the row types of the tables the schema names, @beeflow/app (emit, useTheme) and @beeflow/ui (VirtualTable, Button, TextField, SelectField, CheckboxField).
3. app_code_write components/<Name>/index.tsx: export default function <Name>(props: <Name>Props). Split helpers into files next to it and import them relatively (./Row, ../../lib/format). ${importsLine()} No fetch, storage or navigation: data comes in through props, every write leaves through emit to a wired action.
4. Every write builds: read build.status and the diagnostics (file:line, TypeScript code) and fix them with app_code_edit (read the file first, pass its version) until the status is "ok". A red build draws nothing and blocks publishing.
5. Place it: app_add_components { type: "code_component", props: { component: "<Name>", values: { <prop>: <value or binding> }, events: { <event>: "<action id>" } } }. The same component can be placed many times, each with its own values and wiring.
6. Test it: app_code_render { component, values, mocks } draws it on its own as an image, with the values you give and a fake broker (mocks { queries, events, vars } answer its calls); nothing is read or sent. Then keep that check as a component test: app_upsert_test { kind: "component", target: { component }, spec: { values, mocks?, expect: [{ path: "text", op: "contains", value }] } }. Every new code component gets one; app_run_tests runs it when the component or a file it imports changed.
A WHOLE SCREEN IN CODE: when a page as a whole is bespoke (a planner, a board of its own), declare and build the component as above and make it a screen with app_code_screen { name, component, values?, events?, visibleToRoles? }. It sits in the app's navigation and roles; it is never on a public page, and a phone shows "Open on the web" there.
MOVING THE CODE: app_code_export gives the code as one archive (.tar.gz, base64); app_code_import puts an archive back, builds it again and pins it.
OPERATIONAL SCREENS: the native work_queue, estimate_sheet and resource_planner have editable field mappings. For custom layouts @beeflow/ui exposes WorkQueue (items, onAction), EstimateSheet (lines, currency, onChange) and ResourcePlanner (resources, bookings, onMove, onCreate, onRangeChange). Read app_code_types for their exact contracts. All accept locale, labels, partial, busy and onOpen. Give them only the declared rows the viewer can read. Null for restricted numbers, never zero. Set partial while more pages exist. For a change await the declared emit, refresh on success and return its ok flag. A read-only view omits the handler.
LONG LISTS: VirtualTable from @beeflow/ui draws thousands of rows; never map ten thousand rows into the page yourself.
TELLING THE USER: write every sentence in the user's language, in plain words (no tool names, file paths, TypeScript codes or build ids). Each message you write between tool calls is a whole sentence that ends with a full stop and starts on a new line, so two messages never run together. A red build you fix yourself on the way is not news: never mention it. Say what the user gets once the build is green and the component is placed, or, when you cannot get it green, the one problem that is left and what you need from the user.`;
