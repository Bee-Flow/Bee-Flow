---
title: Webpages
---

# Webpages

A webpage in Bee Flow is a small page **Bee builds from your description** — a status
page on top of one of your tables, an intake form that starts an automation, a
dashboard on a run's result. You change it by asking Bee, decide who may open it, and
publish your changes to them.

Webpages live in the **Toolbox**, the member place that also holds the published apps
and the forms (the sidebar's **Toolbox** row, tabs *Apps · Forms · Webpages*), not in
Studio.

URL: `/app/toolbox/webpages` · one page opens at `/app/toolbox/webpages/:id`.
The older `/app/studio/webpages[/<id>]` and `/app/webpages[/<id>]` addresses forward
there (an open page to its own view), so links in mail and in chat answers keep working.

**Who:** the tab needs the `webpages` licence feature — the same entitlement the server
puts in front of `/api/webpages`. With it, everyone sees the pages shared with them;
making pages also needs the role permission **Webpages** (`use_webpages`). The sidebar's
Toolbox row shows for someone who has an app, a form or a webpage to open, or who may
make webpages.

## The Webpages tab

- **Describe the page…** (with an optional **Pick a source** for the datatable or
  automation it should use) and **Build** is the only way to make a page: Bee names it,
  it opens beside Bee's chat and your description is the first message. There is no
  blank "New webpage". `…/webpages/new` opens the tab with the caret in that box.
- **Or start from an example** offers briefs — *Status page on a table*, *Intake form
  → automation*, … These are **prompt presets, not templates**: one click fills the box
  with a brief you can still edit, and nothing is built until you press **Build**.
- **Search webpages…** in the toolbar filters on name and description.
- Each card shows the page's own thumbnail (or a plain tile), its name, one line of
  description, **where it lives only when it is shared** (*Whole organisation*, *Shared
  with 2*, *Anyone with the link*) and when it last changed. Its **⋯** holds Rename,
  Duplicate, **Advanced → Edit code** and Delete (the owner's).

A webpage made in a chat ("make me a page that…") is a page like any other: it shows up
here, and the answer links to it.

## One page

The header reads **Toolbox / Webpages / *name***, with the save state, the page's home
when it is shared, and:

- **Ask Bee to change it** (owner) — the page beside Bee's chat. **Done** goes back.
- **Share** — the one Share dialog: *Only you*, *Whole organisation* (asked first),
  groups added under *Add people or groups…*, and the **External link** section for
  per-recipient links. Taking the last group off makes the page private again.
- **Publish changes** on a shared page — "show your latest version to the people who
  can open this page" (it used to be *Republish*).
- **⋯** — Rename, Duplicate, Download as ZIP, Add an image, **Advanced → Edit code**
  (the code editor, owner only), Delete.

| Tab | What it holds |
|---|---|
| **Page** | The page as it renders |
| **Data & links** | Five panes — *Overview*, *Actions*, *Who can see it*, *Sources*, *Database* |
| **History** | Every saved version, owner only |
| **Used by** | Where this page is referenced |

Changing a page, its code and its history are owner-only on purpose: a reader's every
keystroke would fail to save, so those are not offered rather than offered and refused.

### Data & links

- **Overview** — which datatables this page is bound to, which automations feed those
  tables, the page's own knowledge sources, and a warning per automation that writes
  straight into a bound table.
- **Actions** — what the page sets off: a static scan of its own code for calls that go
  around Studio, the forms and agent blocks that arrive with `bf-*`, and the bridge
  grants (which automations and integrations the page's script may call).
- **Who can see it** — the three shared audience rows (personal / organisation /
  groups) plus a fourth, **Public**. The address card underneath holds `/w/<slug>`, with
  *All options* (password, e-mail addresses, expiry) collapsed below it.
- **Sources** — the documents and URLs the AI reads while building the page.
- **Database** — the page's own table viewer.

### What "Public" actually means

A public webpage is a **snapshot**, not a live page, and three things follow from that:

1. Table blocks on a public page are **read-only** — read/write exists only for
   Personal, Organisation and Groups audiences.
2. The **agent block does not run** there.
3. The **plain AI chat does** run there when it is switched on, grounded on the page's
   own knowledge and charged to the author's budget.

Which columns of a bound table may appear on the public page is an explicit **column
gate**: nothing is pre-ticked when a page is not yet public, because pre-ticking turns
"which columns may go out" into an agreement nobody read.

Turning Public **off** revokes the canonical share and leaves the address in place — and
any separate `/share/<token>` link of the same page keeps serving its frozen snapshot.
The screen says so out loud, because "Off" over a page that is still reachable
anonymously is the dangerous direction.

A page whose audience is *Only you* but which has a live public share shows
**Anyone with the link** as its home, on its card and in its header. The public link is
checked first because it is the widest.

### History

Unknown is not zero and not you: a version whose author the server does not know is
labelled **Unknown**, never "You" and never a blank.

## Managed by a Solution stage

A page in a **UAT or Production stage** of a [Solution](solutions.md#stages-and-deployments)
is **managed**: its files arrive by deployment, the editor is read-only with a *Managed by a
Solution stage* banner, and **Ask Bee to change it** and **Edit code** are not offered. Readers always see the version
that was deployed, never a half-finished one. **Share** only changes the audience and
never freezes the page. A page that was never deployed has nothing to publish
(`managed_part_not_deployed`).

The page's **address** is a setting of the stage, not part of the release. UAT defaults to
`<slug>-uat`, Production is chosen explicitly, and addresses are unique across the instance,
so a clash is reported before the deployment. Public sharing, the public page of an app and
integration grants are the stage's own, empty on arrival.

## Where to next

- [Studio → Datatables](datatables.md) — the rows a page reads.
- [Studio → Forms](forms.md) — when the page you want is really a form on an automation.
