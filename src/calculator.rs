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
