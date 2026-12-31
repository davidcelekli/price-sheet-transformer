//! A second transformer, built the same way, that fills in a whole order form: up to eight lines of
//! recurring and one-time charges, then the totals and the invoices for each year.
//! Its weights are calculated from the rate card below. Amounts are in hundred-millionths of a dollar.
//!
//! A yearly increase needs more decimal places than one 64-bit number can hold exactly, so the model
//! answers with three numbers: the amount before increases, the increases, and the increases on increases.

use crate::compile::{GAP, Space};
use crate::model::{Block, FeedForward, Head, Matrix, Model, Runner, Trace};

pub const LINES: usize = 8;
pub const MOST: u32 = 9_999;
pub const TOP_DISCOUNT: u32 = 50;
/// The steepest yearly price increase a line can have, in percent.
pub const TOP_INCREASE: u32 = 15;
/// Tokens in one line of the form: item, four digits, yearly increase, "=".
const WORDS: usize = 7;
/// Months between invoices.
pub const BILLING: [(&str, u32); 3] = [("Yearly", 12), ("Quarterly", 3), ("Monthly", 1)];
pub const TERMS: [(&str, u32, u32); 3] = [("1 year", 12, 0), ("2 years", 24, 8), ("3 years", 36, 15)];
pub const TIERS: [(u32, u32); 5] = [(1, 0), (50, 5), (200, 12), (1000, 20), (5000, 28)];
/// The words of the summary, in the order the model answers them.
const SUMMARY: [&str; 8] =
    ["One-time charges", "Monthly recurring", "Annual recurring", "Total contract value", "Due at signing", "Year 1", "Year 2", "Year 3"];

#[derive(Clone, Debug)]
pub struct Item {
    pub name: &'static str,
    pub unit: &'static str,
    pub cents: u32,
    /// Charged every month, with the term and extra discounts. Otherwise charged once, at signing.
    pub recurring: bool,
    /// Gets the volume discount.
    pub tiered: bool,
}
pub fn rate_card() -> Vec<Item> {
    let item = |name, unit, cents, recurring, tiered| Item { name, unit, cents, recurring, tiered };
    vec![
        item("Platform fee", "platform", 250_000, true, false),
        item("Software seats", "seat", 4_900, true, true),
        item("Committed usage", "1,000 API calls", 180, true, true),
        item("Prepaid credits", "credit pack", 50_000, false, true),
        item("Hardware", "device", 32_000, false, true),
        item("Services", "hour", 18_500, false, false),
        item("Onboarding", "fixed fee", 400_000, false, false),
    ]
}

/// A feed-forward unit: what opens its gate, what it multiplies, and where the result goes.
type Unit<'a> = (Vec<(&'a str, f64)>, Vec<(&'a str, f64)>, &'a str);

#[derive(Clone, Debug)]
pub struct Deal {
    pub term: usize,
    pub discount: u32,
    pub billing: usize,
    pub lines: Vec<Line>,
}
#[derive(Clone, Copy, Debug)]
pub struct Line {
    pub item: usize,
    pub quantity: u32,
    /// Percent added to a recurring price at the start of year 2, and again on top at the start of year 3.
    pub increase: u32,
}

const CHANNELS: [&str; 59] = [
    "one", "is start",
    "is item row", "item row id", "item row -id²", "is item asked", "item asked id",
    "is term row", "term row id", "term row -id²", "is term asked", "term asked id",
    "is line item row", "line item row id", "line item row -id²", "is line digit row", "line digit row id", "line digit row -id²",
    "is line item asked", "line item asked id", "is line digit asked", "line digit asked id",
    "is deal term", "reads deal terms", "is line end", "is summary", "is tier row",
    "tier slope", "tier offset", "tier keep %", "price", "recurring", "one-time", "tiered", "not tiered",
    "months", "term keep %", "extra keep %", "invoice months", "digit", "place value", "digit value",
    "line price", "quantity", "price × quantity", "deal keep", "found tier keep %", "volume keep %",
    "monthly, no discount", "one-time, no discount", "monthly after volume", "one-time after volume",
    "line monthly", "line one-time", "all monthly", "all one-time", "months counted", "one-time counted", "total",
];
const EXTRA: [&str; 10] = [
    "found price", "found recurring", "found one-time", "found tiered", "found not tiered",
    "found months", "found term keep %", "is contract", "is due", "is year",
];
const MORE: [&str; 33] = [
    "line recurring", "line is one-time", "line tiered", "line not tiered",
    "deal months", "deal term keep %", "deal extra keep %", "deal invoice months", "year start",
    "is line increase row", "line increase row id", "line increase row -id²", "is line increase asked", "line increase asked id",
    "increase %", "increase % squared", "found increase %", "found increase % squared",
    "years", "found years", "deal years", "is year 2", "is year 3",
    "keep × increase", "keep × increase squared", "line increase", "line increase on increase", "all increases", "all increases on increases",
    "increases counted", "increases on increases counted", "total increase", "total increase on increase",
];

