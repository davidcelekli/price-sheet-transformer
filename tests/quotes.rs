use price_sheet::{calculator::calculate, check, compile::{channel, compile}, model::Runner, sheet::{self, Sheet}};

const SAMPLE: &str = include_str!("../sheet.csv");

/// A repeatable list of numbers for making up sheets.
struct Numbers(u64);
impl Numbers {
    fn below(&mut self, limit: u32) -> u32 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        ((self.0 >> 33) % u64::from(limit)) as u32
    }
}

fn agree(sheet: &Sheet, quantities: &[u32]) {
    let compiled = compile(sheet).unwrap();
    let mut runner = Runner::new(&compiled.model);
    compiled.rows.iter().for_each(|token| runner.read(*token));
    let start = runner.length();
    for product in 0..sheet.products.len() {
        for term in 0..sheet.terms.len() {
            for &quantity in quantities {
                runner.rewind(start);
                compiled.question(product, quantity, term).into_iter().for_each(|token| runner.read(token));
                let model = runner.output();
                let expected = calculate(sheet, product, quantity, term);
                assert!(check::matches(model, expected), "{sheet:?} {product} {quantity} {term}: {model} is not {expected}");
            }
        }
    }
}

#[test]
fn a_quote_worked_out_by_hand() {
    // Pro, 250 seats, 2 years: $49 x 250 x 24 = $294,000. Less 12% is $258,720. Less 8% is $238,022.40.
    let sheet = sheet::parse(SAMPLE).unwrap();
    assert_eq!(calculate(&sheet, 2, 250, 1), 238_022_400_000);
    assert_eq!(check::quote(&compile(&sheet).unwrap(), 2, 250, 1).0, 238_022_400_000.0);
}

#[test]
fn made_up_sheets_agree_at_every_tier_edge() {
    let mut n = Numbers(7);
    for _ in 0..150 {
        let mut csv = String::new();
        for i in 0..=n.below(12) {
            csv += &format!("product,P{i},{}.{:02}\n", n.below(900), n.below(100));
        }
        for i in 0..=n.below(12) {
            csv += &format!("term,T{i},{}%,{}\n", n.below(100), n.below(60) + 1);
        }
        let mut starts: Vec<u32> = (0..n.below(12)).map(|_| n.below(9998) + 2).collect();
        starts.push(1);
        starts.sort();
        starts.dedup();
        for start in &starts {
            csv += &format!("tier,{start},{}%\n", n.below(100));
        }
        let mut quantities: Vec<u32> = starts.iter().flat_map(|s| [s.saturating_sub(1).max(1), *s, (s + 1).min(9999)]).collect();
        quantities.extend([9999, n.below(9999) + 1]);
        agree(&sheet::parse(&csv).unwrap(), &quantities);
    }
}

#[test]
fn neighbouring_tiers_and_the_largest_prices_are_exact() {
    let tiers: String = (1..=12).map(|i| format!("tier,{i},{}%\n", i * 3)).collect();
    agree(&sheet::parse(&format!("product,Big,1500.99\nterm,Five years,1%,60\n{tiers}")).unwrap(), &[1, 2, 11, 12, 13, 9999]);
    assert!(compile(&sheet::parse("product,Big,9999.99\nterm,Long,0%,99\ntier,1,0%").unwrap()).is_err());
}

#[test]
fn attention_weights_are_exact() {
    let compiled = compile(&sheet::parse(SAMPLE).unwrap()).unwrap();
    for quantity in [1, 49, 50, 199, 200, 999, 1000, 5000, 9999] {
        let (_, trace) = check::quote(&compiled, 4, quantity, 2);
        for weights in trace.attention.iter().flatten() {
            assert_eq!(weights.iter().sum::<f64>(), 1.0);
            assert!(weights.iter().all(|w| [0.0, 0.125, 1.0].contains(w)), "{weights:?}");
        }
    }
}

/// Without this, the lookup would be for show: the answer could already sit in the question.
#[test]
fn only_the_sheet_rows_hold_prices() {
    let compiled = compile(&sheet::parse(SAMPLE).unwrap()).unwrap();
    for (token, name) in compiled.model.vocab.iter().enumerate() {
        let holds = ["price", "months", "term keep %", "tier keep %"].iter().any(|c| compiled.model.embed.row(token)[channel(c)] != 0.0);
        assert_eq!(holds, name.ends_with(" row"), "{name}");
    }
}

#[test]
fn a_changed_weight_changes_the_right_quotes() {
    let sheet = sheet::parse(SAMPLE).unwrap();
    let mut compiled = compile(&sheet).unwrap();
    let cell = compiled.rows[3] * compiled.model.embed.cols + channel("price");
    assert_eq!(compiled.model.embed.cells[cell], 4900.0);
    compiled.model.embed.cells[cell] = 5000.0;
    assert_eq!(check::check(&sheet, &compiled, 2, 0).len(), 9999);
    assert_eq!(check::check(&sheet, &compiled, 1, 0).len(), 0);
}

#[test]
fn bad_sheets_are_explained() {
    for (csv, message) in [
        ("product,Pro,49.5", "Line 1: write the price like 49.00."),
        ("product,Pro,-4.00", "Line 1: write the price like 49.00."),
        ("widget,Pro,49.00", "Line 1: start the line with product, term or tier."),
        ("product,Pro,49.00", "The sheet needs at least one term."),
        ("product,A,1.00\nterm,T,0%,12\ntier,5,0%", "The first tier must start at 1."),
        ("product,A,1.00\nterm,T,0%,12\ntier,1,0%\ntier,1,5%", "List the tiers from the smallest quantity to the largest."),
        ("product,A,1.00\nproduct,A,2.00\nterm,T,0%,12\ntier,1,0%", "Two products have the same name."),
        ("term,T,0%,0", "Line 1: give the term in months, from 1 to 99."),
        ("term,T,100%,12", "Line 1: write the discount as a whole percentage from 0% to 99%."),
    ] {
        assert_eq!(sheet::parse(csv).unwrap_err(), message);
    }
}
