# Save integrity plan

Status: implemented for release v1.0.118, 2026-12-17. What was built is in "As built"; the rest is the original audit and plan.

Goal: what staff see as saved is stored, on the right record, once. When a save fails, they know why and lose nothing.

## As built

Every finding below is fixed, except the limits listed at the end of this section.

**Where the rules live**

- Exam forms keep their own original, token and draft (`src/hooks/exam/useExamSave.ts`, `src/lib/exam-draft.ts`). Other forms use `src/hooks/shared/useSaveController.ts` and send changed fields with the values they started from.
- `src/lib/api-error.ts` separates rejected from unknown. Reads throw, and lists show `LoadError` with Retry.
- `src/hooks/shared/useUnsavedChanges.ts` with `src/lib/desktop-leave-guard.ts` asks before navigation, closing, updating, reloading and signing out.
- `SaveConflictHost.tsx` shows both values when two people changed the same field.
- `src/tests/unit/save-integrity-rules.test.ts` blocks the old patterns: save state read from the query cache, reads that return an empty list on error, a desktop history that does not ask before leaving, and links to pages that do not exist.

**Recovery of unsaved exams (desktop only)**

- While an exam is being edited, a copy is written to the computer every few seconds and kept for 7 days, even after a successful save. It is encrypted on disk (on Windows with the Windows account, on Mac with a key file in the app folder), limited to 300 copies, and closed copies are removed first.
- Anyone in the same clinic who can edit exams can open a copy on that computer. Nothing is restored automatically: staff see what is in the copy and decide.

**Decisions made while building**

- Migration: only `0085_request_keys`. One settings row per clinic and one open shift per worker are enforced by locking the parent row, not by new constraints.
- Merged clients: a new exam or order typed on the page of a client that was merged meanwhile is saved to the surviving file. Other edits to a merged client are refused with `client_merged`. Records still attached to a closed file can be edited.
- A merge and a new record for the same client wait for each other (`get_scoped_client(..., hold=True)`), so nothing is left on the closed file.
- Orders edited on two computers are combined when the edits touch different values (`src/lib/order-save.ts`). The same value, the payer, removed items, and an invoice both people changed are left for the user.
- Rejected writes are logged without values (`backend/services/write_rejections.py`). Ten within 10 minutes send an email to the owners, at most once every 6 hours.

**Known limits**

- Older desktop versions keep the old behavior until they update. They also close without asking, so staff must save before pressing "Restart now".
- Recovery copies exist only for exams and only in the desktop app.
- Creating a clinic, user, campaign or manual shift has no request key.
- A campaign changed elsewhere is refused with "preview expired". Its schedule fields are not covered by the leave question.
- An invoice changed by two people still needs a reload.

## Incident

An exam was created at 11:05 and edited again at 11:36. Four saves returned 409 "changed elsewhere", although nobody else had edited it. The edits were never stored.

Cause: `src/hooks/exam/useExamSave.ts:236` reads the concurrency token from the React Query cache when saving. Nothing observes that entry, so it is removed 30 minutes after the exam is first opened (`src/App.tsx:20`). The timer starts the first time that computer opens or creates the exam. Saving does not restart it, and neither does closing and reopening the exam. An exam reopened at minute 28 therefore stops saving two minutes later. Live since v1.0.101 (2026-11-08).

Production logs since 2026-12-02 show two triggers:

- **Token gone (25 of 28 rejections).** Requests are about 2.4 KB instead of 8-10 KB: no token and no measurements. Two exams failed within 3 minutes of being reopened, when the original timer ran out. The server must keep rejecting these requests; accepting them would report "Saved" without the measurements.
- **Old copy shown (3 of 28, one exam).** The exam was reopened from a cached copy after a newer save, most likely from another computer. The token was sent but out of date (E7).

## Root causes

1. The open form does not own its record. Tokens, originals and ids live in a shared cache or are left over from the previous page.
2. Forms send the whole record, so an old form overwrites newer data.
3. Errors are turned into `null` or `[]`, so failures look like "no records" or "saved".
4. A write has only two outcomes in the client. "Saved, but the reply was lost" is treated as a failure, and retrying duplicates or conflicts.
5. Leaving a page is not protected in the desktop app, on close or update, or on session loss.
6. Nothing reports rejected saves. Both failures found on 2026-12-17 came from reading logs by hand.

## Production check (2026-12-17, read-only counts)

| Check | Result |
|---|---|
| Exam saves rejected as conflicts since 12-02 | 28 of 246 updates, on 11 exams |
| Order billing saves rejected (422) | 12 in 4 minutes, one order |
| New client files since 11-08 sharing a name with an older file in the company | 25 of 179. Some may be different people. |
| Same payment recorded twice within 3 minutes | 6 pairs, latest 11-02. Needs review; may be legitimate. |
| Exams whose measurements were replaced by another exam (E1) | None detected |
| OptiTech exams with contradictory prescriptions (E3) | None. Only 10 imported exams were edited by users. |
| Duplicate settings rows, or two open shifts for one worker | None |

