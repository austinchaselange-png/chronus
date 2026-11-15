//! The Tauri commands the page calls, grouped by feature (audit 2026-11-14, #13).
//!
//! Each module is thin: it checks its arguments, moves blocking work off the UI thread
//! with [`crate::blocking`], and calls into the modules that do the work (`repository`,
//! `integrity`, `drive`, `folder_sync`, `gcal`, `things`, `window_state`, …).

pub mod app;
pub mod calendar;
pub mod files;
pub mod recovery;
pub mod store;
pub mod sync;
pub mod things;
pub mod window;