pub struct Desk {
    pub items: Vec<Item>,
    pub model: Model,
    names: Vec<&'static str>,
    items_at: usize,
    terms_at: usize,
    discounts_at: usize,
    billing_at: usize,
    digits_at: usize,
    increases_at: usize,
    end: usize,
    /// Reads the three numbers of an answer.
    readout: [Vec<f64>; 3],
}

/// One answer the model gives, beside the calculator's.
pub struct Answer {
    pub token: usize,
    pub parts: [f64; 3],
    /// In millionths of a millionth of a dollar.
    pub expected: i128,
}
impl Answer {
    /// The three numbers put together. Increases are held for one month and always apply for whole years.
    pub fn output(&self) -> i128 {
        let [base, increase, more] = self.parts.map(|x| x as i128);
        base * 10_000 + 12 * (increase * 100 + more)
    }
    /// Below 2^53, a 64-bit number holds every whole number exactly.
    pub fn exact(&self) -> bool {
        self.parts.iter().all(|x| x.fract() == 0.0 && *x < (1u64 << 53) as f64)
    }
    pub fn right(&self) -> bool {
        self.exact() && self.output() == self.expected
    }
}

impl Desk {
    pub fn new(items: Vec<Item>) -> Self {
        let names: Vec<&'static str> = CHANNELS.iter().chain(&EXTRA).chain(&MORE).copied().collect();
        let s = Space(&names);
        let mut vocab: Vec<String> = vec![];
        let mut embed: Vec<Vec<f64>> = vec![];
        let mut token = |name: String, weights: &[(&str, f64)]| {
            let mut row = s.vector(weights);
            row[s.channel("one")] = 1.0;
            vocab.push(name);
            embed.push(row);
            vocab.len() - 1
        };
        let flag = |b: bool| f64::from(u8::from(b));

        // The rate card. These rows come first in every deal, in this order.
        token("start".into(), &[("is start", 1.0)]);
        for (i, item) in items.iter().enumerate() {
            let id = (i + 1) as f64;
            token(format!("{} row", item.name), &[
                ("is item row", 1.0), ("item row id", id), ("item row -id²", -id * id), ("price", item.cents.into()),
                ("recurring", flag(item.recurring)), ("one-time", flag(!item.recurring)), ("tiered", flag(item.tiered)), ("not tiered", flag(!item.tiered)),
            ]);
        }
        for (i, (name, months, off)) in TERMS.iter().enumerate() {
            let id = (i + 1) as f64;
            token(format!("{name} row"), &[("is term row", 1.0), ("term row id", id), ("term row -id²", -id * id), ("months", (*months).into()), ("years", (*months / 12).into()), ("term keep %", (100 - off).into())]);
        }
        let mut offset = 0.0;
        for (i, (from, off)) in TIERS.iter().enumerate() {
            if i > 0 {
                offset -= f64::from(*from) - 0.5;
            }
            token(format!("{from}+ row"), &[("tier slope", i as f64), ("tier offset", offset), ("tier keep %", (100 - off).into()), ("is tier row", 1.0)]);
        }
        // The words of a deal.
        token("Terms:".into(), &[("is deal term", 1.0)]);
        let mut terms_at = 0;
        for (i, (name, _, _)) in TERMS.iter().enumerate() {
            let t = token((*name).into(), &[("is deal term", 1.0), ("is term asked", 1.0), ("term asked id", (i + 1) as f64)]);
            terms_at = t - i;
        }
        let mut discounts_at = 0;
        for off in 0..=TOP_DISCOUNT {
            let t = token(format!("{off}% extra discount"), &[("is deal term", 1.0), ("extra keep %", (100 - off).into())]);
            discounts_at = t - off as usize;
        }
        let mut billing_at = 0;
        for (i, (name, months)) in BILLING.iter().enumerate() {
            let t = token(format!("billed {}", name.to_lowercase()), &[("is deal term", 1.0), ("invoice months", (*months).into())]);
            billing_at = t - i;
        }
        let items_at = token("empty line".into(), &[]);
        for (i, item) in items.iter().enumerate() {
            token(item.name.into(), &[("is item asked", 1.0), ("item asked id", (i + 1) as f64)]);
        }
        let mut digits_at = 0;
        for d in 0..10 {
            digits_at = token(d.to_string(), &[("digit", d.into())]) - d as usize;
        }
        let mut increases_at = 0;
        for up in 0..=TOP_INCREASE {
            increases_at = token(format!("+{up}% a year"), &[("increase %", up.into()), ("increase % squared", (up * up).into())]) - up as usize;
        }
        let end = token("=".into(), &[("is line increase asked", 1.0), ("is line end", 1.0), ("is line item asked", 1.0), ("is line digit asked", 1.0), ("reads deal terms", 1.0), ("is contract", 1.0), ("one-time counted", 1.0)]);
        for name in SUMMARY {
            let mut weights = vec![("is summary", 1.0), ("reads deal terms", 1.0)];
            weights.extend(match name {
                "One-time charges" => vec![("one-time counted", 1.0)],
                "Monthly recurring" => vec![("months counted", 1.0)],
                "Annual recurring" => vec![("months counted", 12.0)],
                "Total contract value" => vec![("is contract", 1.0), ("one-time counted", 1.0)],
                "Due at signing" => vec![("is due", 1.0), ("one-time counted", 1.0)],
                "Year 1" => vec![("is year", 1.0), ("one-time counted", 1.0)],
                "Year 2" => vec![("is year", 1.0), ("is year 2", 1.0), ("year start", 12.0)],
                _ => vec![("is year", 1.0), ("is year 3", 1.0), ("year start", 24.0)],
            });
            token(name.into(), &weights);
        }

        // Positions tell each token which line it is on and each digit its place.
        let rows = 1 + items.len() + TERMS.len() + TIERS.len();
        let position = (0..rows + 4 + LINES * WORDS + SUMMARY.len()).map(|i| {
            let Some(at) = i.checked_sub(rows + 4).filter(|at| *at < LINES * WORDS) else { return s.vector(&[]) };
            let line = (at / WORDS + 1) as f64;
            match at % WORDS {
                0 => s.vector(&[("is line item row", 1.0), ("line item row id", line), ("line item row -id²", -line * line)]),
                5 => s.vector(&[("is line increase row", 1.0), ("line increase row id", line), ("line increase row -id²", -line * line)]),
                6 => s.vector(&[("line item asked id", line), ("line digit asked id", line), ("line increase asked id", line)]),
                place => s.vector(&[("is line digit row", 1.0), ("line digit row id", line), ("line digit row -id²", -line * line), ("place value", [1000.0, 100.0, 10.0, 1.0][place - 1])]),
            }
        });
        let position = Matrix::new(names.len(), position.collect());

        /// Reads `count` tokens equally. The count is a power of two, so each share is exact, and the output multiplies it back.
        fn gather(s: &Space, name: &str, asks: &str, reads: &str, count: f64, from: &[&str], to: &[&str]) -> Head {
            Head {
                name: name.into(),
                query: s.matrix(&[&[(asks, GAP)], &[("one", GAP), (asks, -GAP)]]),
                key: s.matrix(&[&[(reads, 1.0)], &[("is start", 1.0)]]),
                value: s.copies(from),
                output: s.writes(to, count),
            }
        }
        let mut digits = s.lookup("Read the line's digits", "line digit", &["digit value"], &["quantity"]);
        digits.output = s.writes(&["quantity"], 4.0);
        let tier = Head {
            name: "Find the volume tier".into(),
            query: s.matrix(&[&[("quantity", 2.0 * GAP)], &[("is line end", 2.0 * GAP)], &[("one", GAP)], &[("one", GAP), ("is line end", -2.0 * GAP)]]),
            key: s.matrix(&[&[("tier slope", 1.0)], &[("tier offset", 1.0)], &[("is tier row", 1.0), ("is start", 1.0), ("one", -1.0)], &[("is start", 1.0)]]),
            value: s.copies(&["tier keep %"]),
            output: s.writes(&["found tier keep %"], 1.0),
        };
        // out = ReLU(a) × b. The two "year" units count the months of the contract that fall inside one year.
        let one = |name| vec![(name, 1.0)];
        let ffn = |units: Vec<Unit>| FeedForward {
            names: units.iter().map(|u| u.2.to_string()).collect(),
            gate: s.matrix(&units.iter().map(|u| u.0.as_slice()).collect::<Vec<_>>()),
            value: s.matrix(&units.iter().map(|u| u.1.as_slice()).collect::<Vec<_>>()),
            output: s.writes(&units.iter().map(|u| u.2).collect::<Vec<_>>(), 1.0),
        };
        let blocks = vec![
            Block {
                heads: vec![
                    s.lookup("Find the item", "item", &["price", "recurring", "one-time", "tiered", "not tiered"], &["found price", "found recurring", "found one-time", "found tiered", "found not tiered"]),
                    s.lookup("Find the term", "term", &["months", "years", "term keep %"], &["found months", "found years", "found term keep %"]),
                ],
                ffn: ffn(vec![(one("digit"), one("place value"), "digit value")]),
            },
            Block {
                heads: vec![
                    s.lookup("Read the line's item", "line item", &["found price", "found recurring", "found one-time", "found tiered", "found not tiered"], &["line price", "line recurring", "line is one-time", "line tiered", "line not tiered"]),
                    digits,
                    s.lookup("Read the line's yearly increase", "line increase", &["increase %", "increase % squared"], &["found increase %", "found increase % squared"]),
                    gather(&s, "Read the deal terms", "reads deal terms", "is deal term", 4.0, &["found months", "found years", "found term keep %", "extra keep %", "invoice months"], &["deal months", "deal years", "deal term keep %", "deal extra keep %", "deal invoice months"]),
                ],
                ffn: ffn(vec![
                    (one("line price"), one("quantity"), "price × quantity"),
                    (one("deal term keep %"), one("deal extra keep %"), "deal keep"),
                    (one("deal months"), one("is contract"), "months counted"),
                    (one("deal invoice months"), one("is due"), "months counted"),
                    (vec![("deal months", 1.0), ("year start", -1.0)], one("is year"), "months counted"),
                    (vec![("deal months", 1.0), ("year start", -1.0), ("is year", -12.0)], vec![("is year", -1.0)], "months counted"),
                    // Year 2 has one increase. Year 3 has two, and one increase on an increase. A contract has all of them.
                    (vec![("deal years", 1.0), ("one", -1.0)], vec![("is contract", 1.0), ("is year 2", 1.0)], "increases counted"),
                    (vec![("deal years", 1.0), ("one", -2.0)], vec![("is contract", 1.0), ("is year 2", -1.0), ("is year 3", 2.0)], "increases counted"),
                    (vec![("deal years", 1.0), ("one", -2.0)], vec![("is contract", 1.0), ("is year 3", 1.0)], "increases on increases counted"),
                ]),
            },
            Block {
                heads: vec![tier],
                ffn: ffn(vec![
                    (one("line tiered"), one("found tier keep %"), "volume keep %"),
                    (one("line not tiered"), vec![("one", 100.0)], "volume keep %"),
                    (one("line recurring"), one("price × quantity"), "monthly, no discount"),
                    (one("line is one-time"), one("price × quantity"), "one-time, no discount"),
                    (one("found increase %"), one("deal keep"), "keep × increase"),
                    (one("found increase % squared"), one("deal keep"), "keep × increase squared"),
                ]),
            },
            Block {
                heads: vec![],
                ffn: ffn(vec![
                    (one("monthly, no discount"), one("volume keep %"), "monthly after volume"),
                    (one("one-time, no discount"), one("volume keep %"), "one-time after volume"),
                ]),
            },
            Block {
                heads: vec![],
                ffn: ffn(vec![
                    (one("monthly after volume"), one("deal keep"), "line monthly"),
                    (one("monthly after volume"), one("keep × increase"), "line increase"),
                    (one("monthly after volume"), one("keep × increase squared"), "line increase on increase"),
                    (one("one-time after volume"), vec![("one", 10_000.0)], "line one-time"),
                ]),
            },
            Block {
                heads: vec![gather(&s, "Add up the lines", "is summary", "is line end", LINES as f64, &["line monthly", "line one-time", "line increase", "line increase on increase"], &["all monthly", "all one-time", "all increases", "all increases on increases"])],
                ffn: ffn(vec![
                    (vec![("line monthly", 1.0), ("all monthly", 1.0)], one("months counted"), "total"),
                    (vec![("line one-time", 1.0), ("all one-time", 1.0)], one("one-time counted"), "total"),
                    (vec![("line increase", 1.0), ("all increases", 1.0)], one("increases counted"), "total increase"),
                    (vec![("line increase on increase", 1.0), ("all increases on increases", 1.0)], one("increases on increases counted"), "total increase on increase"),
                ]),
            },
        ];
        let readout = ["total", "total increase", "total increase on increase"].map(|name| s.vector(&[(name, 1.0)]));
        let model = Model {
            channels: names.iter().map(|c| c.to_string()).collect(),
            embed: Matrix::new(names.len(), embed),
            vocab,
            position,
            blocks,
            readout: readout[0].clone(),
        };
        Desk { items, model, names, items_at, terms_at, discounts_at, billing_at, digits_at, increases_at, end, readout }
    }

