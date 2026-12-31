use crate::deal::{BILLING, Deal, Item, TERMS, TIERS};
use crate::sheet::Sheet;

/// The ordinary way to price a quote, used only to check the transformer.
/// It shares no pricing code with compile.rs. The result is in millionths of a dollar.
pub fn calculate(sheet: &Sheet, product: usize, quantity: u32, term: usize) -> i128 {
    let mut volume_off = 0;
    for tier in &sheet.tiers {
        if quantity >= tier.from {
            volume_off = tier.off;
        }
    }
    let term = &sheet.terms[term];
    let list = i128::from(sheet.products[product].cents) * i128::from(quantity) * i128::from(term.months);
    list * i128::from(100 - volume_off) * i128::from(100 - term.off)
}

/// The ordinary way to work out an order form: the contract value of each line, then the eight totals.
/// The result is in millionths of a millionth of a dollar.
pub fn calculate_deal(items: &[Item], deal: &Deal) -> (Vec<i128>, [i128; 8]) {
    let (_, months, term_off) = TERMS[deal.term];
    let invoice = BILLING[deal.billing].1;
    let mut monthly = [0, 0, 0];
    let mut once = 0;
    let in_year = |y: u32| i128::from(months.saturating_sub(12 * y).min(12));
    let mut lines = vec![];
    for line in &deal.lines {
        let (item, quantity) = (&items[line.item], line.quantity);
        let mut amount = i128::from(item.cents) * i128::from(quantity) * 10_000_000_000;
        if item.tiered {
            let off = TIERS.iter().rev().find(|t| quantity >= t.0).map_or(0, |t| t.1);
            amount = amount / 100 * i128::from(100 - off);
        }
        if item.recurring {
            amount = amount / 10_000 * i128::from((100 - term_off) * (100 - deal.discount));
            let mut value = 0;
            for year in 0..3 {
                monthly[year as usize] += amount;
                value += amount * in_year(year);
                amount = amount / 100 * i128::from(100 + line.increase);
            }
            lines.push(value);
        } else {
            once += amount;
            lines.push(amount);
        }
    }
    let [one, two, three] = [0, 1, 2].map(|y| monthly[y as usize] * in_year(y));
    (lines, [once, monthly[0], monthly[0] * 12, one + two + three + once, monthly[0] * i128::from(invoice) + once, one + once, two, three])
}
