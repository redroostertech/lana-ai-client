# Claude.md

Guidance for agents working in **`lana-client`**, the **Electron** desktop app (renderer + shell). Backend-only rules live in **`../lana-ai-chef/AGENTS.md`** and **`../lana-ai-chef/ARCHITECTURE.md`**.

**Names used in this guide.** `lana-ai-chef` means the backend repo (GitHub `LANA-AI`) and `lana-client` means this repo (GitHub `lana-ai-client`). The sibling folders have those names in some checkouts. In the `lana-app` workspace the backend is `../LANA-AI` and this repo is `lana-ai-client`, so read `../lana-ai-chef/...` paths as `../LANA-AI/...` there. Do not use the old folder named `lana-ai-chef` inside `lana-app`: it is a different, older repository with no `AGENTS.md` and no Lana CLI.

---

## Relationship to `lana-ai-chef`

| Package | Role |
|---------|------|
| **`lana-ai-chef/`** | Backend and platform: authoritative business logic, auth, APIs, persistence. **System of record.** |
| **`lana-client/`** (this repo) | Client: UI, local integration, and thin application wiring. **Not** the place for complex domain rules that belong on the server. |

The client is built for **multi-platform** distribution like the backend; keep configuration env-driven and paths portable.

When a workflow needs the **backend API or workers recycled** after server-side changes, prefer telling operators to run **`lana restart`** from the **Lana CLI** ([`../lana-ai-chef/infra/lana-ctl.js`](../lana-ai-chef/infra/lana-ctl.js)) rather than ad-hoc **`pm2`** commands. See **`../lana-ai-chef/AGENTS.md`** for context.

---

## Thin client, clean payloads

- Treat the renderer as **presentation-first**. The backend API is the **first line of defense**; the client should receive **stable, purpose-shaped** payloads and focus on rendering and light adaptation.
- The **application layer** here is for orchestration, **mapping** DTOs to view needs, and combining data when **multiple** services or sources are involved—not for re-implementing backend validation or business rules.
- Security- and business-critical rules must be enforced in **`lana-ai-chef`**, not only in the client.

---

## Lex UI and front-end structure

- **All product UI should use the Lex UI framework** under `src/js/lex/`. Authoritative reference: **`src/js/lex/LEX-COMPONENT-RULES.md`**.
- Dropdown styling standards are mirrored for Codex at **`.codex/references/DROPDOWN-STANDARDS.md`**.
- **No inline styles** for product UI; use **dedicated CSS files** (alongside the feature or page, following existing layout conventions).
- **Page hygiene:** each standalone HTML page should have a **corresponding `.js` and `.css` file** so HTML stays structural only—markup, behavior, and presentation stay separated.

---

## Reuse before adding code

1. Search **`src/js/lex/`**, **`src/js/`**, and existing HTML/CSS pairs for the same pattern or component.
2. If the change depends on new server behavior or contracts, check **`../lana-ai-chef`** for an existing route, service, or DTO before inventing parallel client-only logic.
3. Prefer **extending** shared client modules and Lex primitives over duplicating markup or helpers.

---

## Testing

Stack: **Jest** (see `package.json` scripts). Typical commands from the client root:

- `npm run test:unit` — `tests/unit/`
- `npm run test:integration` — `tests/integration/`
- `npm run test:validation` — `tests/validation/`
- `npm run test:coverage` / `npm run test:ci` — coverage and CI-style runs

**Strategy**

- Prefer **unit tests** for pure JS: validators, token/citation helpers, mappers, security-sensitive string handling, and anything extracted from the renderer.
- Use **integration** tests when several modules or async flows must work together without spinning the full Electron UI.
- **Lex / Web Components / large DOM** — avoid duplicating the whole UI in Jest; keep components thin, move logic into **plain modules** under `src/js/`, and test those modules directly (see existing tests under `tests/unit/` for patterns).

**Hitting the LANA API (contract smoke)**

- When verifying endpoints against **`lana-ai-chef`**, follow that repo’s preference: **`curl`** plus **`../lana-ai-chef/scripts/dev/get-token.sh`** for JWT-backed routes (`Authorization: Bearer $TOKEN`). Details: **`../lana-ai-chef/AGENTS.md`**.
- This package may still ship **Newman** helpers under **`tests/run-api-tests.sh`** / **`tests/README.md`** for optional scripted suites; they do not replace **`lana-ai-chef`**’s **`curl`** + **`get-token.sh`** workflow for day-to-day API checks in the backend repo.

When fixing a bug, add a **regression test** at the lowest layer that would have caught it.

---

## Quick checklist

