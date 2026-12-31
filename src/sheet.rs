use std::collections::HashSet;

pub const MAX_QUANTITY: u32 = 9999;
const MAX_ROWS: usize = 12;

/// Prices are whole cents per seat per month. Discounts are whole percentages.
#[derive(Debug, Default, Clone)]
pub struct Sheet {
    pub products: Vec<Product>,
    pub terms: Vec<Term>,
    pub tiers: Vec<Tier>,
}
#[derive(Debug, Clone)]
pub struct Product {
    pub name: String,
    pub cents: u32,
}
#[derive(Debug, Clone)]
pub struct Term {
    pub name: String,
    pub off: u32,
    pub months: u32,
}
#[derive(Debug, Clone)]
pub struct Tier {
    pub from: u32,
    pub off: u32,
}

fn whole(text: &str) -> Option<u32> {
    if text.is_empty() || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

fn cents(text: &str) -> Option<u32> {
    let text = text.strip_prefix('$').unwrap_or(text);
    let (dollars, part) = text.split_once('.').unwrap_or((text, "00"));
    if part.len() != 2 {
        return None;
    }
    whole(dollars)?.checked_mul(100)?.checked_add(whole(part)?)
}

fn percent(text: &str) -> Option<u32> {
    whole(text.strip_suffix('%')?).filter(|n| *n < 100)
}

pub fn parse(csv: &str) -> Result<Sheet, String> {
    let mut sheet = Sheet::default();
    for (index, raw) in csv.lines().enumerate() {
        let at = |message: &str| format!("Line {}: {message}", index + 1);
        let cells: Vec<&str> = raw.split(',').map(str::trim).collect();
        if raw.trim().is_empty() || cells[0].eq_ignore_ascii_case("kind") {
            continue;
        }
        let cell = |i: usize| cells.get(i).copied().unwrap_or("");
        let (name, value) = (cell(1), cell(2));
        if name.is_empty() {
            return Err(at("the name is missing."));
        }
        let off = || percent(value).ok_or(at("write the discount as a whole percentage from 0% to 99%."));
        match cell(0) {
            "product" => sheet.products.push(Product {
                name: name.into(),
                cents: cents(value).ok_or(at("write the price like 49.00."))?,
            }),
            "term" => sheet.terms.push(Term {
                name: name.into(),
                off: off()?,
                months: whole(cell(3)).filter(|n| (1..100).contains(n)).ok_or(at("give the term in months, from 1 to 99."))?,
            }),
            "tier" => sheet.tiers.push(Tier {
                from: whole(name)
                    .filter(|n| (1..=MAX_QUANTITY).contains(n))
                    .ok_or(at("a tier starts at a whole quantity from 1 to 9999."))?,
                off: off()?,
            }),
            _ => return Err(at("start the line with product, term or tier.")),
        }
    }
    for (count, kind) in [(sheet.products.len(), "product"), (sheet.terms.len(), "term"), (sheet.tiers.len(), "tier")] {
        if count == 0 {
            return Err(format!("The sheet needs at least one {kind}."));
        }
        if count > MAX_ROWS {
            return Err(format!("The sheet can have at most {MAX_ROWS} {kind} rows."));
        }
    }
    let unique = |names: Vec<&String>| names.iter().collect::<HashSet<_>>().len() == names.len();
    if !unique(sheet.products.iter().map(|p| &p.name).collect()) {
        return Err("Two products have the same name.".into());
    }
    if !unique(sheet.terms.iter().map(|t| &t.name).collect()) {
        return Err("Two terms have the same name.".into());
    }
    if sheet.tiers[0].from != 1 {
        return Err("The first tier must start at 1.".into());
    }
    if sheet.tiers.windows(2).any(|pair| pair[1].from <= pair[0].from) {
        return Err("List the tiers from the smallest quantity to the largest.".into());
    }
    Ok(sheet)
}
