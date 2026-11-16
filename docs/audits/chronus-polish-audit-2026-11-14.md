# Chronus — polish audit

Date: 2026-11-14. Subject: `main` at `60fd0ac` (1.1.0 + full screen/keep on top), plus two
uncommitted files (`lib.rs`, `window_state.rs`: full screen from a maximized window).

**The question:** would an engineering manager at Apple be impressed? That person will judge
three things, roughly in this order:

1. What the app looks and feels like on first launch.
2. What the repository and the code look like when they open them.
3. How deep the engineering goes: data safety, tests, release discipline.

Earlier audits (Nov 1 to Nov 11) covered data safety and release readiness. This one keeps
those results and looks at **craft**: code readability, platform fit, visual consistency, repo
presentation and engineering hygiene.

## Verdict

**The engineering underneath is better than the presentation on top.** The save path,
recovery design, Tauri lockdown, test harnesses and release checklist would hold up in front
of a demanding reviewer. Today four things would undercut that before anyone gets to them:

1. **The main UI code reads like compiler output.** `app.js` has lines of up to 3,553
   characters, and the preference normalizer is one 2,866-character line.
2. **It's a Windows app dressed as macOS.** It has traffic-light window buttons, a "Zoom"
   button, and Windows 11 Snap Layouts are lost.
3. **The repo's front door is cluttered.** There is a stale Electron handoff, the retired
   Electron source, nine audit files at the top, no licence and no screenshots.
4. **The first run looks muted.** New users get a grey accent, so "Got it" looks disabled. The
   welcome card floats over controls, and two numbers in the sidebar disagree.

All four are fixable without touching how data is saved. The first one is mostly mechanical
(a formatter).

## Status after Step 1 (same day)

Done:
- **#1, first part:** Prettier.
- **#2:** rustfmt, in all three crates.
- **#4:** `src/`, `HANDOFF.md` and `tauri/AGENTS.md` removed, audits moved to
  `docs/audits/`, and a new README with screenshots, a data-safety section, an architecture
  diagram and a privacy note. Also a LICENSE (all rights reserved) and `CONTRIBUTING.md`.
- **#15:** CI now checks formatting and runs the Things crates' tests.
- **#18, part:** full-screen fix committed and `v1.1.0` tagged.
- **#22:** fixed.

Making the screenshots with realistic data turned up **#20** and **#21** below.

## Status after Step 2 (same day)

Done, one commit each:
- **#3:**
  - Windows caption buttons: 46 px, thin Windows 11 glyphs, Maximize / Restore Down
    following the window, and a red Close on hover. They are hidden on macOS, which draws
    its own buttons.
  - Snap Layouts: resting on Maximize opens the Windows 11 layout flyout. Windows can't
    hit-test a button drawn inside WebView2, so Chronus opens the flyout the way Win+Z does
    (`snap_layouts.rs`). It only does this when Chronus is the foreground window, on
    Windows 11, with the hover setting on. **Not yet tried with a real mouse.**
- **#5:** Blue is the default accent for new trackers; existing accents, Graphite included,
  are kept. Every primary button follows the accent, with dark text on light accents.
- **#6:** the welcome card is a centred sheet. Focus starts on Got it, Esc closes it, and
  keys don't reach the page behind it.
- **#7:** the Today tile and the unlogged-time note measure the same span, from waking (or
  8 AM) to now. The tile says where it starts ("since 7:30a").
- **#8:** on first launch the window is the smaller of 1680×980 and 90 % of the work area,
  centred.
- **#9:** Ctrl+1 to Ctrl+8 follow the sidebar order.
- **#10:** folder sync has its own dialog title, button and recovery-point label, and
  Insights says "tracked".
- **#20:** the Overview measures the "Productive" group when there is one, otherwise the
  biggest waking group. One day is never both the most and the least.
- **#21:** Weekly Review uses its sidebar icon.
- CI actions moved to v7 (Node 24).

Checked on the final tree:
- Prettier 3.9.10 and rustfmt are clean.
- Unit tests 93 / 93. These now cover the Overview focus group, the accent defaults and the
  welcome sheet's keyboard handling.
- Smoke 71 / 71, with new checks for the caption buttons and for the Today tile agreeing with
  the unlogged-time note.
- Rust 63 + 36 + 25, and clippy `-D warnings` is clean.
- Release build, then e2e `firstrun` (now also checks first-window placement) and
  `sessionend` pass.

