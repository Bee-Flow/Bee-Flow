# Critique, round 3: the Learning Center refresh (integration pass)

This round brought the curriculum up to date with the product as of December 2026. It also gave the
learn page a home of its own: Continue, Your role, First steps, Examples and All courses.
This file covers what the integration pass changed, what it checked, and what is still open.

---

## What changed

### Curriculum

- **8 new lessons**, placed in `curriculum.json`:
  - `chat-cards-and-forms` and `chat-incognito` go into course-foundations;
  - `connected-folders`, `mobile-app` and `desktop-app` go into course-power;
  - `chat-web-search-sources` goes into course-research;
  - `apps-mailbox-import` goes into course-apps;
  - `support-inbox` goes into course-admin-operations.
- **32 scenarios** (`scenarios.json`) are generated into the learn page's Examples section and into the
  per-surface Learn help menu (`surfaceLessons`).
- **The lesson sources had drifted from the English that shipped.** Some admin-path fixes had been
  made straight in `server/i18n/defaults/en/learn.js` and never in the lesson JSON. They are now made
  in the sources, so `generate.mjs` no longer reverts them:
  - cowork-hands-on `q-where-reconnect` is back to the shipped text;
  - meetings-speakers-and-summary now reads **Admin → Meetings**;
  - skills-audience-and-sharing now reads **Admin → People / Access**;
  - automation-steps-that-persist now reads **Admin → Integrations → Automations**;
  - support-inbox now reads "sits in Admin".

### Dutch

- The new `update-nl-learn-refresh-2026-12` migration uses the data file
  `data/learn-refresh-2026-12-nl.json`. It sits in the boot ladder after
  `update-nl-learn-bing-retired-2026-12`. The data file has four parts:
  - `added` (557): every key of the 8 new lessons and every `learn.scenario.*` key. It is written
    only where a workspace has no Dutch for the key.
  - `reworded` (339): every learn key whose English changed. `was` lists every Dutch the boot ladder
    ever shipped for the key, so an administrator's own wording is left alone.
  - `seededBefore` (7): keys whose placeholders changed. The fill-missing catalogue
    `add-nl-learn-content-2026-10` now seeds the new Dutch, and the old seed is in `was`.
  - `retired` (367): the learn keys the English no longer has. They are listed in
    `removed-keys.txt` for the key guard.
- `learn-content-2026-10-nl.json` was pruned of the 366 dead keys, and its `DATA_SHA256` was updated.
- The older learn catalogue tests now skip keys that the refresh supersedes:
  - cowork, gui, shell, documents-projects, admin-places and admin-dashboard;
  - they use `supersedes()` from the refresh migration, following the repo's `RETIRED_SINCE` convention.
- admin-places test 6 now asserts the current product fact: the account menu has no admin entry,
  so the lessons send an admin to the **Admin** side of the switch.
- `nl/learn_admin.json` now says "Leercentrum" (four places) instead of "Learning Center". It
  matches `learn_hub` and most of the Dutch UI.

### Learn page: assigned courses

The admin side already promised that people would see assignments "as *Assigned to you* in the
Learning Center". Nothing in the learn page read `GET /ai/learning/assignments/mine`, so the
assignments were added:

- `api/queries/learningCenter.ts`: `useMyAssignmentsQuery`. A refusal reads as an empty list.
- `pages/learn/AssignedList.tsx` (with a test) sits under the Continue hero. It shows open
  assignments only, in the server's order (overdue first). Each row shows:
  - the localised course or path title;
  - lessons done out of total;
  - "Due {date}" or "Overdue since {date}";
  - an **Open** button that opens the first course of the assignment that is not done.
- `useLearningCenter` fetches the list again after each completed lesson.
- New keys `learn_hub.assigned.*` are in EN and NL. The NL title "Voor jou klaargezet" matches the
  admin intro.

### Ratchets

`check:fast` found two problems:

- one Dutch comment in the new migration, which is now rewritten in English;
- slack on 14 budgets.

The slack was lowered with `--update`:

- jscpd;
- authfetch-outside-api, bespoke-filter-search, big-file (agent-hub and server), eslint-disable,
  fire-event, i18n, long-function (agent-hub and server), inline-style and ts;
- bare-fetch and env-inventory.

No budget was raised.

---

## Checked and found consistent

- `components/onboarding/scenarios.ts` against `generated/scenarios.js`: the shape matches,
  including `role`, `surface`, `lessonId`, `gate`, `try.kind` (chat or route) and `SURFACE_LESSONS`.
- The route targets of the scenarios exist in `adminTabs.ts`, `adminPages.ts` and `appRoutes.ts`.
- Reminder links point at `/app/settings/learning`, which `appRoutes.ts` redirects to `/app/learn`.
  Old mails keep working, so this was left as it is.

---

## Still open

1. **The mobile and desktop lessons quote English labels in Dutch.** The Android and desktop clients
   have no Dutch UI yet, so the Dutch lesson text names English buttons on purpose. When those
   clients are translated, the lessons need an `update-nl-*` pass.
2. **The desktop bridge is unused by the lessons.** `desktop-app` teaches the tray, the global
   shortcut and Nextcloud sync folders. No action check can see whether the desktop client is
   connected.
3. **The support-inbox gate is too coarse.** The lesson is gated on a permission, but the feature
   also depends on super-admin rights or the plan. The gate vocabulary (`surfaceGates`) cannot
   express either, so some admins see a lesson for a page they cannot open.
4. **The surfaceGates encryption entry** needs a check against the Managed-by-default model
   (the encryption lessons were reworded for it, the gate was not reviewed).
5. **Some practice topics still say "admin dashboard".** This affects the `practiceTopic` facts in
   admin-governance, chat-answer-depth and admin-plan-and-billing. They are fed to the practice
   generator and are not dictionary text, so a learner can get an AI practice question that uses
   the old name.
6. **Some fact sheets are stale.** facts/search-research.md and facts/knowledge.md lag behind the
   lessons in places. The lessons were corrected, but the sheets were not refreshed.
7. **First steps need a product look.** The checklist is wired and tested, but nobody has looked
   at it in the running app yet (copy length, order per role, how it reads when half done).
8. **There is no reminder opt-out per person.** Assignment reminders follow the organisation's
   setting only.
9. **The Solutions and Playbooks gates** could add a permission next to the role gate, so the
   lessons match who can actually change those pages.
10. **The `app-created` action check** has not been reviewed against the new App Studio flow. Check
    that it still recognises an app made the way the lesson teaches.
11. **The `knowledge.cloud.*` UI keys have no Dutch.** The connected-folders lesson quotes them, so
    a Dutch learner sees English labels on the screen and Dutch quotes of those labels in the lesson.
12. **"Learning Center" is still in shipped Dutch** in `shell_nav.help_learning_open` and
    `settings.help_support.learning_title`. Changing them needs an `update-nl-*` step. They were
    left out of this round so that it changes no shipped wording outside the learn namespaces.
13. **The mobile client has no assignments view.** The web learn page shows "Assigned to you", but
    the mobile Learning Center does not.
