use price_sheet::calculator::calculate_deal;
use price_sheet::deal::{Answer, Deal, Desk, Line, MOST, TERMS, TOP_INCREASE, rate_card};
use price_sheet::model::Runner;

const CENT: i128 = 10_000_000_000;
const fn line(item: usize, quantity: u32, increase: u32) -> Line {
    Line { item, quantity, increase }
}

#[test]
fn a_deal_worked_out_by_hand() {
    // 2 years, 10% extra discount, billed quarterly.
    let deal = Deal { term: 1, discount: 10, billing: 1, lines: vec![line(0, 1, 0), line(1, 250, 0), line(6, 1, 0)] };
    let desk = Desk::new(rate_card());
    // Platform: $2,500 x 92% x 90% = $2,070.00 a month. Seats: $49 x 250 x 88% x 92% x 90% = $8,925.84 a month.
    let monthly = 1_099_584 * CENT;
    let once = 400_000 * CENT;
    let hand = [once, monthly, monthly * 12, monthly * 24 + once, monthly * 3 + once, monthly * 12 + once, monthly * 12, 0];
    assert_eq!(calculate_deal(&desk.items, &deal).1, hand);
    let (answers, _) = desk.answer(&deal).unwrap();
    let totals: Vec<i128> = answers[8..].iter().map(Answer::output).collect();
    assert_eq!(totals, hand);
}

#[test]
fn yearly_increases_worked_out_by_hand() {
    // 3 years, no extra discount, billed yearly. The onboarding fee is charged once, so its increase does nothing.
    let deal = Deal { term: 2, discount: 0, billing: 0, lines: vec![line(0, 1, 10), line(6, 1, 10)] };
    let desk = Desk::new(rate_card());
    // Platform: $2,500 x 85% = $2,125.00 a month, then $2,337.50, then $2,571.25.
    let [one, two, three] = [212_500 * 12 * CENT, 233_750 * 12 * CENT, 257_125 * 12 * CENT];
    let once = 400_000 * CENT;
    let hand = [once, 212_500 * CENT, one, one + two + three + once, one + once, one + once, two, three];
    assert_eq!(calculate_deal(&desk.items, &deal).1, hand);
    let (answers, _) = desk.answer(&deal).unwrap();
    let all: Vec<i128> = answers.iter().map(Answer::output).collect();
    assert_eq!(all[..2], [one + two + three, once]);
    assert_eq!(all[8..], hand);
}

/// Every item at every quantity, for every term. The yearly increase changes with the quantity.
/// The prompt is read once and only the line changes.
fn every_quantity(term: usize) {
    let desk = Desk::new(rate_card());
    let mut runner = Runner::new(&desk.model);
    let deal = |line| Deal { term, discount: 7, billing: 0, lines: vec![line] };
    desk.opening(&deal(line(0, 1, 0))).into_iter().for_each(|t| runner.read(t));
    let start = runner.length();
    let (mut checked, mut refused) = (0, 0);
    for item in 0..desk.items.len() {
        for quantity in 1..=MOST {
            let line = line(item, quantity, quantity % (TOP_INCREASE + 1));
            runner.rewind(start);
            desk.line(Some(&line)).into_iter().for_each(|t| runner.read(t));
            let answer = Answer { token: 0, parts: desk.parts(&runner), expected: calculate_deal(&desk.items, &deal(line)).0[0] };
            if answer.exact() {
                assert!(answer.right(), "{} x {quantity}, {}", desk.items[item].name, TERMS[term].0);
                checked += 1;
            } else {
                // Only a line too large to add up exactly may be refused. The smallest is a three-year line at 15%.
                assert!(answer.expected > 10_000_000 * 100 * CENT, "{} x {quantity} was refused", desk.items[item].name);
                assert!(refused % 500 > 0 || desk.answer(&deal(line)).is_err());
                refused += 1;
            }
        }
    }
    println!("{}: {checked} lines checked, {refused} refused", TERMS[term].0);
}
#[test]
fn every_quantity_for_1_year() {
    every_quantity(0);
}
#[test]
fn every_quantity_for_2_years() {
    every_quantity(1);
}
#[test]
fn every_quantity_for_3_years() {
    every_quantity(2);
}

#[test]
fn made_up_deals_agree_with_the_calculator() {
    let (answers, wrong) = Desk::new(rate_card()).check(7, 4_000);
    assert!(answers > 50_000, "only {answers} answers");
    assert_eq!(wrong, 0);
}

#[test]
fn a_deal_that_is_too_large_is_refused() {
    let deal = Deal { term: 2, discount: 0, billing: 0, lines: vec![line(0, 9_999, 0); 8] };
    assert!(Desk::new(rate_card()).answer(&deal).is_err());
}