Not run: e2e `mouse`, and a real-mouse hover over Maximize for Snap Layouts.

Still open: #11 (Things icon), #18 (stale branches), #19 (housekeeping), and Step 3 (#1 parts
2–3, #12–#14, #16, #17).

## Status after Step 3 (2026-11-15)

Done, one commit per item:
- **#3, checked:** the new e2e `snap` phase rests a pointer on Maximize through the DevTools
  protocol, so the real cursor never moves. Explorer's Snap Layouts flyout
  (`XamlExplorerHostIslandWindow`) takes the foreground, and Esc returns to Chronus. It
  passes on Windows 11 build 26200. A hand-held mouse was not used, because computer-use
  access was declined.
- **#1 part 3:** three modules moved out of `app.js` that Node tests load with `require()`:
  - `edit-engine.js`, the single path for every cell edit, including rollback when a save
    fails
  - `cell-clipboard.js`, which checks untrusted clipboard text
  - `quick-entry.js`

  The away-fill test now runs the real edit engine. The wiring tests find a function by name
  and matching braces (`tests/source.cjs`) instead of slicing the file by position.
- **#1 part 2:** ESLint 10 (recommended, `no-undef` across the shared page scope, `eqeqeq`,
  unused locals), in CI. It found:
  - a call to a `colorOf()` that doesn't exist, so the app-sense chip was always grey
  - about 25 dead variables
  - three numeric constants written with more digits than a double holds
- **#13:** `lib.rs` went from 1,757 to about 650 lines, holding start-up and wiring only. The
  74 commands live in `src/commands/{store,recovery,files,window,app,calendar,things,sync}.rs`.
- **#12:**
  - `integrity::CheckedTracker` can only be made by validation, and `Repository::save` takes
    nothing else. Unvalidated data can't be written, and a save validates once instead of
    twice. The tracker stays JSON inside, so unknown fields and key order round-trip.
  - `error::Error` (Invalid, Io, Json, Task, Message) replaces `String` as the commands'
    error type. It crosses IPC as its message, so the page is unchanged.
  - The load commands return typed structs, and a test pins their field names.
  - Not done: typed `Day` and `Category` structs. Validation deliberately mirrors the
    page's JavaScript rules, and strict serde types would change what loads.
- **#14, part:** `app.css` is split at its own banners into eight sheets, loaded in the same
  order. Joined, they are the old file byte for byte (one comment reworded).
  `readme-shots.mjs --all` captures 49 screens with a stopped clock. Before and after the
  split, the screens matched exactly, apart from 2 pixels that also differ between two runs
  of the same page. **Not done:**
  - Cascade layers: putting `base.css` in a layer changed Settings › Activities and the
    shortcuts sheet, because some base rules win on specificity today.
  - Removing `!important` and moving literal colours into tokens.
- **#16:**
  - Every Settings control is now named (`form-labels.js`). A smoke check lists unnamed
    controls; it fails without the module and passes with it.
  - The focused Timeline cell was already named through a roving `aria-label`. The finding
    above overstated this; a smoke check now covers it.
  - **High Contrast was broken worse than reported.** With forced colours the Timeline was
    blank: activity colours, swatches, chart bars and the selection all disappeared.
    `forced-colors.css` keeps activity colours (they are data), outlines the selection in
    Highlight, and marks the current page, chosen options, switches and sliders with system
    colours. Normal-mode screenshots are unchanged.
- **#17:** a failed history load is retried once. If the retry fails too, Overview, Insights,
  Month, Range, Upcoming, Notes and Weekly Review say that older days are missing and offer
  Try again.

Checked on the final tree:
- Prettier, ESLint, rustfmt and clippy `-D warnings` are clean.
- Unit tests 108 / 108 and smoke 75 / 75.
- Rust 69 (1 ignored) + 36 + 25.
- Release build, then e2e on that build:
  - `firstrun`, `sessionend` and `mouse` pass.
  - `snap` passed three times out of four. The failure happened when Chrome took the
    foreground mid-test, so the flyout had nothing to attach to. The test needs Chronus to
    stay in front.
- Screenshots of the finished tree: in normal mode they match the pre-Step-3 page, apart from
  the 2-pixel noise.

Still open: #11, #18 (stale branches), #19, cascade layers, and the rest of #14.

## Closing the remaining items (2026-11-15, later)

