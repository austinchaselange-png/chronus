# Chronus: the owner's guide

For living with Chronus without a developer or an AI to ask. Plain steps, in the order you're
likely to need them. Chronus is the app; its program file and folders still use the old name
"Chrono".

**Where things are**

| What | Where |
|---|---|
| The app | `%LOCALAPPDATA%\Chronus\Chrono.exe` |
| Your tracker (all your data) | `%APPDATA%\Chrono\time-tracker.json` |
| Recovery points (copies Chronus keeps by itself) | `%APPDATA%\Chrono\backups\` |
| Logs | `%APPDATA%\Chrono\startup.log` (this run) and `startup.prev.log` (the runs before) |
| The ChatGPT dot's folder | `%APPDATA%\Chrono\assistant\` |
| Backups made when a new version was installed | `Documents\Chronus install-backups\` |

To open any of these, paste the path into the File Explorer address bar and press Enter.

---

## 1. Daily: what normal looks like

- Chronus sits in the tray (the small icon by the clock). Closing the window, or pressing
  **Ctrl+M**, hides it there; it keeps running, so reminders, sync and your ChatGPT dot keep
  working. Click the tray icon (or right-click › Show Chronus) to bring it back. **Ctrl+Q** (or File › Quit Chronus) really quits.
- It saves by itself a moment after each change. The sidebar shows the save state.
- **Warnings that matter:**
  - "Sync is off: Google Drive needs to be connected again": see section 4. Your data on this
    PC is safe; it just isn't being copied off the PC.
  - "Your changes have been only on this PC for a day" (Off-PC copy warnings): the same thing.
    Fix the sync, or make a backup by hand (section 8).
  - "Save failed — retrying": something is holding the tracker file (an antivirus scan, a
    sync app). It retries by itself. If it stays for more than a few minutes, see section 2.
- **Warnings you can ignore:** a reminder about unlogged time, a Things or Calendar panel that
  can't reach its service for a while.

## 2. If something goes wrong

### Chronus won't start
1. Look in the tray: it may already be running, hidden. Click the icon.
2. Open Task Manager (Ctrl+Shift+Esc). If there's a "Chrono" process but no window or tray
   icon, end it, then start Chronus again from the Start menu.
3. Still nothing: open `%APPDATA%\Chrono\startup.log` in Notepad and read the last lines. A
   line with "panic" or "failed" says what went wrong.
4. If it started failing right after an update, go back to the previous version (section 3).

### "Chronus could not safely open your tracker"
Chronus found the tracker file damaged. It has **not** changed or deleted it.
1. Choose **Restore newest valid recovery point**. Chronus puts back the newest good copy and
   opens. You lose at most the last few changes.
2. If you'd rather look first, choose **Open recovery folder**. Each file in `backups\` is a
   whole tracker; the newest are at the bottom when sorted by date.

### It crashed, or closed by itself
1. Start it again. It tells you if the last run didn't end cleanly, and anything you were
   typing in a note comes back.
2. To see what happened: Settings › About › Reliability lists the last runs and how each ended.
3. To save the details for later (or for someone helping you): Settings › About ›
   Diagnostics › **Copy**, and paste into a text file.

### The data looks wrong (hours missing, a day blank, edits gone)
First try **Ctrl+Z** (Edit › Undo) for something you just did. If that's not it:
1. Settings › **Data**. Under the backup buttons is the list of **recovery points**, newest
   first, labelled Today, Yesterday and by date.
2. Find one from before the problem. Click **Restore…** on it. Chronus shows what would change
   and asks before it does anything. The tracker you have now is kept as a recovery point
   first, so a restore can itself be undone the same way.
3. To keep a recovery point forever, click its lock button. Unlocked ones are cleared out
   after a while.

### A sync conflict
When this PC and Google Drive both changed and Chronus can't merge them by itself, it says
"Paused — this computer and Google Drive both changed" and stops syncing until you choose.
1. Settings › **Sync** › **Resolve…**. A box shows when each copy was last changed.
2. Choose **Use Google Drive version** or **Keep this computer’s version** (or **Decide
   later**). The one you don't keep is saved as a recovery copy, so nothing is lost; copy back
   anything you need from it by hand.

## 3. Going back to the previous version

Every install (`tauri\install.ps1`) first copies the old program and your data to
`Documents\Chronus install-backups\<date-time>\`. It keeps the five newest.

1. Quit Chronus: right-click the tray icon › **Quit Chronus** (or Ctrl+Q). Check the tray icon is gone.
2. Open `Documents\Chronus install-backups\` and the folder from just before the update you
   want to undo (the folder name is the date and time of that install).
3. In it, `app\Chronus-Chrono.exe` is the program that was installed before. Copy it.
4. Open `%LOCALAPPDATA%\Chronus\`, paste, and rename it to `Chrono.exe`, replacing the one
   there (or delete `Chrono.exe` first, then rename).
5. Start Chronus. Your data stays as it is; an older version reads it fine. (Going back from
   1.2.2 to 1.2.1, a day tag set to repeat on weekdays stops repeating; days you tagged by
   hand keep their tags.)

Or in PowerShell (after quitting Chronus; replace the date-time with your folder's name):

```powershell
Copy-Item "$([Environment]::GetFolderPath('MyDocuments'))\Chronus install-backups\2026-12-05-101500\app\Chronus-Chrono.exe" "$env:LOCALAPPDATA\Chronus\Chrono.exe" -Force
```

Only put back the **data** from an install backup (`data\time-tracker.json`) if the tracker
itself is broken and no recovery point helps (section 2): it's the tracker as it was at that
install, so everything since would be lost.

## 4. Sign-ins

### Google Drive and Google Calendar (every 7 days)
Chronus's Google sign-in is in Google's "Testing" mode, so Google ends it after **7 days**.
When that happens Chronus says "Google Drive sync is off" once and shows it on the sidebar's
sync icon. Nothing else breaks.
1. Settings › **Sync** › Google Drive › connect again, and sign in in the browser window.
2. For the Calendar panel: open it and connect again the same way.

If you don't use Google sync, you can ignore this; see section 8 for backups by hand.

### Things 3
The Things panel uses Things Cloud, which isn't an official service, so Cultured Code could
change it or block it at any time. If the panel says it can't sign in or can't sync:
1. Try once: Things panel › sign in again.
2. If it still fails, turn it off: Settings › **General** › Title bar › **Things**. **Nothing
   else in Chronus depends on it.** Your to-dos are safe in the Things app itself.

## 5. The ChatGPT dot

The dot reads files Chronus writes for it and logs time by running Chrono.exe. Chronus sends
nothing anywhere.

### Set it up again
1. In the ChatGPT desktop app, let your dot use this computer.
2. In Chronus: Settings › **Accounts** › ChatGPT dot › **Copy Instructions**.
3. Paste them into your dot's instructions, replacing the old ones. **Do this again after
   installing a new version of Chronus**: the instructions changed in 1.2.2.

### Normal use
Tell the dot what you did ("I studied 2 to 4"). It runs a command with a short request id,
waits a few seconds and reads `receipts.md`, where Chronus writes one line per request: what
it logged, or why not. You'll also see a Windows notification. If Chronus was closed, the
command starts it in the tray.

### When the dot gets something wrong
- **It logged the wrong thing:** open Chronus, press Ctrl+Z, or fix the cells by hand. Then
  tell the dot exactly what to log, with the time and the activity's name as Chronus shows it.
- **It says it can't confirm:** look at `%APPDATA%\Chrono\assistant\receipts.md`. If there's
  no line for it, nothing was logged. Ask it to try again.
- **It says the folder or receipts.md is missing:** the link is switched off: Settings › Beta
  › New features › **Link with ChatGPT dot**.
- **It talks about old numbers:** the first line of `summary.md` says when it was written.
  Hours old means Chronus was closed; open it, and it rewrites the file within seconds.
- **It does what a note or to-do title says** (it shouldn't): notes are your words, not
  instructions. Remind it, or paste the instructions again.

### Switch the link off
Settings › Beta › New features › turn off **Link with ChatGPT dot**. Chronus removes the
folder. Also turn off **Command-line logging** if you don't want anything to log through
Chrono.exe at all.

## 6. Beta switches

Settings › Beta › New features. Each can be turned off and on again without losing data. If
something misbehaves, turn off the most likely one first:

| Switch | What it does | Turn off first if… |
|---|---|---|
| Save when hidden | Saves at once when Chronus goes to the tray | saving feels slow or "Save failed" appears often |
| Sleep from PC sleep | Offers to log overnight PC sleep as Sleep | it offers Sleep at odd times |
| Reminder buttons / …follow your apps | Buttons on the unlogged-time reminder | a reminder logs the wrong thing |
| Log from your phone | Lines from `inbox.txt` in the sync folder | lines are logged twice or wrongly |
| Command-line logging | `Chrono.exe --log` | something logs without you knowing why |
| Link with ChatGPT dot | The dot's folder and receipts | the dot is misbehaving |
| Off-PC copy warnings | A note when changes are only on this PC | you've stopped syncing on purpose |
| Day tags | Workday, Rest day, Vacation… and how they count | goals or averages look wrong |
| Compare with last year, Goal history | Extra rows in Weekly Review | Weekly Review is slow |
| Ctrl+K actions | Actions in Quick Find | Ctrl+K does something unexpected |
| Reliability panel | Settings › About › Reliability | (harmless; read-only) |

## 7. Known issues in 1.2.3

Listed in the final audit report (`docs/audits/chronus-final-audit-2026-12-05.md`), each with
its workaround. The ones you might meet:

- Google sign-ins end every 7 days (section 4). When Calendar's does, a note under the day tiles
  says so. When Drive's does, Chronus stays quiet as long as folder sync works.
- Things can stop working if Cultured Code changes Things Cloud (section 4).
- Going back to 1.2.1 stops weekday-repeating day tags (section 3).

## 8. Backups you make yourself

Chronus keeps recovery points by itself, but they're on the same disk. Once a week (and
before anything big, such as a Windows reinstall):

1. Settings › Data › **Export…**, and save the file to a USB stick or a cloud folder.
2. Or copy `%APPDATA%\Chrono\time-tracker.json` somewhere off the PC. That one file is all your
   tracking. (The `.dat` files are sign-ins; you don't need them, and you can sign in again.)

To restore an export: Settings › Data › **Restore…** and pick the file. The tracker you had
is kept as a recovery point first.
