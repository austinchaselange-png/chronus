//! The error type the app's commands return (audit 2026-11-14, #12).
//!
//! The page shows a failed command's message to the person, so an [`Error`] crosses the IPC
//! boundary as its message string, exactly as the plain `String` errors before it did. Inside
//! Rust it keeps what went wrong: an invalid tracker keeps its list of validation errors, and
//! file and JSON errors keep their source.

use crate::integrity::Invalid;
use std::fmt;

#[derive(Debug)]
pub enum Error {
    /// The tracker failed validation, so it wasn't saved.
    Invalid(Invalid),
    /// Reading or writing a file failed.
    Io(std::io::Error),
    /// JSON couldn't be read or written.
    Json(serde_json::Error),
    /// Work moved off the UI thread panicked or was cancelled.
    Task(String),
    /// Anything else, already worded for the person.
    Message(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Invalid(invalid) => f.write_str(&String::from(invalid.clone())),
            Error::Io(error) => write!(f, "{error}"),
            Error::Json(error) => write!(f, "{error}"),
            Error::Task(message) | Error::Message(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Error::Invalid(invalid) => Some(invalid),
            Error::Io(error) => Some(error),
            Error::Json(error) => Some(error),
            Error::Task(_) | Error::Message(_) => None,
        }
    }
}

/// The page receives the message, as it always has.
impl serde::Serialize for Error {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

impl From<Invalid> for Error {
    fn from(invalid: Invalid) -> Error {
        Error::Invalid(invalid)
    }
}

impl From<std::io::Error> for Error {
    fn from(error: std::io::Error) -> Error {
        Error::Io(error)
    }
}

impl From<serde_json::Error> for Error {
    fn from(error: serde_json::Error) -> Error {
        Error::Json(error)
    }
}

impl From<String> for Error {
    fn from(message: String) -> Error {
        Error::Message(message)
    }
}

impl From<&str> for Error {
    fn from(message: &str) -> Error {
        Error::Message(message.to_owned())
    }
}

/// For the modules underneath (sync engines, the repository) that still use `String`.
impl From<Error> for String {
    fn from(error: Error) -> String {
        error.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crosses_ipc_as_its_message() {
        let invalid = Error::from(Invalid { errors: vec!["Day 1 has an invalid date.".into()] });
        assert_eq!(
            serde_json::to_value(&invalid).unwrap(),
            serde_json::json!("Refusing to save invalid tracker data: Day 1 has an invalid date.")
        );
        assert_eq!(serde_json::to_value(Error::from("That file is too large.")).unwrap(), "That file is too large.");
    }

    #[test]
    fn keeps_the_source() {
        let io = Error::from(std::io::Error::new(std::io::ErrorKind::NotFound, "gone"));
        assert!(std::error::Error::source(&io).is_some());
        let json = Error::from(serde_json::from_str::<serde_json::Value>("{").unwrap_err());
        assert!(matches!(json, Error::Json(_)));
        assert!(std::error::Error::source(&Error::from("plain")).is_none());
    }
}