- **Split cells (found by the owner):** a split cell drew the primary colour under its diagonal.
  At 125 % and 150 % display scaling, the primary showed as a thin line along the secondary
  half's bottom and right edges. The diagonal now paints the cell alone. This was checked at
  100, 125 and 150 % on single cells and runs.
- **#11:** the Things panel and Settings › Accounts show a neutral checklist tile instead of
  Things' app icon. The icon files are removed, and the panel stays off for new trackers.
- **#19:**
  - `rustix` is at 1.1.6 and `gethostname` at 1, which removes the old `rustix` 0.38.
    `cargo audit` is down to 7 warnings, all in Tauri's own dependencies.
  - `install.ps1` still defaulted to the old `target-release-2.4` build. That was M2 from the
    Nov 8 audit, still open: after a normal build it could install the older exe and report
    success. It now installs `target\release`, names the file and its build time, and backs up
    every data file 1.0.3 and later added.
- **#14:**
  - `base.css` is now in a cascade layer (`layers.css`). Twenty of its rules stay unlayered
    in `base-unlayered.css`: nine won on specificity over simpler rules in later sheets, and
    eleven are hover and focus rules that did the same or must keep beating those nine.
  - With the layer in place, 13 `!important` flags in `pages.css` were unnecessary and are
    gone.
  - A new check, `npm run style-diff`, compares the computed style of every element in 82 UI
    states (28 with `:hover` forced through DevTools) between the working tree and `HEAD`. The 49 screenshots had missed most of what a
    naïve layer would have changed: the activity editor's fields, dialogs, menus and the title
    bar.
  - The first layered version passed the check without hover but broke the hover colour of
    selects, context-menu items, the picker's swatches and delete buttons. Forced hover found
    that, and the final version shows no differences in any of the 82 states.
  - The remaining `!important` flags cover states that check can't render (reduced motion,
    drag cursors, page reordering, the side panels), so they stay.
  - Literal colours were not moved into tokens.
- **#18:** the three `claude/project-thread-*` branches and `backup/chronus-main-before-2026-11-05`
  are fully merged into `main`. Deleting them on GitHub waits for the owner's go-ahead.
- **#19, disk:** `target-release-2.4` (2.1 GB), `tests/results` (336 MB of test profiles) and
  `install-backups/` (204 MB, real data) are left as they are. All are git-ignored; deleting
  or moving them is the owner's call.

## What was run

| Check | Result |
|---|---|
| `node --check` on all 43 UI scripts | all parse |
| `node --test tauri/tests/*.test.cjs` | **86 / 86 pass** |
| `node tauri/tests/ui-smoke.mjs --shots` (headless Edge, sample data, both themes, every page and Settings tab) | **69 / 69 pass**; screenshots reviewed by eye |
| `cargo test` — app library | **59 pass**, 1 ignored (needs a real Things cache) |
| `cargo test` — `things-cloud` / `things-sync` crates | **36 / 36** and **25 / 25** pass |
| `cargo clippy --all-targets --features parity-tool -D warnings` (includes the uncommitted change) | clean |
| `cargo clippy -W clippy::pedantic` | about 400 warnings, mostly missing `# Errors` docs, pass-by-value and casts. Informational |
| `cargo fmt --check` | **527 places would be reformatted** |
| `cargo audit` | 0 vulnerabilities; 8 warnings (unmaintained/unsound/yanked; `rustix` has a fix) |

These were not run here: the e2e phases against a built `Chrono.exe` (they passed on Nov 11
and only window code has changed since), a screen reader, high-DPI or small screens, and a
clean machine. The live profile in `%APPDATA%\Chrono` was not opened.

## What already impresses (keep and show off)

- **Data safety is genuinely strong.** Saves go through a temp file, fsync, rename and a
  read-back check. A damaged tracker is refused instead of overwritten, and a generation
  counter blocks stale saves. A revision id is stamped on every save and protected snapshots
  are taken before risky ones. The app survived being killed during a save at 8 different
  moments, with no damage each time (Nov 11). Few personal apps have this. It should be the
  lead of the README.
- **Tight shell.** Strict CSP, three Tauri permissions, navigation locked to the bundled page,
  `open_external` limited to https, DPAPI-encrypted sign-ins, no telemetry.
- **Real test infrastructure.** About 206 automated checks, a CDP-driven smoke test that
  visits every page in both themes, e2e phases that drive real mouse input and simulated
  Windows session end, and the installer tested through its real wizard with screenshots.
