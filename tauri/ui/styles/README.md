# Styles

`index.html` loads these in order. Each sheet refines the ones before it, so the order
matters: a later rule wins over an earlier one of the same specificity.

| Sheet | What it holds |
|---|---|
| `tokens.css` | Every colour, size and radius, light and dark. Change colours here. |
| `layers.css` | Puts `base.css` in the `base` cascade layer |
| `base.css` | Base elements, controls, the Timeline grid, the activity pane, popovers, dialogs, pages, Settings |
| `base-unlayered.css` | 20 rules from `base.css` that stay outside the layer (see below) |
| `shell.css` | The 1.1 window shell: source-list sidebar, title bar, caption buttons, sidebar tiles |
| `calendar-panel.css` | Google Calendar side panel (`cal-` classes) |
| `polish.css` | The 2.1 polish pass over the shared look |
| `things-panel.css` | Things side panel (`th-` classes) |
| `pages.css` | Overview, Insights, Month and Range, Weekly Review, and later page fixes |
| `settings.css` | Settings layout |
| `macrotrack-panel.css` | MacroTrack side panel (`mt-` classes) |
| `forced-colors.css` | Windows High Contrast: keeps activity colours, marks state with Highlight |

These were one 13,842-line `app.css`, split at its own section banners without changing a
rule. `node tauri/tests/readme-shots.mjs --all --out <dir>` captures every page, Settings
tab and panel in both themes plus High Contrast; run it before and after a CSS change and
compare the folders to see exactly what moved.

## Cascade layers

`base.css` sits in the `base` layer, so any rule in a later sheet beats it whatever its
specificity. Twenty of its rules stay unlayered in `base-unlayered.css`, right after the layer,
so nothing changed on screen: nine won on specificity over a simpler rule in a later sheet,
and eleven are hover and focus rules (menus, selects, the picker, delete buttons) that did the
same or have to keep beating those nine.

With the base layer in place, 13 `!important` flags in `pages.css` (Overview, Insights and
Weekly Review layout) turned out to be unnecessary and are gone. The rest stay,
for one of two reasons:
- They cover states the checks below don't render: reduced motion, tiny zoom, the cursor while
  filling or resizing, dragging pages in the sidebar, the calendar's blocks on the Timeline
  and the side panels (which need a signed-in account).
- Or the comparison showed that they are still needed.

## Checking a CSS change

Two checks, run before and after a change:

- `node tauri/tests/readme-shots.mjs --all --out <dir>`: 49 screenshots (every page,
  Settings tab and panel, both themes, High Contrast) with the clock stopped. Compare the
  folders file by file.
- `npm run style-diff`: a computed-style comparison of 82 UI states (menus, pickers, dialogs,
  the note editor, and 28 of them with `:hover` forced) between this tree and `HEAD`, element
  by element; `--explain`
  names the rules behind each change. The layer and the `!important` clean-up were made with
  it and show no differences.