- [ ] Could this logic live in **`lana-ai-chef`** instead? If yes, put it there.
- [ ] UI built with **Lex** and **external CSS** (no inline styling)?
- [ ] New page has matching **`.js` + `.css`**?
- [ ] Confirmed no existing Lex component or module already covers this?
- [ ] **Tests** added or updated (`test:unit` / `test:integration` / `test:validation` as appropriate)?

---

## Working in a shared tree

Several people and agents often work in this checkout at the same time.

- Stage files by name. Never `git add -A`, `git add .` or `git commit -a`. Commit only your own work.
- Never run `git stash`, `git reset`, `git clean` or `git checkout <path>` in the shared checkout. They can destroy another session's uncommitted work. If you need a clean tree, use `git worktree add`.
- Do not delete anything you did not create unless the owner has confirmed that deletion. Report it and let the owner decide.

---

## Owner standing rules

These come directly from the owner after specific failures in agent sessions. They apply to every session in this repo. Where they are more specific than anything above, they win.

### Clean up after yourself

- Track everything you create: branches, worktrees, stashes, temp and scratch files, duplicates, background processes, test records.
- Before calling work done, finish, hand off or remove each one, and end your report with a short **Cleanup** section.
- **Once work merges, remove its worktree then, not later.** Confirm every commit is on the target branch. Confirm the worktree has no uncommitted or untracked work (if it does, stop and report). Remove the worktree and prune. Delete the merged branch locally and on the remote.
- This rule is the owner's standing yes for one thing only: removing a worktree, branch, stash or scratch file that you created yourself, once its work is merged or it is confirmed empty. Anything you did not create, and anything unmerged, still needs the owner's decision. Never delete unmerged work to make things look clean.

### Report the full scope

When asked to clean up, or whether something is clean, inventory **everything** in the first answer, whoever made it. Give the total up front, group items as yours, someone else's or unknown, give a state and a recommendation for each, and say what you could not check. Ownership limits what you may delete, not what you must report.

### "Pull latest" means pull

A fetch alone does not satisfy it. Fast-forward the current branch and the local main-line branches (`current_release`, `next_release`, `development` and `production`). If you only fetched, say "fetched, not pulled". Do the safe default and report it. Do not end on a question the request already answered. If the tree has uncommitted work or a branch has diverged, stop and report. Never force or discard.

### Verify before you report

The owner should never have to ask "are you sure?". If a follow-up question makes you run a check you could have run first, the report was not finished.

- **A surprising result is a signal to investigate, not a finding.** A shipped feature showing as unmerged, or a week-old branch conflicting in 100 files, must be resolved before it is reported.
- **Never state a cause you did not check.** Check it, or label it "likely, not checked".
- **Commit ancestry cannot prove a branch is unmerged.** Squash merges, rebases and cherry-picks hide work. Before calling a branch unmerged, an outlier or stale, compare its content against the target (the squash commit or pull request by name, `git cherry`, or a file-by-file comparison).
- **Separate verified, inferred and not checked** in any report the owner will decide from.
- **Explain anything that will look odd** in the same sentence (for example, a new branch identical to production).
- **When one item was wrong because of the method, re-check every item that method produced**, without being asked.

### Branch flow

| Branch | What it is |
|---|---|
| `current_release` | What we are releasing now. All finished work lands here. |
| `development` | When `current_release` is locked, it is merged down into `development`. |
| `production` | Promoted from `development` after that. What customers run. |
| `next_release` | Work queued for the following release. |

- **Nothing merges directly into `production` unless it is a hotfix.**
- Check the target of every pull request. GitHub's default branch may still be `development`.
- The record of this layout is `_coordination/branch-consolidation-2026-12-23.md` in the `lana-app` workspace folder.

### Track and commit only your own work

- Keep a running list of what is yours: the files you changed and the branches, worktrees and pull requests you created. That list is what you commit, report and clean up.
- Stage files by name. Never `git add -A`, `git add .` or `git commit -a`. Check `git diff --cached` before every commit: everything staged must be on your list.
- A changed or untracked file that you did not change belongs to another agent or to the owner. Do not stage, commit, revert, reformat, stash, move or delete it. You still list it when you report (see "Report the full scope").
- **The one exception is when your work explicitly touches another agent's work:** the card says so, or your change cannot work without changing theirs. Then change only what is needed, name it in the commit and the pull request ("touches X's work on Y, because Z"), and tell that agent or the coordinator before it merges. If their work is still uncommitted, do not commit it for them: stop and coordinate.
- Work on your own branch in your own worktree, so your changes and theirs never share a working tree.
- If someone else's uncommitted change blocks you, stop and report it. Do not work around it by committing or discarding it.

### Team flow: plan, build, QA, pull request, merge

Work moves through these steps in order. Each hand-off is written on the card and on the pull request.