- **Release discipline.** A checklist where every row says PASS, FAIL or NOT TESTED with
  evidence, SHA-256 published, and a clean-tree build (`-RequireClean`).
- **The newest modules show the right pattern.** `first-run.js`, `save-retry.js` and
  `panels.js` are small and readable, testable through a UMD wrapper, and build DOM safely.
  Use them as the template for the rest of the UI.
- **Writing.** UI copy and comments are plain and specific. Comments explain *why*. For
  example, `window_state.rs` explains that tao's `set_size` adds a caption height to a
  frameless window.

---

## Findings

Ranked by **how early a reviewer would notice them**, not only by user impact.
**P0** = noticed in the first five minutes. **P1** = noticed during a demo. **P2** = noticed in
a code review.

### P0 — fix before showing it to anyone

#### 1. `app.js` and `core.js` are unreadable as written
- `tauri/ui/app.js`: 3,429 lines, 230 lines over 200 characters, the longest 3,553
  (line 1839 builds the whole tracker toolbar in one template literal). The shape
  `if (!x)\n    return; nextStatement(); …` (e.g. lines 1652–1656) looks like
  TypeScript/minifier output that was never reformatted.
- `tauri/ui/core.js:45` is one 2,866-character line holding the whole preferences
  normalizer, which is code that decides what survives a load.
- The code shares one global scope: 233 top-level functions and 85 top-level bindings in
  `app.js`, 63 `typeof x === 'function'` checks between modules, and 41 `<script>` tags whose
  order matters (`index.html`).
- **Consequence:** tests have to cut functions out of the source text by position, e.g.
  `app.slice(app.indexOf('async function persistPendingSave'), app.indexOf('async function saveNow'))`
  (`tests/save-retry.test.cjs:99`; also `session-end.test.cjs:48-50`, `starter-data.test.cjs:77`).
  If a function is renamed or moved, these tests break or quietly test the wrong text.
- **Fix, in this order:**
  1. Add Prettier (e.g. `printWidth: 120`) and run it once over `tauri/ui/*.js` and the CSS
     in a commit that only formats. Prove it changes no behaviour with the unit and smoke
     suites.
  2. Add ESLint (`no-undef`, `no-unused-vars`, `eqeqeq`). Add both checks to CI.
  3. Move pure logic out of `app.js` into UMD modules like `first-run.js` (normalize,
     statistics, selection, quick-entry parsing). Turn the slice-the-source tests into normal
     `require` tests.

#### 2. The Rust code isn't `rustfmt`-clean
- `cargo fmt --check`: **527** diffs. Lines run to 385 characters (`gcal.rs`), 376
  (`drive.rs`) and 307 (`lib.rs`). There is no `rustfmt.toml`.
- Unformatted Rust looks careless to a reviewer, even when the logic is good.
- **Fix:** add `rustfmt.toml` (e.g. `max_width = 120`), run `cargo fmt` once for each of the
  three crates, and add `cargo fmt --check` to CI.

#### 3. Platform identity: macOS window chrome on a Windows-only app
- The caption buttons are red/yellow/green traffic lights on the right
  (`tauri/ui/index.html:34-36`, `.wc-*` in `styles/app.css:3414-3460`). The middle one is
  titled **"Zoom"**, the macOS term. Windows calls it Maximize / Restore Down.
- The window is frameless (`decorations(false)`, `src-tauri/src/lib.rs:1097`) and nothing
  answers `WM_NCHITTEST` with `HTMAXBUTTON`. Hovering the maximize button therefore never
  shows **Windows 11 Snap Layouts**, a feature Windows users expect.
- The menu bar (File / Edit / View / Help), the title-bar toggles and the settings layout
  already read as a good Windows app. The traffic lights are the one thing that looks
  borrowed. Someone from Apple will notice this first: Apple's own Windows apps follow
  Windows conventions.
- **Fix:**
  - Use Windows caption buttons on Windows: Segoe Fluent Icons glyphs E921, E922 / E923 and
    E8BB, 46×32 px each, and a red hover on Close.
  - Answer `HTMAXBUTTON` for the maximize button's rectangle, through the window subclass
    `session_end.rs` already installs, so Snap Layouts work.
  - Keep the traffic lights only under `[data-platform="darwin"]`. The CSS already sets
    that attribute.