The billing count covers only the current release, from 2026-12-16 23:26 UTC. Edits that were dropped or overwritten leave no trace, so these counts cannot show them.

## Findings

Evidence: **R** reproduced, **C** confirmed by reading every link.

### Critical

| ID | Problem | Evidence |
|---|---|---|
| E0 | Exam cannot be saved 30 minutes after that computer first opened it, even if it was reopened a minute ago | R, production |
| E1 | "New exam" from the sidebar while an exam is open: saving replaces the open exam's measurements and creates no new exam (`ExamDetailPage.tsx:1378-1433`, `useExamSave.ts:284`) | R |
| E2 | Creating an exam, then "New exam" for another patient, keeps the first patient's exam on screen. Edits save to the first patient (`ExamDetailPage.tsx:155-157, 1135`) | R |
| E3 | OptiTech cards: an edited imported value shows "Saved", then shows the old value on reopening (`exam-ui-metadata.ts:530-567`, `ExamCardRenderer.tsx:1171-1302`) | R |
| E4 | OptiTech cards: text typed in a field with no imported data is dropped, with "Saved" shown (`useExamSave.ts:186`) | R |
| G1 | Desktop app: search and sidebar navigation leave a dirty form with no prompt, because the memory history has no blockers (`routes/router.tsx`, `useUnsavedChanges.ts:51`) | R |
| G2 | Desktop app: closing, or restarting for an update, logs out first. That removes the form and its guard (`main.ts:287-308, 2010-2031`) | C |
| G3 | Web: two tabs invalidate each other's session, and the form is lost. Access tokens last 15 minutes in production (`api-client.ts:193-216, 381`, `auth.py:550`) | R for token loss, C for form loss |
| C1 | An old client form overwrites newer fields, including national ID and marketing consent (`client-details-editor.ts:66-73`, `clients.py:527`) | R |
| C2 | Saving a page left open on a merged client overwrites the surviving client (`scope.py:306`) | R |
| C3 | Calendar "new client" creates another client file on every retry after a refused time (`HomePage.tsx:1153-1184`) | C |
| B1 | Clearing a line's price or discount is ignored and the old amount returns (`BillingTab.tsx:467`) | R on the server |

### High

| ID | Problem | Evidence |
|---|---|---|
| E5 | Leaving an exam during a slow save puts that exam under the next exam's URL (`useExamSave.ts:232, 298`) | R |
| E6 | If an exam fails to load, the previous exam stays on screen and receives the edits | R |
| E7 | Exams open from a cached copy up to 30 minutes old (`ExamDetailPage.tsx:1148`) | R |
| C4 | Medical logs, referrals and the appointment dialog have the C1 overwrite. Saving a note can move an appointment back. | C |
| C5 | Duplicate warnings: the calendar has none, the New Client page checks only national ID, and others need exact text in the same branch | C |
| C6 | Merging drops the other file's phone, notes and consent without listing them, and cannot be undone | R |
| C7 | After a merge, moved records can be missing on screen for up to 5 minutes (`record-changes.ts:22-49`) | R for the refresh gap |
| C8 | "Create anyway" can be double-clicked. Creates for clients, referrals, logs and files have no request key. | C |
| D1 | Failed loads are cached for 5 minutes as "no records" (about 80 places in `src/lib/db`) | C |
| B2 | A negative line price is accepted by the form, then rejected. The message names no line, and all later billing saves fail too. | R |
| B3 | Retrying a new order after a lost reply discards later edits and says "saved" (`order_group_service.py:325`) | R on the server |
| B4 | A failed exam load while creating an order reads "no prescription in the latest exam" and offers an older one (`OrderDetailPage.tsx:838, 1055`) | C |
| B5 | One failed capability check opens the old order editor, which has no conflict protection (`OrderGroupWorkspace.tsx:60`) | C |
| G4 | Any refresh failure, such as a database blip, logs staff out (`api-client.ts:204, 216`) | R |
| S1 | Saving a personal profile rewrites all clinic settings from a copy loaded at login (`SettingsPage.tsx:508`) | C |
| S2 | A failed settings load inserts a second settings row with default hours (`settings-db.ts:7-33`) | R |

### Medium

