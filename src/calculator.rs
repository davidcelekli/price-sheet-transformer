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
/// The result is in hundred-millionths of a dollar.
pub fn calculate_deal(items: &[Item], deal: &Deal) -> (Vec<i128>, [i128; 8]) {
    let (_, months, term_off) = TERMS[deal.term];
    let invoice = BILLING[deal.billing].1;
    let (mut monthly, mut once) = (0, 0);
    let mut lines = vec![];
    for &(item, quantity) in &deal.lines {
        let item = &items[item];
        let mut amount = i128::from(item.cents) * i128::from(quantity) * 1_000_000;
        if item.tiered {
            let off = TIERS.iter().rev().find(|t| quantity >= t.0).map_or(0, |t| t.1);
            amount = amount / 100 * i128::from(100 - off);
        }
        if item.recurring {
            amount = amount / 10_000 * i128::from((100 - term_off) * (100 - deal.discount));
            monthly += amount;
            lines.push(amount * i128::from(months));
        } else {
            once += amount;
            lines.push(amount);
        }
    }
    let year = |y: u32| monthly * i128::from(months.saturating_sub(12 * (y - 1)).min(12));
    (lines, [once, monthly, monthly * 12, monthly * i128::from(months) + once, monthly * i128::from(invoice) + once, year(1) + once, year(2), year(3)])
}