    pub fn channels(&self) -> &[&'static str] {
        &self.names
    }
    fn rows(&self) -> usize {
        1 + self.items.len() + TERMS.len() + TIERS.len()
    }
    /// The rate card and the deal terms.
    pub fn opening(&self, deal: &Deal) -> Vec<usize> {
        (0..=self.rows()).chain([self.terms_at + deal.term, self.discounts_at + deal.discount as usize, self.billing_at + deal.billing]).collect()
    }
    /// One line of the form, such as: Software seats 0 2 5 0 +5% a year =
    pub fn line(&self, line: Option<&Line>) -> [usize; WORDS] {
        let (item, quantity, increase) = line.map_or((self.items_at, 0, 0), |l| (self.items_at + 1 + l.item, l.quantity, l.increase as usize));
        let digit = |place| self.digits_at + (quantity / place % 10) as usize;
        [item, digit(1000), digit(100), digit(10), digit(1), self.increases_at + increase, self.end]
    }
    pub fn tokens(&self, deal: &Deal) -> Vec<usize> {
        let mut all = self.opening(deal);
        (0..LINES).for_each(|i| all.extend(self.line(deal.lines.get(i))));
        all.extend((0..SUMMARY.len()).map(|i| self.end + 1 + i));
        all
    }

    /// The three numbers of the answer after the last token read.
    pub fn parts(&self, runner: &Runner) -> [f64; 3] {
        [0, 1, 2].map(|i| runner.read_off(&self.readout[i]))
    }