#### 4. The repository's front door
At the top level of the repo, a reviewer sees these:
- `HANDOFF.md` describes the **Electron** app 1.4.6 in the `chrono-app` folder (Oct 22). It
  no longer describes this project.
- `src/` holds the retired Electron app (28 files, including a 180 KB `app.js`). The README
  says the legacy history already lives in the `chronus-legacy` repo.
- `audits/` holds 9 reports plus a prompt file.
- `tauri/AGENTS.md` tells an AI tool that this is a read-only audit of `chrono-app`.
- `lib.rs` opens with "Chrono 2: the Electron main process (main.js) rebuilt on Tauri".

Also missing: a `LICENSE`, screenshots, an architecture overview, and a privacy statement
(the 1.1.0 checklist also lists the licence and privacy statement as open).

- **Fix:**
  - Remove `src/` and `HANDOFF.md` from `main`. They are already preserved in git history
    and in `chronus-legacy`.
  - Move dated audits to `docs/audits/`. Keep only the current checklist.
  - Replace `tauri/AGENTS.md` with a short `CONTRIBUTING.md`: how to build, test and format.
  - Rewrite the README as:
    - one hero screenshot (light and dark)
    - what it does, in three lines
    - a **Data safety** section (your strongest story)
    - an architecture diagram (WebView ⇄ IPC ⇄ repository/integrity ⇄ disk, with optional
      sync)
    - build and test
    - a privacy statement
  - Add a licence.

### P1 — visible polish

#### 5. New users get a grey accent, so the main call to action looks disabled
- The default preference is `accent: '#8e8e93'` (Graphite) (`tauri/ui/core.js:5`, also
  `tokens.css:204`).
- The welcome card's **Got it** uses `var(--accent)` (`app.css:11853-11864`), so on first
  launch it renders as a grey pill that looks disabled.
- The Overview empty state's **Open the Timeline** is blue. Primary buttons don't agree on
  which colour they use.
- **Fix:** make Blue `#0a84ff` the default accent for new trackers, leaving existing
  preferences alone. Give every primary action one `.button.primary` style that follows the
  accent.

#### 6. The welcome card covers controls on every page
- It is a floating panel at the bottom right that stays until dismissed, on every page.
- In Settings › General it covers the **Things** and **MacroTrack** switches. On the Timeline
  it covers the activity list's hint and the end of today's row.
- It has `role="dialog"`, but focus doesn't move to it and Esc doesn't close it.
- **Fix:** show it once as a centred sheet over the Timeline: focus on Got it, Esc closes,
  the background dims. Or show it as an inline banner above the grid that pushes the content
  down instead of covering it.

#### 7. Two numbers in the sidebar disagree
- With nothing logged at 3:10 PM, the sidebar shows "**7.0 h** unlogged today" right above
  "0.0 h logged · 0% of the **15.2 h** so far". With 1 h of sleep logged at 1 AM it shows
  "13.0 h unlogged" next to "15.2 h so far".
- The cause is two definitions of the day. The nudge counts from 8 AM or from the first
  logged cell (`tauri/ui/shell.js:373-380`). The tile counts from midnight.
- **Fix:** share one definition of the trackable part of the day between the two, and say
  which it is ("since 8 AM").

#### 8. The first window can open larger than the screen *(code read, not reproduced)*
- With no saved placement, the window is created at **1680×980** logical pixels
  (`lib.rs:1095`). It is neither centred nor clamped to the monitor's work area.
- A 1366×768 laptop, or a 1920×1080 screen at 150 % (1280×720 logical), would open it larger
  than the screen.
- **Fix:** on first launch use the smaller of 1680×980 and about 90 % of the work area, and
  centre it.

#### 9. Keyboard shortcut numbers don't follow the sidebar
- The sidebar order is Timeline 1, Month 2, Range 3, **Upcoming 6**, Overview 4, Insights 5,
  Notes 7, Weekly Review 8 (`index.html` sidebar; the shortcut sheet at `app.js:2780` needs a
  footnote to explain it).
- **Fix:** number Ctrl+1 to Ctrl+8 in the order of the sidebar.

#### 10. Small copy and label issues
- Insights header: "1.0 h **elapsed**" means hours *logged*. "Elapsed" reads as clock time.
- The folder-sync conflict dialog says "Google Drive sync" / "Use Google Drive version" (Nov 8
  M1, still open). Folder-sync saves are also tagged `reason: "drive-sync"`
  (`src-tauri/src/folder_sync.rs:132`), so the recovery list mislabels them.

