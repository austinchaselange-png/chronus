//! Dates and times, on jiff: chrono is unmaintained (RUSTSEC-2026-0543, audit 2026-11-27,
//! B-12). Every date or clock reading in the app goes through here, or through
//! `things_cloud::dates` for the Things panel, so the library is in two places only.

pub use jiff::civil::{Date, DateTime};
pub use jiff::{tz::TimeZone, SignedDuration, Timestamp};

/// Milliseconds since the Unix epoch.
pub fn now_ms() -> i64 {
    Timestamp::now().as_millisecond()
}

/// Today where this computer is.
pub fn today_local() -> Date {
    jiff::ZonedDateTime::now().date()
}

/// The wall-clock time where this computer is.
pub fn now_local() -> DateTime {
    jiff::ZonedDateTime::now().datetime()
}

/// The calendar day `ts` falls on where this computer is.
pub fn local_date(ts: Timestamp) -> Date {
    ts.to_zoned_datetime(TimeZone::system()).date()
}

/// "2026-12-01T12:00:00.000Z", as JavaScript's `toISOString` writes it.
pub fn iso_ms(ts: Timestamp) -> String {
    let dt = ts.to_zoned_datetime(TimeZone::UTC).datetime();
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        dt.year(),
        dt.month(),
        dt.day(),
        dt.hour(),
        dt.minute(),
        dt.second(),
        dt.subsec_nanosecond() / 1_000_000
    )
}

pub fn now_iso() -> String {
    iso_ms(Timestamp::now())
}

/// "2026-12-01T12:00:00Z": whole seconds, UTC (Google Calendar's query bounds).
pub fn rfc3339_secs(ts: Timestamp) -> String {
    ts.strftime("%Y-%m-%dT%H:%M:%SZ").to_string()
}

/// An RFC 3339 instant ("2026-12-01T12:00:00Z", "…+01:00"), or None.
pub fn parse_rfc3339(text: &str) -> Option<Timestamp> {
    text.parse().ok()
}

/// A YYYY-MM-DD date, or None.
pub fn parse_ymd(text: &str) -> Option<Date> {
    Date::strptime("%Y-%m-%d", text).ok()
}

/// A real calendar day.
pub fn ymd_valid(year: i32, month: u32, day: u32) -> bool {
    match (i16::try_from(year), i8::try_from(month), i8::try_from(day)) {
        (Ok(y), Ok(m), Ok(d)) => Date::new(y, m, d).is_ok(),
        _ => false,
    }
}

/// `days` later (or earlier), or None past the supported range.
pub fn add_days(date: Date, days: i64) -> Option<Date> {
    date.checked_add(jiff::Span::new().try_days(days).ok()?).ok()
}

/// A span of whole days, as a duration (24 hours each).
pub fn days(n: i64) -> SignedDuration {
    SignedDuration::from_hours(24 * n)
}

/// Midnight UTC at the start of `date` (an all-day calendar event's edge).
pub fn utc_midnight(date: Date) -> Option<Timestamp> {
    date.to_zoned_datetime(TimeZone::UTC).ok().map(|z| z.timestamp())
}

pub fn from_system_time(time: std::time::SystemTime) -> Option<Timestamp> {
    Timestamp::try_from(time).ok()
}

/// `new Date(value).toLocaleString()` for en-US, in this computer's time zone:
/// "12/1/2026, 3:05:09 PM".
pub fn local_text(ts: Timestamp) -> String {
    let dt = ts.to_zoned_datetime(TimeZone::system()).datetime();
    let hour = dt.hour();
    format!(
        "{}/{}/{}, {}:{:02}:{:02} {}",
        dt.month(),
        dt.day(),
        dt.year(),
        if hour % 12 == 0 { 12 } else { hour % 12 },
        dt.minute(),
        dt.second(),
        if hour < 12 { "AM" } else { "PM" }
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_and_parses_as_the_page_does() {
        let ts = parse_rfc3339("2026-02-10T09:05:07.123Z").unwrap();
        assert_eq!(iso_ms(ts), "2026-02-10T09:05:07.123Z");
        assert_eq!(rfc3339_secs(ts), "2026-02-10T09:05:07Z");
        assert_eq!(parse_rfc3339("2026-02-10T10:05:07+01:00").unwrap().as_millisecond(), ts.as_millisecond() - 123);
        assert!(parse_rfc3339("not a time").is_none());
        let d = parse_ymd("2026-02-28").unwrap();
        assert_eq!(add_days(d, 1).unwrap().to_string(), "2026-03-01");
        assert!(parse_ymd("2026-02-30").is_none());
        assert!(ymd_valid(2028, 2, 29) && !ymd_valid(2026, 2, 29) && !ymd_valid(2026, 13, 1));
        assert_eq!(utc_midnight(d).unwrap().as_second(), 1772236800);
        assert_eq!(days(2), SignedDuration::from_hours(48));
        let epoch = from_system_time(std::time::UNIX_EPOCH).unwrap();
        assert_eq!(iso_ms(epoch), "1970-01-01T00:00:00.000Z");
        let text = local_text(ts);
        assert!(text.contains("/2026, ") && (text.ends_with(" AM") || text.ends_with(" PM")), "{text}");
    }
}
