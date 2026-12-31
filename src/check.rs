use crate::calculator::calculate;
use crate::compile::Compiled;
use crate::model::{Runner, Trace};
use crate::sheet::{MAX_QUANTITY, Sheet};

pub struct Wrong {
    pub quantity: u32,
    pub model: f64,
    pub expected: i128,
}

pub fn quote(compiled: &Compiled, product: usize, quantity: u32, term: usize) -> (f64, Trace) {
    let mut runner = Runner::new(&compiled.model);
    runner.trace = Some(Trace::default());
    for token in compiled.rows.iter().copied().chain(compiled.question(product, quantity, term)) {
        runner.read(token);
    }
    (runner.output(), runner.trace.unwrap_or_default())
}

pub fn matches(model: f64, expected: i128) -> bool {
    model.fract() == 0.0 && model.abs() <= 9_007_199_254_740_992.0 && model as i128 == expected
}

/// Prices one product and term at every quantity, with the transformer and with the calculator.
pub fn check(sheet: &Sheet, compiled: &Compiled, product: usize, term: usize) -> Vec<Wrong> {
    let mut runner = Runner::new(&compiled.model);
    compiled.rows.iter().for_each(|token| runner.read(*token));
    let start = runner.length();
    let mut wrong = vec![];
    let mut before = [usize::MAX; 9];
    for quantity in 1..=MAX_QUANTITY {
        // Tokens up to the first changed digit are already read, and later tokens can't affect them.
        let question = compiled.question(product, quantity, term);
        let same = question.iter().zip(before).take_while(|(a, b)| **a == *b).count();
        runner.rewind(start + same);
        question[same..].iter().for_each(|token| runner.read(*token));
        before = question;
        let (model, expected) = (runner.output(), calculate(sheet, product, quantity, term));
        if !matches(model, expected) {
            wrong.push(Wrong { quantity, model, expected });
        }
    }
    wrong
}
