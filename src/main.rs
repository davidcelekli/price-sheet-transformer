use price_sheet::{calculator::calculate, check, compile::compile, sheet};
use std::process::ExitCode;

const USAGE: &str = "Usage:
  price-sheet quote SHEET PRODUCT QUANTITY TERM
  price-sheet check SHEET";

/// Millionths of a dollar to dollars and cents, half a cent rounded up.
fn dollars(millionths: i128) -> String {
    let cents = (millionths + 5000) / 10_000;
    let digits = (cents / 100).to_string();
    let grouped: Vec<&str> = digits.as_bytes().rchunks(3).rev().filter_map(|c| std::str::from_utf8(c).ok()).collect();
    format!("${}.{:02}", grouped.join(","), cents % 100)
}

fn run() -> Result<bool, String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let load = |file: &str| sheet::parse(&std::fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))?);
    match args[..] {
        ["quote", file, product, quantity, term] => {
            let sheet = load(file)?;
            let compiled = compile(&sheet)?;
            let find = |names: Vec<&str>, name: &str| {
                names.iter().position(|n| n.eq_ignore_ascii_case(name)).ok_or(format!("\"{name}\" is not in the sheet. Choose from: {}.", names.join(", ")))
            };
            let product = find(sheet.products.iter().map(|p| p.name.as_str()).collect(), product)?;
            let term = find(sheet.terms.iter().map(|t| t.name.as_str()).collect(), term)?;
            let quantity = quantity.parse().ok().filter(|q| (1..=sheet::MAX_QUANTITY).contains(q)).ok_or("The quantity must be a whole number from 1 to 9999.")?;
            let (model, _) = check::quote(&compiled, product, quantity, term);
            let expected = calculate(&sheet, product, quantity, term);
            println!("Transformer: {}", dollars(model as i128));
            println!("Calculator:  {}", dollars(expected));
            Ok(check::matches(model, expected))
        }
        ["check", file] => {
            let sheet = load(file)?;
            let compiled = compile(&sheet)?;
            let (sheet, compiled) = (&sheet, &compiled);
            let terms = sheet.terms.len();
            let pairs = sheet.products.len() * terms;
            const WORKERS: usize = 4;
            let wrong: usize = std::thread::scope(|scope| {
                let worker = |first| move || (first..pairs).step_by(WORKERS).map(|i| check::check(sheet, compiled, i / terms, i % terms).len()).sum::<usize>();
                let workers: Vec<_> = (0..WORKERS).map(|first| scope.spawn(worker(first))).collect();
                workers.into_iter().map(|w| w.join().expect("a check stopped early")).sum()
            });
            let checked = pairs * sheet::MAX_QUANTITY as usize;
            println!("{checked} quotes checked, {wrong} wrong.");
            Ok(wrong == 0)
        }
        _ => Err(USAGE.into()),
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(message) => {
            eprintln!("{message}");
            ExitCode::from(2)
        }
    }
}