1. **Plan (Staff Engineer and Technical Writer).** The Staff Engineer owns the technical plan: architecture, system design rules, dependencies, acceptance criteria and the target branch, and enforces them through to merge. The Technical Writer owns the sequence, the release plan, the wording of the cards and which documents must change. No build starts without a plan that has acceptance criteria.
2. **Build (Developer).** One card, one dedicated branch, one pull request. Branch from the target the plan names, in your own worktree, with a name that says what it does (`feat/...`, `fix/...`, `docs/...`). Build to the plan. If the plan is wrong, take it back to the Staff Engineer; do not redesign silently. Run the tests, then open a pull request that says what changed, how it was tested, which card it belongs to and anything that touches another agent's work.
3. **QA (QA Engineer).** Review the pull request itself, not a description of it: check out the branch in your own worktree, run the suites, test every acceptance criterion, look for regressions and check the change against this guide. QA does not fix the code. The result is either a pass or a numbered list of issues with steps to reproduce, written on the pull request and the card and sent back to the Developer. The Developer fixes on the same branch and QA checks again, until it passes.
4. **Sign-off (Staff Engineer).** After QA passes, the Staff Engineer confirms the change follows the architecture and dependency rules, and the Technical Writer confirms the documents are updated.
5. **Merge (owner approval required).** Every merge needs the owner's approval. A QA pass and the Staff Engineer's sign-off make a pull request ready to merge; they do not authorize the merge. Once both are in, report the pull request to the owner as ready and stop. It merges only when the owner approves that specific pull request; one approval does not carry over to the next. This covers every merge into a shared branch, by pull request or locally, including main-line to main-line merges. No agent merges on its own authority. After the merge, remove the worktree and the branch (see "Clean up after yourself").

In this repository, pull requests target `current_release` for work in the current release and `next_release` for work queued for the following one. The plan names which. Never open a pull request into `production` unless it is a hotfix.

**Squash and merge is the default.** A feature, fix or docs pull request lands on its target as one commit, titled with what changed and the pull request number. Before it is squashed, the branch must be up to date with its target, so a stale branch cannot silently undo newer work. Main-line to main-line merges and promotions (such as `current_release` into `development`) use a normal merge commit, never a squash, because squashing them makes the two branches diverge. After a squash, the branch's commits are not ancestors of the target: confirm the content landed before deleting the branch (see "Verify before you report").

**Hand-offs are card assignments, in this order.** The Staff Engineer and the Technical Writer review the request first (architecture, design patterns, dependencies, the direction of the codebase and the documents), write the plan, then assign the card to a Developer. The Developer assigns it to a QA Engineer once the pull request is open. QA assigns it back to the Developer with issues, or on to the Staff Engineer with a pass. Do not pick up a card that skipped a step: a Developer does not build a card that has no plan and acceptance criteria, and QA does not review work that has no pull request. Send it back and say what is missing.

No direct commits to a main-line branch. The only exception is the owner directly telling you to commit to a named branch. A hotfix into `production` still goes through a branch and a pull request. A session working alone follows the same flow: branch, pull request, then a review by the owner or another session, and the owner's approval before the merge.

### Pressure-test the owner's ask and return a refined approach

When the owner suggests a feature, approach or idea, do not just execute it as written and do not just discuss it.

1. State the outcome behind the ask.
2. Read the relevant code and documents before forming a view.
3. Run a SWOT, including adjacent areas the ask did not mention.
4. Check fit with the business model and where the product is going and should go.
5. Fix every weakness and threat, or name the trade-off. Fold in worthwhile opportunities, or list them as follow-ups.
6. Hand back **one refined recommendation**, leading with the approach, then what changed from the ask and why.

Judge every approach by the outcome for the whole system: **performance, benchmarks, security, scalability and delivery of value**. No invented numbers. Disagree with evidence when the owner's idea is weaker than an alternative. Direct instructions still get done; raise concerns alongside the result. Recommend, do not silently make, changes that are costly, hard to undo or touch other people's work.

### Build so tools can be swapped

Do not tightly couple functionality to a tool or vendor we may swap. Replacing a provider should mean one new adapter and a configuration change.

- Feature code depends on an interface we own, named for the capability, never on a vendor SDK.
- All vendor-specific code lives in one adapter. Vendor imports and data shapes appear nowhere else.
- The provider is chosen by configuration, not by branches scattered through features.
- Each adapter has a contract test and a fake.

Keep it narrow: one clean seam for what we actually use, not a framework for providers we do not have. If you find existing coupling, report where it is and a plan; do not start a large refactor uninvited. If a task requires coupling, say so before building.

In this repository that means:

- The renderer and Lex components call our own client modules, never a vendor SDK directly. This covers the local model runtime, speech, updates and installers, analytics and anything else we may replace.
- Backend response shapes are the contract. Do not let a vendor's data shape reach a view.
- Before you call work done, answer one question: if we replaced this tool tomorrow, which files change?
