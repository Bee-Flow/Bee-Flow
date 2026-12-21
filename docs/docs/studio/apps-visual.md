---
title: Design and reuse interactive parts
---

# Design and reuse interactive parts

In **Studio → Apps** you can put standard controls and custom React interactions
on one screen. They share the app's navigation, data, roles and publishing history.
The person using the app signs in to Bee Flow and opens it from **Apps**.
Custom components are available by default in signed-in web apps. They can be
used alongside standard controls on the same canvas. Creating an app or screen
does not ask you to choose a native or custom mode, and enabling the feature
does not convert existing apps.

## Start with one interaction

1. Choose **New app**. Start blank, choose a template or describe the behaviour
   you need in **Build with AI**.
2. In **Edit**, choose **Reusable components**. Choose an existing component
   or enter a name under **New component name** and choose **Create and add**.
   A new component starts with a heading. Select the outer area and use
   **Add inside this part** to add content.
3. For an interaction that goes beyond those controls, select the component
   and describe what should happen in the assistant. Include an example of
   a user action and what you expect to see afterwards.
4. Switch to **Preview** to try the interaction. Switch back to **Edit** to
   select its controls. In Edit, selecting a button leaves its action idle.

For example, try this request in a new draft.

> Create a two-screen focus exercise. The first screen has a three-by-three
> grid. Only the centre square is lit at the start. Clicking a square toggles
> it and its horizontal and vertical neighbours. Show a count and a reset
> button. Reuse the exercise on a Practice screen with its own heading.
> Test that selecting a corner from the initial state lights four squares,
> then check that Reset leaves only the centre lit.

**Reusable components** requires the server and organisation to allow custom
components. The app owner manages their implementation. Administrators can
check the [component settings](./apps-code.md#code-components).

## Change a part

Click a part on the canvas or use **Selected part** to find a nested, hidden
or conditional part. Use the list when the app is in a state that does not
currently draw the part. **Show this part** can restore an item hidden in the
editor. A condition in the app can still control when it appears.

| Your goal | What to use |
| --- | --- |
| Change a heading on just this screen | Set **Apply changes to** to **This placement**, then edit **Text**. |
| Update the same part across screens | Choose **All placements**. Check the list of affected screens. A local override keeps its own value. |
| Show a value from a record | Choose **Content** and select the field. On a repeated row you edit the row design. Change the actual record in **Data**. |
| Adjust a layout | Select the container to change padding, spacing, direction or width. Try **Stack on narrow screens** and check **Phone** in Preview. |
| Change a click | Select **On click** and choose an available action or destination. Map each input to a field or a fixed value. |
| Add another instance | Choose the component again in **Reusable components**. Each placement can have its own inputs and design. |

A setting is available when the part supports it. For example, an input has a
placeholder and an image has a description. To add a new behaviour, ask the
assistant to expose an action or a destination on the component. Use **Logic**
to inspect the connected steps. [Business rules](./apps-rules.md) apply even
when a change comes from another screen.

## Use a whole screen

Choose **Add screen** and select a reusable component. On an existing page
with one component, **Fill screen** gives it the screen area. Choose **Use in
a page** to mix it with ordinary controls again. Keep the page in Studio's
navigation so the same role checks and browser back and forward buttons work.

If several pages need the same search bar or other shared state, ask the
assistant for a shared layout. Specify what should survive a screen change.
Temporary state belongs to the current session. Save anything you need after
a reload with an app action and an appropriate table.

## Change the app menu

Describe the layout, screen labels and mobile behaviour to the assistant. For
example, in an app with Overview and Detail screens you could ask for this.

> Use a dark workspace sidebar on the right, 256 pixels wide. Put Overview
> and Detail in a group called Explore. Label Overview “Home” in the menu
> and give it a house icon. Mark the current page with a teal background.
> Put the menu at the bottom on phones. Keep the screen titles and actions.

In **Edit**, clear the selection and go to **Navigation** in the settings
panel. Choose the layout, then use **Manage navigation** for groups.
**Menu appearance** controls colours, spacing, text, icons, the active item
and the phone layout. Set a screen’s **Menu label** to shorten its entry.
Clear the label to show the screen title again.

- **Workspace** includes screen search and shortcuts. Turn on **Show screen
  search** to use the finder with other visible layouts. A sidebar can start
  expanded or collapsed. A viewer’s own preference applies on later visits.
  Choose **One open at a time** to keep one group expanded while navigating.
- The mobile **Bottom bar** uses the first four visible screens in menu
  order. **More** opens the other screens and links. Hiding the top bar
  switches to the corner menu. The **None** layout hides navigation.
- A custom background takes priority over the menu theme. To follow the
  theme again, choose that colour and select **Use default colour**.
  **Reset menu appearance** keeps your links, groups, branding and screen names.
- Check **Preview** at phone and desktop sizes and as each intended role.
  Removing a screen from the menu only hides the shortcut. Use screen
  permissions to restrict who can open it.

## Work with the assistant

Choose the kind of help you want next to the message box.

| Choose | What happens |
| --- | --- |
| **Edit app** | The assistant applies your request to the draft. Try the result in **Preview**. |
| **Plan first** | You can review and adjust the plan before you approve it. |
| **Guide me** | The assistant asks questions about your idea and waits for approval. |
| **Just advise** | You can explore an idea while the draft stays as it is. |

Select something in **Edit** to tell the assistant which part you mean.
The selection appears above your request. Clear it to work on the whole
app. You can paste a screenshot to illustrate a change.

During the work, you can follow progress or stop the assistant. Afterward,
open **What changed** to see the affected screens, shared parts and settings.
Choose an available screen or part to inspect it. Use **Undo change** for
the latest design update. After reopening the app, use **Version history**
to compare drafts. A test on proposed changes is a preview of the result.
Run the checks again on the saved version before publishing.

## Review and recover

- Keep the intended part selected while you describe a change. Say whether
  it applies here or throughout the app. A successful design proposal arrives
  as one revision. **Undo** and **Redo** apply to that design change. Data
  writes, changes to access and active rules have their own controls.
- If the assistant adds a component test with a design change, undoing that
  change immediately also sets the new test aside. Redo brings it back if its
  name is still free. Earlier tests and tests you have saved, confirmed, run
  or published stay active.
- If an update would clear input, finish working with that input before
  choosing **Discard input and update**. On a version conflict, reopen the
  latest draft and ask again with the affected part selected.
- If the builder cannot prepare or verify a component, read the reported
  problem. When **Draft a request to fix this** appears, use it to prepare
  a follow-up. Review the request and send it when you are ready. The
  published app keeps its saved version.
- Check **Preview** as each intended role. Test wide and narrow layouts, focus
  order, keyboard activation, empty data, invalid input and a second visit.
  A [component test](./apps-tests.md) can simulate data and action responses.
  Also check the real action against test records.
- Review the intended audience in **Publish**. Changing the data model,
  component dependencies or audience can require another check or approval.
  Rebuilding the draft leaves the current publication in place until the
  release checks succeed.
