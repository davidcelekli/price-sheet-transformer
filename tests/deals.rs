use price_sheet::calculator::calculate_deal;
use price_sheet::deal::{Deal, Desk, MOST, TERMS, rate_card};
use price_sheet::model::Runner;

const CENT: i128 = 1_000_000;

#[test]
fn a_deal_worked_out_by_hand() {
    // 2 years, 10% extra discount, billed quarterly.
    let deal = Deal { term: 1, discount: 10, billing: 1, lines: vec![(0, 1), (1, 250), (6, 1)] };
    let desk = Desk::new(rate_card());
    // Platform: $2,500 x 92% x 90% = $2,070.00 a month. Seats: $49 x 250 x 88% x 92% x 90% = $8,925.84 a month.
    let monthly = 1_099_584 * CENT;
    let once = 400_000 * CENT;
    let hand = [once, monthly, monthly * 12, monthly * 24 + once, monthly * 3 + once, monthly * 12 + once, monthly * 12, 0];
    assert_eq!(calculate_deal(&desk.items, &deal).1, hand);
    let (answers, _) = desk.answer(&deal).unwrap();
    let totals: Vec<f64> = answers[8..].iter().map(|a| a.output).collect();
    assert_eq!(totals, hand.map(|x| x as f64));
}

/// Every item at every quantity, for every term. The prompt is read once and only the digits change.
fn every_quantity(term: usize) {
    let desk = Desk::new(rate_card());
    let mut runner = Runner::new(&desk.model);
    let deal = |line| Deal { term, discount: 7, billing: 0, lines: vec![line] };
    desk.opening(&deal((0, 1))).into_iter().for_each(|t| runner.read(t));
    let start = runner.length();
    let mut checked = 0;
    for item in 0..desk.items.len() {
        for quantity in 1..=MOST {
            let expected = calculate_deal(&desk.items, &deal((item, quantity))).0[0];
            if expected > 1 << 53 {
                // Too large to add up exactly, so the model must refuse this quantity and every larger one.
                assert!(desk.answer(&deal((item, quantity))).is_err());
                break;
            }
            runner.rewind(start);
            desk.line(Some(&(item, quantity))).into_iter().for_each(|t| runner.read(t));
            assert_eq!(runner.output(), expected as f64, "{} x {quantity}, {}", desk.items[item].name, TERMS[term].0);
            checked += 1;
        }
    }
    println!("{}: {checked} lines checked", TERMS[term].0);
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
    let deal = Deal { term: 2, discount: 0, billing: 0, lines: vec![(0, 9_999); 8] };
    assert!(Desk::new(rate_card()).answer(&deal).is_err());
}
