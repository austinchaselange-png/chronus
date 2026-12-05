//! Things stores calendar dates (start date, deadline) as the Unix timestamp
//! of UTC midnight on that date. Timestamps (creation, modification,
//! completion) are fractional Unix seconds.
//!
//! Dates are jiff's `civil::Date` (chrono is unmaintained: Chronus audit 2026-11-27, B-12).
//! These helpers are all the date arithmetic the Things code does, so it has one place to look.

pub use jiff::civil::{Date, DateTime};
use jiff::{tz::TimeZone, SignedDuration, Span, Timestamp};

pub fn date_to_wire(date: Date) -> i64 {
    date.to_zoned_datetime(TimeZone::UTC)
        .map(|z| z.timestamp().as_second())
        .expect("midnight UTC exists for every date")
}

pub fn wire_to_date(ts: f64) -> Option<Date> {
    if !ts.is_finite() {
        return None;
    }
    Timestamp::from_second(ts.floor() as i64).ok().map(|t| t.to_zoned_datetime(TimeZone::UTC).date())
}

pub fn parse_ymd(s: &str) -> Option<Date> {
    Date::strptime("%Y-%m-%d", s).ok()
}

pub fn format_ymd(d: Date) -> String {
    d.strftime("%Y-%m-%d").to_string()
}

/// A calendar date from its parts, or None if there's no such day.
pub fn ymd(year: i32, month: u32, day: u32) -> Option<Date> {
    Date::new(i16::try_from(year).ok()?, i8::try_from(month).ok()?, i8::try_from(day).ok()?).ok()
}

/// `days` later (or earlier), or None past the supported range.
pub fn add_days(date: Date, days: i64) -> Option<Date> {
    date.checked_add(Span::new().try_days(days).ok()?).ok()
}

/// `months` later, the day clamped to the month's length (Jan 31 + 1 month = Feb 28/29).
pub fn add_months(date: Date, months: i64) -> Option<Date> {
    date.checked_add(Span::new().try_months(months).ok()?).ok()
}

/// 0 for Sunday … 6 for Saturday.
pub fn weekday_from_sunday(date: Date) -> i64 {
    i64::from(date.weekday().to_sunday_zero_offset())
}

/// Midnight of `date` plus `seconds` (a reminder's time of day), as wall-clock time.
pub fn date_at(date: Date, seconds: i64) -> Option<DateTime> {
    date.to_datetime(jiff::civil::Time::midnight()).checked_add(SignedDuration::from_secs(seconds)).ok()
}

/// Today where this computer is.
pub fn today() -> Date {
    jiff::ZonedDateTime::now().date()
}

/// Current time as fractional Unix seconds (wire format for `cd`/`md`/`sp`).
pub fn now_ts() -> f64 {
    let now = Timestamp::now();
    now.as_second() as f64 + f64::from(now.subsec_microsecond()) / 1e6
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_round_trip_as_utc_midnight() {
        let d = ymd(2026, 2, 10).unwrap();
        // Value observed in a capture of the official client.
        assert_eq!(date_to_wire(d), 1770681600);
        assert_eq!(wire_to_date(1770681600.0), Some(d));
        assert_eq!(wire_to_date(1770681600.9), Some(d));
        assert_eq!(parse_ymd("2026-02-10"), Some(d));
        assert_eq!(format_ymd(d), "2026-02-10");
        assert!(parse_ymd("10/02/2026").is_none());
        assert!(parse_ymd("2026-02-30").is_none());
        assert_eq!(add_days(d, 20), ymd(2026, 3, 2));
        assert_eq!(add_months(ymd(2026, 1, 31).unwrap(), 1), ymd(2026, 2, 28), "clamped to February");
        assert_eq!(weekday_from_sunday(d), 2, "a Tuesday");
        assert_eq!(date_at(d, 9 * 3600 + 30 * 60).unwrap().to_string(), "2026-02-10T09:30:00");
        assert!(wire_to_date(f64::NAN).is_none());
    }
}