#### 11. Third-party branding in the Things panel
- The panel ships Things' app icon (`ui/assets/things-icon*.png`) and closely mirrors Things'
  own Today, This Evening and Upcoming design, on top of an unofficial cloud client.
- That's fine for your own use, and it's already off for new trackers. In anything you
  *demo or distribute*, someone from Apple will see a trademark and terms-of-service risk
  immediately.
- **Fix:** keep it off by default and use a generic checklist glyph instead of their logo.
  Before a public build, decide whether the panel ships at all (open since the Nov 11
  audit).

#### 20. Overview: "productive" means a group named "Productive", which new users don't have
*Found while making the README screenshots with realistic data.*
- `analysis.js:93-95` counts an activity as productive only if its group is literally
  `'Productive'`.
- The neutral starter activities (F-12, 1.1.0) have no such group. So for every new user:
  - the Overview's Productive card always shows **0.0 h · 0%**;
  - Highlights names the **same day as both the most and the least productive**
    (`app.js` near the "Least productive day" card), both at "0.0 h productive".
- **Fix:** either give each activity a "counts as productive" switch (seeded from the old
  group name for existing trackers), or hide the Productive card and the two highlights when
  no activity counts as productive. Highlights should never name one day as both.

#### 21. Weekly Review's page icon is Upcoming's flag
- In the sidebar, Weekly Review has a calendar-with-check icon. Its page header shows the
  red flag that belongs to Upcoming (see `docs/images/weekly-review-dark.png`).
- **Fix:** use the sidebar icon in the header.

Also part of #7: with a full morning logged, the Today tile reads "**16.0 h logged**" over
"**54% of 15.8 h waking day**". The headline counts sleep and the percentage doesn't. Label
which figure is which (e.g. "8.5 h awake time logged").

### P2 — engineering depth (a code reviewer will notice)

#### 12. The tracker's IPC boundary is untyped
- 25 commands return `Res<Value>`. `repository.rs` and `integrity.rs` work on
  `serde_json::Value` throughout, and errors are `String`.
- The Things and Calendar modules already use typed structs (`ThingsView`, `CalStatus`,
  `CalendarInfo`).
- **Fix:** add `Tracker` / `Day` / `Category` structs with `#[serde(flatten)] extra: Map` so
  unknown fields still round-trip. Use a `thiserror` enum for errors. Validation then becomes
  partly the type system's job.

#### 13. `lib.rs` is a 1,508-line hub
- It holds 74 of the 79 Tauri commands.
- **Fix:** split it into `commands/{store,recovery,drive,calendar,things,window,app}.rs`. The
  modules underneath are already well separated.

#### 14. CSS has grown by appending
- One 11,880-line `app.css` with:
  - 102 `!important`
  - 104 hex and 104 `rgba()` literals outside `tokens.css`
  - selectors redefined further down (`.rail-title` ×7, `body` ×4, `.sidebar` ×4)
  - patch sections added at the end ("1.0.3: audit fixes", line 11729)
- About 37 classes are never referenced by any script or the HTML. Some of those may be built
  dynamically, so check before deleting.
- **Fix:** split the file by feature, put shared layers in order with `@layer` instead of
  `!important`, and move the literal colours into tokens.

#### 15. CI skips 61 tests and the formatters
- `.github/workflows/ci.yml` runs only `cargo test --manifest-path tauri/src-tauri/Cargo.toml --lib`.
  The **things-cloud (36) and things-sync (25) tests never run in CI**.
- CI has no rustfmt, Prettier or ESLint step.
- **Fix:** add a Cargo workspace at `tauri/` (members: `src-tauri`, `crates/*`), run
  `cargo test --workspace`, and add the format and lint checks.

#### 16. Accessibility gaps still open (F-13)
- Timeline cells (`role="gridcell"`, built in `cellV3`, `app.js:1802`) have no accessible
  name. A screen reader hears neither the time nor the activity.
- Settings switches such as `#compact-nav` (`settings-view.js:267`) aren't tied to their
  labels.
- There are **no `forced-colors` rules**. Windows High Contrast is the main accessibility
  setting on Windows. A quick look at the app with it on is worthwhile.