| ID | Problem | Evidence |
|---|---|---|
| E8 | A lost reply becomes a false "changed elsewhere" for exams and orders | R for exams |
| E9 | After a conflict the only way out is Reload, which erases the edits | R |
| E10 | Header edits made after a failed create are reverted on retry | R |
| E11 | Layout editor: no version check, no leave guard, and a failed load can be saved as an empty layout | C |
| C9 | Switching client during a slow save shows the first client's data on the second client's page | R |
| C10 | Ctrl+S while typing a date says "saved" without the date. Dates cannot be cleared. | R in parts |
| C11 | An empty or decimal client discount blocks the whole client save | R on the server |
| C12 | Family changes report success without checking. A refused calendar resize stays on screen. | C / R |
| B6 | A failed stock load can release the order's other reservations | C |
| B7 | Saving billing keeps charges from order changes that were then discarded | C |
| B8 | The quick payment cell can record a payment twice on older imported orders | C |
| B9 | Two workstations can get the same bag number | C |
| B10 | Opening the payment menu can hide a real conflict. Dormant: terminals are off. **Fix before enabling them.** | C |
| P1 | No request timeout. A successful empty reply shows as an error, for example when deleting a custom holiday. | R |
| S3 | Clearing a clinic, company or user field says "saved" but keeps the old value | C |
| S4 | Editing an inactive employee reactivates them | C |
| S5 | A lost reply can open two shifts | C |
| S6 | Campaign and control-center forms have no leave guard. The clinic PIN field loses typed characters. | C |

## The fix

### Rules every editor follows

1. **The form owns its session.** Record key, original, token and draft are captured when the record loads and stay with the form. The query cache is for display only. Changing client or record mounts a new form; a late reply from the old one may only update the cache.
2. **Send changes, not records.** Each save sends the changed fields with the values they had when editing began. The server compares them under a row lock. Edits to different fields merge. A conflict means two people changed the same field, and the user sees both values and chooses.
3. **Three outcomes: saved, rejected, unknown.** Rejected names the field. Unknown checks the server before allowing a retry. Every create carries a request key.
4. **A failed read is an error.** Show it with Retry, and never allow saving over a form that did not load.
5. **One leave guard** covers navigation, close, update, logout and session loss.

Rule 2 needs no version columns, so it adds no migration. Exams keep their token. On a conflict the client fetches the latest exam, reapplies non-overlapping changes and retries once.

### Phase 1: stop the losses (hotfix)

Small changes that do not wait for the shared editor.

- E0, E7, E9: keep token and original in the form; refetch on open; on conflict, reapply non-overlapping edits.
- E1, E2, E5, E6, C9: remount by client and record; new mode always creates; ignore late replies.
- E3, E4: read and write the same card key; a filled card with no target fails the save visibly.
- G1, G2: blocker support for the desktop history; ask about unsaved work before close and update.
- G3, G4: share refreshed tokens between tabs under a lock; log out only on a real 401; sign in again over the open page.
- C2: reject writes to a merged client and link to the surviving file.
- C3: keep the created client for the retry.
- B1, B2: send cleared amounts as zero; a negative amount becomes a discount line; errors name the line.
- B5: open the old order editor only on 404 or 405.
- Log rejected writes with endpoint, status and field name, never values.

Migration: none. Deploy the API before web and desktop. Older desktop versions keep their current request format, so they stay exposed until updated.

### Phase 2: shared save foundation

- One record-editor hook and one API write result, following the rules above (P1, E8, E10).
- Field-level saves for clients, appointments, referrals, medical logs, settings, company, users and exam layouts (C1, C4, C10, C11, E11, S1, S3, S4, S6).
- Request keys on all creates (C8, B3, B8, S5). Migration: one additive table for request keys and results.
- `src/lib/db` reads throw, and lists show an error with Retry (D1, B4, B6, S2).
- Billing sends only lines that belong to the saved order (B7). Bag numbers are assigned by the server (B9).
- B10 before terminals are enabled.

Migration: additive constraints for one settings row per clinic and one open shift per worker. Today's data already satisfies both. Full-record requests from older desktops remain accepted; the server logs them so we know when they can be retired.

### Phase 3: duplicate clients

- One server check on normalized name, phone and national ID across the company, used by all five create flows (C5).
- Client and appointment created together in one transaction (C3).
- Merge shows both files side by side, fills empty fields, asks about differences, records what moved and refreshes every list (C6, C7, C12).
- Review list for the 25 name matches. Staff decide; nothing merges automatically.

### Phase 4: keep it fixed

- Alert when rejected writes pass a small threshold.
- A shared test suite that every editor must pass: save after 31 minutes and after 8 hours; reopen at minute 28 and save at minute 31; reopen after another computer saved; two workstations, same and different fields; reply lost after commit; switch record during a save; failed load; double click; close, update and session loss with unsaved work; cleared fields.
- A check that blocks new code from reading save state out of the query cache or returning `[]` on error.

## Acceptance

- Each finding has a test that fails before its fix and passes after.
- The incident is replayed in the desktop app: create, wait 31 minutes, edit, save, reopen.
- Checked in Hebrew first, then English and French.
- Older desktop requests still pass the existing compatibility tests.

## Already sound

Order, invoice and stock saves commit together under a lock with a revision check. Stock cannot go below zero. Exam saves are one locked transaction. Exam create retries do not duplicate. Campaign edits and the phone calendar retry are safe.

## Not covered

Migration tools, WhatsApp, the payment provider side, Google Calendar sync internals, and trash restore after a merge.
