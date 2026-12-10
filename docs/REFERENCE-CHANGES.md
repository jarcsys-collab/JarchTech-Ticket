# Review changes and decisions

Source: `reference/annotated-review.pdf`, supplied by the owner on 21 October 2026. Page numbers refer to that PDF. The original reference is retained unchanged. Older screenshots describe an earlier UI and are not a current specification where crossed out.

| Reference | Requested change / evidence | Implemented behavior |
| --- | --- | --- |
| Pages 4, 5, 9, 13; prior chat | Meetings and Change requests sidebar items crossed out | Sidebar contains Tickets received / My ticket and Projects only. Meeting and linked change actions remain in ticket details. |
| Page 4 | Notes: all tickets from all requestors; tickets received; change to my ticket | Admin heading/navigation: Tickets received. Main ticket table tab: My ticket. Requestor/developer heading and navigation: My ticket. Admin sees all records; requestor and developer scopes are filtered. |
| Pages 4, 5, 9, 13 | Other-role buttons crossed out | Removed the central role preview strip. A compact header Demo role selector remains solely for testing until real sign-in is built. |
| Pages 5, 9, 10, 13 | Kanban labels/screens crossed out | Removed the Kanban navigation option. Project monitoring uses the Gantt chart. |
| Page 6 | Form to be discussed per request type/category | Owner confirmed in chat: keep current fields for now. No speculative category-specific fields added. |
| Page 7 | Detail to push to developer or reject; follow process flow | Kept admin priority, assignment, clarification, rejection reasons, and hold actions. Assignment routes to the developer queue. |
| Page 11 | Set meeting schedule for planning and requirement/criteria gathering | Meetings remain attached to ticket details; planning actions support schedule, location, notes, requirements, and criteria. Existing project meetings can be edited there. |
| Page 12 | Add project name; agreed requirements and criteria as tasks with a timeline; Gantt view | Project scope captures a name, requirements, criteria, target date. Dated tasks capture requirements, criteria, owner, start, and end. Gantt lists and plots them. |
| Page 13 | Project list; click to show Gantt listing tasks | Project rows open the Gantt panel, with linked ticket navigation and task detail editing. |
| Page 18 | Next page of project creation | Two-step project wizard: scope first, tasks/timeline second. Back preserves entered task drafts. |
| Owner chat, 2026-12-07 | Add edit and delete for requests | Owner chose: the Requestor edits their own request's details until it is assigned, and deletes it until an Admin reviews it (still Submitted). After that, comments add details and Cancel request withdraws it. Admin deletion of finished requests is unchanged. |
| Owner chat, 2026-12-07 | Attach a file on Release or Handover | Owner asked for a Word or PDF document as evidence of handing the Project over to the Requestor. The worker attaches the signed handover document (PDF or DOCX) when confirming a Project's release or handover; it is required for Projects and optional for a Ticket's handover. |
| Owner chat, 2026-12-09 | Rename the product | Owner chose the name **JARC Tech Ticketing System** (formerly JarcTech Ticket) for every screen, sign-in page, email, and document. The repository, package, and technical identifiers are unchanged. |
| Owner chat, 2026-12-09 | Collapsible sidebar, Admin overview, and request lists | Owner asked to collapse the sidebar, the Admin overview, and the request list sections (Tickets received, My ticket, Assigned work, Projects, Archived). The search and filter bar stays as it was (a Filters toggle was tried and removed at the owner's request). Each browser remembers the choice. |
| Owner chat, 2026-12-10 | Simpler sign-in text and a Requestor welcome | Owner asked for the sign-in page to say only "Use your company Microsoft account to sign in.", and for a pop-up after sign-in: "You are currently a regular user. If you need other roles or permissions, please submit a ticket. An admin will contact you as soon as possible." with **Don't show this message again** and **OK**. Shown to Requestors only, once per browser session, until hidden in that browser. |
| Owner chat, 2026-12-10 | Separate Users, Account changes, and Invite pages | Owner asked for a separate Users page with search, a role filter, sorting, and selecting several people; a separate Recent account changes page with a name search, a filter by what happened, a date range, and sorting; and a separate invite page for several people at once, with **Send invite** in place of Save invitation. They open from the Users button in the main area, not the sidebar (the sidebar stays tickets and projects only). No email is sent for invites until email delivery is set up. |
| Owner chat, 2026-12-10 | Users pages say user, not person | Owner asked to remove the pasted list of email addresses from the invite page (several invites are added with **Add another user**) and to call people "user" or "users" throughout the Users pages. The invite tab is now **Invite users**. |
| Owner chat, 2026-12-10 | Remove Delete request; Edit request in Other actions | Owner asked to remove **Delete request** and to put **Edit request** together with **Cancel request** under **Other actions**. Requestors now withdraw a request only by cancelling it, which keeps the record; only an Admin deletes a request. Replaces the delete part of the 2026-12-07 decision. |
| Owner chat, 2026-12-10 | Request form as its own page, with subcategories | Owner asked for the request form as a whole page with a read-only requestor name, in this order: summary; target date; requestor name beside department; the type explanation; request type (Quick Support or New Project); category beside subcategory, with the subcategory instructions from the earlier helpdesk form; description; file attachment up to 5 MB. Owner chose: subcategories as shown (ECOM and Support for Distributor have none yet), 5 MB on the request form only, the new type names on the form only, and the OneDrive policy link for Laptop Reset. Acceptance criteria is left off the form, as in the owner's layout. |
| Owner chat, 2026-12-10 | Assignee and ticket type in the next step | Owner asked the next-step panel to show **Assigned to:** the worker with their role (for example Developer) and **Ticket type:** Quick Support or New Project. The role is the account's current role: Admin, or otherwise Developer. |

## Interpretation of ambiguous marks

- Pages 14-17 cross out standalone or repeated meeting screens, while page 11 explicitly requests planning meetings. Accordingly, standalone meeting navigation was removed, but meetings remain in the ticket workflow. This can be revised if the owner intends to remove meeting confirmation entirely.
- Crossed role buttons indicate separate role workspaces. The prototype retains a clearly labeled demo selector for verification. Real sign-in and roles are the next development phase.
- The PDF does not supply a request type/category taxonomy, production backend, authentication provider, or hosting target. These remain decisions for the owner. Update 2026-10-22: the owner chose GitHub, Railway, and MongoDB (see `docs/ARCHITECTURE.md`). The authentication method and category taxonomy are still open.

## New validation

- Task name, requirement, criteria, start, and end are required.
- End date cannot precede start date.
- Task end cannot exceed the project target date.
- A project needs at least one task and agreement on scope/criteria/schedule.
- Project edits cannot shorten the target date before an existing task ends.
- Existing undated tasks stay unscheduled; the app does not invent dates for them.

## Verification performed

- Syntax checks for the server and all scripts.
- Automated tests for calendar validity, inclusive Gantt duration, reversed dates, unscheduled tasks, static serving, unsupported methods, and traversal protection.
- Browser walkthrough: assigned an isolated demo ticket; created a named project in two steps; rejected reversed dates; saved a valid task; rendered Gantt; completed a task; reloaded; confirmed saved progress and requestor read-only project access.

The walkthrough used an isolated demo origin and did not change the owner's main localhost working records.

## Phase 1 - ticket-core extraction and stored-data recovery

Owner-approved change on `feature/phase1-ticket-core`. Statuses, demo identities, role visibility, progress, and localStorage access moved from `app.js` into `public/ticket-core.js`. Storage key, data format, UI, and workflow are unchanged.

Intended behavior change: unreadable or structurally invalid stored data previously fell back to sample data, which the next save wrote over the original records. Now:

- The original `jarc-helpdesk-v1` value is never modified on load.
- The exact raw value is copied to a unique `jarc-helpdesk-v1-backup-<timestamp>` key; an identical earlier backup is reused. A failed or mismatched backup is reported and the original is still kept.
- Saving is paused and a recovery screen offers download, retry, and an explicit, confirmed reset to sample data. Reset removes only the main record; backups remain.
- Storage read failures enter recovery; write failures show a warning and keep the last saved value.

"Structurally valid" means `tickets`, `changes`, and `notices` arrays, with every ticket having a string `id`, `tasks`, and `history`, and every change a string `id` and `history`. Data created by the app always meets this.

A stored value of exactly `null` (valid JSON, but not a records object) intentionally enters recovery mode as `invalid`. The earlier prototype replaced it with sample data. Only a missing record, where nothing is stored under the key, starts fresh sample data. This keeps one rule: anything stored that is not usable records is preserved and backed up, never silently replaced. Covered by the `JSON null` case in `tests/ticket-core.test.cjs`.

Verified with `tests/ticket-core.test.cjs` (preservation, role filtering, progress, invalid data, failed backup, blocked saves, write failure, reset) and `npm run walkthrough`, an optional isolated headless-browser check of the full workflow plus recovery cases (see README).

## Phase 1 - UI helper and recovery screen modules

Behavior-preserving move on `feature/phase1-ui-modules`. No screens, markup, CSS classes, events, role rules, storage format, or workflow changed.

- `public/ui-common.js`: `$`, `esc`, `toast`, `pill`, `progress`, `prog`, `person`, and the drawer dialog (`open`, `close`, close button, overlay click, Escape).
- `public/recovery-view.js`: the recovery screen. `render()` now passes `session.recovery` and `store` to `recoveryView` instead of the function reading app state directly.
- `detail`, `changeDetail`, and `render` stay in `app.js` because `projects.js` wraps them. `open` stays a function declaration for the same reason.
