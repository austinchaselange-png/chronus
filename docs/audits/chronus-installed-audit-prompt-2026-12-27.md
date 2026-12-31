# Prompt: audit of the installed Chronus (2026-12-27)

You are the release reviewer for Chronus, a Windows time tracker (Tauri 2, Rust backend, plain-JS
page) that one person relies on every day. Seventeen audits have covered the repository. None has
covered **the copy that is installed**. Audit that copy, then say what to improve and build next.

## Target

- Installed: `%LOCALAPPDATA%\Chronus\Chrono.exe`, SHA-256 `11ce07e5…f93d1`, 1.2.2, built 2026-12-14.
- Its source: `Documents\Codex\2026-12-14\new-chat-5\work\Chronus-Beta` (call it **BETA**). It has no
  git history. Establish whether the exe was built from it before relying on it.
- Repository: `Downloads\projects\chronus`, branch `chronus-1.2` at `b4a63e9` (call it **REPO**).
- Field data (read only): `%APPDATA%\Chrono`, its logs, backups, sync state and `assistant` folder.

## Rules

1. Read-only for the app, its data, both source trees, accounts and the sync folder. Never stop,
   restart or send a command to the running copy. New files go only in `docs/audits/` or a scratch folder.
2. Every finding needs evidence, labelled: **Reproduced** (ran it), **Field** (the app's own files show
   it), or **Code** (exact `file:line`, plus a check that nothing else handles it). No evidence, no finding.
3. Try to disprove each finding before keeping it. List what was disproved.
4. Known issues from `chronus-final-audit-2026-12-05.md` are not new findings. Re-check them against
   BETA and say: still there, fixed, or worse in practice than rated.
5. Quote no private content (notes, to-do titles, emails, tokens). Counts and shapes are enough.
6. The disk is about 98% full. Check free space before any build and don't start one that needs
   more than a third of it. Say what could not be tested.

## Work

**A. Provenance and recoverability.** Can this exact exe be rebuilt? What exists only on this disk?
What would a reinstall, the updater, `install.ps1` or a disk clean-up lose or silently undo? Signing,
version reporting, uninstall entry, leftovers.

**B. The redesign delta.** Read every changed line between REPO and BETA. It never went through an
audit. State, persistence, keyboard, focus, small windows, High Contrast, theme, listeners.

**C. Field reliability.** Parse every log line and backup: crashes, unclean exits, failed syncs, disk
full, gaps between edit and backup, start-up time, memory. Does the app tell the owner when it matters?

**D. Data.** Validate the live tracker against the app's own rules, and independently: gaps,
duplicates, wrong lengths, unknown activities, orphaned tags or notes, dates out of order. Compare
live, sync copy and newest recovery point. Prove a recovery point can be loaded.

**E. Correctness.** Recompute totals independently from the raw tracker and compare them with what the
app reports in `summary.md`. Run the date logic across 2026-12-31 to 2027-01-01 (days away) and
2027-03-14 on BETA's code, not REPO's.

**F. Data safety and sync code.** Save path, crash points, three-way merge, folder sync against a
cloud-streamed drive, disk full at each write, encryption.

**G. Security and privacy.** IPC surface, CSP, HTML built from user or remote text, secrets at rest,
file permissions, what the assistant folder and sync copy expose, command-line input, current
advisories for every lockfile.

**H. Performance and upkeep.** Start-up, save cost as history grows, timers, file growth, module size,
dead code, test coverage of risky paths.

**I. Tests.** Run the unit, page, lint and Rust suites that fit on the disk, against BETA. Compare with REPO.

**J. Product.** Use the owner's real usage pattern (which features are on, how entries get logged,
how complete days are) to decide what is worth building. Reject ideas the data doesn't support.

## Output

`docs/audits/chronus-installed-audit-2026-12-27.md`:

1. Verdict in three sentences, and the first three things to do.
2. Findings by severity: ID, evidence label, what happens to the owner, where, fix, effort (S/M/L).
3. Known issues re-checked.
4. Improvements to what exists, ranked by value over effort.
5. New features, each with the usage evidence for it, a sketch of how it fits the code, and its cost.
   Include a short "don't build" list.
6. What passed, what was disproved, what wasn't tested and why.

Severity: Critical = can lose data or stops the app · High = wrong numbers, a broken feature, or a
likely loss of work · Medium = visibly wrong or costly later · Low = polish.