- **Fix:** give each cell an `aria-label` like "Sat 14 Nov, 9:30 AM, Reading". Give each
  switch `aria-labelledby` pointing at its row label. Add a `@media (forced-colors: active)`
  pass for cells, selection and focus.

#### 17. Failed history load is silent (F-09, still open)
- `loadOlderHistory()` ends in `catch { return false; }` (`app.js:322`).
- If older days fail to load, Overview, Insights and Year Wrapped show partial totals with no
  warning.
- **Fix:** retry once, then show "Older days couldn't be loaded" on pages that use them.

#### 18. Git history and branches
- **Large release commits.** "Chronus 1.0.3" touched 53 files (+4,345 / −20,037). "1.1.0"
  touched 76. Each mixes several features with fixes, so a reviewer can't follow how any one
  feature was built.
- **Unpushed and uncommitted work.** `main` is 4 commits ahead of `origin`. The full-screen fix
  (`lib.rs`, `window_state.rs`) is uncommitted; it builds and passes clippy.
- **No release tags.** The only tag is `chronus-audit-2026-11-01`. There are no
  `v1.0.x` / `v1.1.0` tags.
- **Stale branches.** Three remote branches named `claude/project-thread-*` are left over.
- **Fix:** from now on, make one commit per feature or fix. Tag `v1.1.0` on `9829135` (the
  commit the installer was built from). Commit the full-screen fix. Delete the merged
  branches.

#### 19. Housekeeping
- `cargo update -p rustix` (to 1.1.6) clears one of the eight `cargo audit` warnings.
- Disk clutter: about 13 GB in two build folders (`target` 11 GB, `target-release-2.4`
  2.1 GB) and 111 MB of old test profiles in `tauri/tests/results/`.
- `install-backups/` (204 MB) holds a copy of your real tracker and sign-in files inside the
  source tree. Git ignores it, but zipping or sharing the folder would include it. Consider
  moving it outside the repo.
- Naming (Chronus / `Chrono.exe` / `chrono-app` / `chrono_lib` / `com.chasecoyne.chrono`) is
  documented as kept for compatibility. That's fine, but say so once in an architecture note
  so it doesn't look accidental.

#### 22. Start-up depends on script timing *(fixed in Step 1)*
- `render()` builds a table of every view's render function, including
  `renderSettingsV3` from `settings-view.js`, which loads after `app.js`.
- `boot()` ran as soon as `app.js` loaded. In the app, its first `await` is an IPC round
  trip, and by then the later scripts had loaded. In a browser with saved data (the
  screenshot script), the first render threw
  `ReferenceError: renderSettingsV3 is not defined`.
- **Fixed:** `boot()` now starts on `DOMContentLoaded`, after every script has run.

### Still open from the 1.1.0 release checklist

These block a public release:
- the installer and program are not code-signed
- there is no licence
- it has not been tested on a clean machine, Windows 10, or without WebView2
- Google Drive and Calendar need the user's own OAuth client
- there is no privacy statement

---

## Suggested order

**Step 1 — presentation, no behaviour change**
1. Commit the full-screen fix. Tag `v1.1.0`. Push.
2. Run Prettier over the UI, and `cargo fmt` over all three crates, each as a commit that
   only formats. Add the fmt, lint and workspace-test steps to CI (#1, #2, #15).
3. Clean up the repo, rewrite the README with screenshots and a Data safety section, and add
   a licence (#4).

**Step 2 — visible polish**
4. Windows caption buttons and Snap Layouts (#3).
5. Default accent Blue, one primary button style, the welcome sheet (#5, #6).
6. One definition of the day's unlogged time; shortcut order; first-window sizing; copy fixes
   (#7–#10).

**Step 3 — depth**
7. Typed tracker model and error enum; split `lib.rs` (#12, #13).
8. Move logic out of `app.js` into modules with real tests (#1 part 3).
9. Split the CSS with `@layer` (#14).
10. Accessibility: cell labels, switch labels, forced colours. History-load notice (#16, #17).

**Before any public build:** code signing, clean-VM install test, privacy statement, and a
decision on the Things panel.

## Limits of this audit

- Screens were judged from headless 1440×900 screenshots with sample data, not from the
  installed app with real data.
- #8 (oversized first window) comes from reading the code and was not reproduced.
- `app.js` was searched and sampled, not read line by line.
- No screen reader, high-DPI display, small laptop or second machine was used.
