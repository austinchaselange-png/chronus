//! Settings › About › Reliability (1.2.1): how the last runs ended and how syncing went, read
//! from Chronus's own startup.log and startup.prev.log. Nothing new is recorded for it: the
//! logs already say when Chronus started, how it ended (quit, update, a shutdown the page
//! answered or didn't) and every sync failure.

use serde_json::{json, Value};

const SHUTDOWN_SAVED: &str = "exit: clean (windows session ending)";
const UPDATE: &str = "exit: clean (installing an update)";

/// `log` lines as (timestamp, message); lines without a timestamp are skipped.
fn lines(text: &str) -> impl Iterator<Item = (&str, &str)> {
    text.lines().filter_map(|line| {
        let (at, message) = line.split_once(' ')?;
        (at.len() >= 20 && at.as_bytes()[4] == b'-' && at.ends_with('Z')).then_some((at, message.trim()))
    })
}

/// The last `limit` runs, newest first: when each started, its version, how it ended, and for a
/// shutdown the page's own steps. `prev` is startup.prev.log, `current` startup.log (this run).
pub fn summary(prev: &str, current: &str, now: &str, limit: usize) -> Value {
    struct Run {
        started: String,
        version: String,
        ended: Option<String>,
        how: &'static str,
        steps: Vec<String>,
        real: bool,
    }
    let mut runs: Vec<Run> = Vec::new();
    let (mut drive_failed, mut folder_failed, mut drive_ok) = (0, 0, 0);
    let week_ago =
        crate::time::parse_rfc3339(now).map(|t| crate::time::iso_ms(t - crate::time::days(7))).unwrap_or_default();
    for (at, message) in lines(prev).chain(lines(current)) {
        if let Some(rest) = message.strip_prefix("launch pid=") {
            let version = rest.split_whitespace().find_map(|w| w.strip_prefix("chrono=")).unwrap_or("?").to_string();
            runs.push(Run { started: at.into(), version, ended: None, how: "unknown", steps: vec![], real: false });
            continue;
        }
        if at >= week_ago.as_str() {
            if message.starts_with("drive sync failed") {
                drive_failed += 1;
            } else if message.starts_with("folder sync failed") {
                folder_failed += 1;
            } else if message.starts_with("drive sync: ") && !message.starts_with("drive sync: off") {
                drive_ok += 1;
            }
        }
        if message == "instance lock acquired" {
            // The copy launched just before it is the one that runs.
            if let Some(run) = runs.last_mut() {
                run.real = true;
            }
            continue;
        }
        // Everything else belongs to the copy that's running: the last one that got the lock. A
        // launch line since then was a second copy that logs nothing more (opening the shortcut
        // while Chronus is in the tray, or `--quit` handing over), and the running copy's own
        // ending must not go to it: that made a run that quit look like a crash (audit
        // 2026-12-03, E-05).
        let Some(run) = runs.iter_mut().rev().find(|r| r.real) else { continue };
        if message.starts_with("page: session end:")
            || message.starts_with("session end:")
            || message.starts_with("windows session ending:")
        {
            run.steps.push(message.to_string());
        } else if message == UPDATE {
            (run.how, run.ended) = ("update", Some(at.into()));
        } else if message == SHUTDOWN_SAVED {
            (run.how, run.ended) = ("shutdown-saved", Some(at.into()));
        } else if message == crate::session_end::SESSION_END_UNANSWERED {
            (run.how, run.ended) = ("shutdown-unanswered", Some(at.into()));
        } else if message.starts_with(crate::CLEAN_EXIT) && run.how == "unknown" {
            (run.how, run.ended) = ("quit", Some(at.into()));
        }
    }
    let real: Vec<&Run> = runs.iter().filter(|r| r.real).collect();
    let count = real.len();
    let out: Vec<Value> = real
        .into_iter()
        .enumerate()
        .map(|(i, r)| {
            // The last run is this one, still going; any other without an ending crashed or lost power.
            let how = if r.how == "unknown" {
                if i + 1 == count {
                    "running"
                } else {
                    "crash"
                }
            } else {
                r.how
            };
            json!({ "started": r.started, "ended": r.ended, "version": r.version, "how": how, "steps": r.steps })
        })
        .rev()
        .take(limit)
        .collect();
    json!({ "runs": out, "week": { "driveFailed": drive_failed, "driveOk": drive_ok, "folderFailed": folder_failed } })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_how_each_run_ended_from_the_logs() {
        let prev = "\
2026-11-29T08:00:00.000Z launch pid=1 chrono=1.1.3 commit=x argv=[]
2026-11-29T08:00:00.100Z instance lock acquired
2026-11-29T09:00:00.000Z folder sync failed: The sync folder G:\\My Drive\\Chronus isn't available.
2026-11-29T20:00:00.000Z exit: clean
2026-11-30T07:00:00.000Z launch pid=2 chrono=1.1.3 commit=x argv=[]
2026-11-30T07:00:00.100Z instance lock acquired
2026-11-30T19:54:29.541Z windows session ending: asking the page to save
2026-11-30T19:54:34.132Z windows session ending: page did not answer after 4509 ms
2026-11-30T19:54:34.132Z exit: windows ended the session before the page finished saving
2026-12-01T07:00:00.000Z launch pid=3 chrono=1.2.1 commit=x argv=[]
2026-12-01T07:00:00.100Z instance lock acquired
2026-12-01T18:00:00.000Z windows session ending: asking the page to save
2026-12-01T18:00:00.050Z page: session end: asked after 0 ms
2026-12-01T18:00:00.300Z session end: the page's final save is on disk
2026-12-01T18:00:00.310Z windows session ending: page answered after 300 ms
2026-12-01T18:00:00.310Z exit: clean (windows session ending)
2026-12-02T07:00:00.000Z launch pid=4 chrono=1.2.1 commit=x argv=[]
2026-12-02T07:00:00.000Z launch pid=5 chrono=1.2.1 commit=x argv=[--quit]
";
        let current = "2026-12-02T08:00:00.000Z launch pid=6 chrono=1.2.1 commit=x argv=[]\n2026-12-02T08:00:00.100Z instance lock acquired\n2026-12-02T09:00:00.000Z drive sync: pushed (300 ms)\n";
        let s = summary(prev, current, "2026-12-02T10:00:00.000Z", 10);
        let how: Vec<&str> = s["runs"].as_array().unwrap().iter().map(|r| r["how"].as_str().unwrap()).collect();
        // pid 4 never got the lock (crash before it?) and pid 5 was a --quit hand-over: not runs.
        assert_eq!(how, ["running", "shutdown-saved", "shutdown-unanswered", "quit"]);
        assert_eq!(s["runs"][1]["steps"].as_array().unwrap().len(), 4, "the page's own steps are kept");
        assert_eq!(s["runs"][1]["version"], "1.2.1");
        assert_eq!(s["week"], json!({ "driveFailed": 0, "driveOk": 1, "folderFailed": 1 }));
        // E-05, as logged on 2026-12-03: `--quit` launches a second copy, and the running one's
        // "exit: clean" follows that copy's launch line. The run quit; it didn't crash.
        let quit = summary(
            "\
2026-12-03T15:18:50.335Z launch pid=6644 chrono=1.2.1 commit=e8754cb5 argv=[]
2026-12-03T15:18:50.417Z instance lock acquired
2026-12-03T15:36:17.496Z launch pid=3692 chrono=1.2.1 commit=e8754cb5 argv=[\"--quit\"]
2026-12-03T15:36:17.658Z exit: clean
",
            "2026-12-03T15:36:21.729Z launch pid=5448 chrono=1.2.1 commit=x argv=[]\n2026-12-03T15:36:21.760Z instance lock acquired\n",
            "2026-12-03T16:00:00.000Z",
            10,
        );
        let how: Vec<&str> = quit["runs"].as_array().unwrap().iter().map(|r| r["how"].as_str().unwrap()).collect();
        assert_eq!(how, ["running", "quit"]);
        assert_eq!(quit["runs"][1]["ended"], "2026-12-03T15:36:17.658Z");
        // A run with no ending that isn't the last one crashed or lost power.
        let crashed = summary(
            "2026-12-01T07:00:00.000Z launch pid=3 chrono=1 x\n2026-12-01T07:00:00.100Z instance lock acquired\n",
            current,
            "2026-12-02T10:00:00.000Z",
            10,
        );
        assert_eq!(crashed["runs"][1]["how"], "crash");
    }
}