    /// Fills in the form. There is an answer after each "=" and after each word of the summary.
    pub fn answer(&self, deal: &Deal) -> Result<(Vec<Answer>, Trace), String> {
        let (lines, totals) = crate::calculator::calculate_deal(&self.items, deal);
        let mut runner = Runner::new(&self.model);
        runner.trace = Some(Trace::default());
        let mut answers = vec![];
        let mut expected = lines.into_iter().chain(std::iter::repeat(0)).take(LINES).chain(totals);
        for token in self.tokens(deal) {
            runner.read(token);
            if token >= self.end {
                answers.push(Answer { token: runner.length() - 1, parts: self.parts(&runner), expected: expected.next().expect("one amount for each answer") });
            }
        }
        if !answers.iter().all(Answer::exact) {
            return Err("This deal is more than the model can add up exactly. The limit is about $90 million, or less with steep yearly increases.".into());
        }
        Ok((answers, runner.trace.take().unwrap_or_default()))
    }

    /// Fills in made-up deals and counts the answers that differ from the calculator.
    pub fn check(&self, seed: u64, count: u32) -> (u32, u32) {
        let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let mut next = |below: usize| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 11) as usize % below
        };
        let (mut answers, mut wrong) = (0, 0);
        for _ in 0..count {
            let mut deal = Deal { term: next(TERMS.len()), discount: next(TOP_DISCOUNT as usize + 1) as u32, billing: next(BILLING.len()), lines: vec![] };
            for _ in 0..next(LINES) + 1 {
                // Half the quantities sit on or beside the start of a volume tier.
                let edge = TIERS[next(TIERS.len())].0 as i64 + next(3) as i64 - 1;
                let quantity = if next(2) == 0 { edge.max(1) as u32 } else { next(MOST as usize) as u32 + 1 };
                let item = next(self.items.len());
                let quantity = if self.items[item].cents > 100_000 { quantity % 50 + 1 } else { quantity };
                deal.lines.push(Line { item, quantity, increase: next(TOP_INCREASE as usize + 1) as u32 });
            }
            if let Ok((all, _)) = self.answer(&deal) {
                answers += all.len() as u32;
                wrong += all.iter().filter(|a| !a.right()).count() as u32;
            }
        }
        (answers, wrong)
    }
}
