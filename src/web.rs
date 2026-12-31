//! The few functions a browser calls. Text goes in and out through the module's own memory.

use crate::session::Session;
use std::cell::RefCell;

thread_local! {
    static INPUT: RefCell<Vec<u8>> = const { RefCell::new(vec![]) };
    static ANSWER: RefCell<String> = const { RefCell::new(String::new()) };
    static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) };
}

/// Makes room for a request and returns where to write it.
#[unsafe(no_mangle)]
pub extern "C" fn input(length: usize) -> *mut u8 {
    INPUT.with_borrow_mut(|input| {
        *input = vec![0; length];
        input.as_mut_ptr()
    })
}

/// Answers the request. Returns 1 if it worked, or 0 if the answer is an error message.
#[unsafe(no_mangle)]
pub extern "C" fn request() -> i32 {
    let text = INPUT.with_borrow(|input| String::from_utf8_lossy(input).into_owned());
    let result = SESSION.with_borrow_mut(|session| match text.strip_prefix("load\n") {
        Some(csv) => Session::new(csv).map(|new| {
            *session = Some(new);
            "true".into()
        }),
        None => session.as_mut().ok_or("Load a price sheet first.".to_string())?.request(&text),
    });
    let worked = result.is_ok();
    ANSWER.set(result.unwrap_or_else(|message| message));
    worked.into()
}

#[unsafe(no_mangle)]
pub extern "C" fn answer() -> *const u8 {
    ANSWER.with_borrow(|answer| answer.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn answer_length() -> usize {
    ANSWER.with_borrow(|answer| answer.len())
}
