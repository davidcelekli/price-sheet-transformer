//! What the web page can ask for. Each request is a line of text and each answer is JSON.

use crate::calculator::calculate;
use crate::check;
use crate::compile::{CHANNELS, Compiled, compile};
use crate::deal::{self, Deal, Desk, Line};
use crate::model::{Matrix, Model};
use crate::sheet::{self, MAX_QUANTITY, Sheet};
use std::fmt::Write;

pub struct Session {
    sheet: Sheet,
    original: Compiled,
    compiled: Compiled,
    desk: Desk,
}

fn text(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' | '\\' => out.extend(['\\', c]),
            c if c < ' ' => drop(write!(out, "\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out + "\""
}
fn number(x: f64) -> String {
    if x.is_finite() { x.to_string() } else { "null".into() }
}
fn list<T>(items: impl IntoIterator<Item = T>, show: impl Fn(T) -> String) -> String {
    format!("[{}]", items.into_iter().map(show).collect::<Vec<_>>().join(","))
}

/// Reads a line such as 1:250:5, for 250 of the second item with a yearly increase of 5%.
fn line(word: &str) -> Option<Line> {
    let mut parts = word.split(':');
    let line = Line { item: parts.next()?.parse().ok()?, quantity: parts.next()?.parse().ok()?, increase: parts.next()?.parse().ok()? };
    parts.next().is_none().then_some(line)
}

/// Every weight matrix with its group, and a function that names a cell by row and column.
type Named<'a> = (String, &'a mut Matrix, Box<dyn Fn(usize, usize) -> String>);

fn tensors(model: &mut Model) -> Vec<Named<'_>> {
    let vocab = model.vocab.clone();
    let rows = |label: String| Box::new(move |r: usize, c: usize| format!("{label} {}: {}", r + 1, CHANNELS[c]));
    let columns = |label: String| Box::new(move |r: usize, c: usize| format!("{label} {}: {}", c + 1, CHANNELS[r]));
    let mut all: Vec<Named> = vec![
        ("Token embeddings".into(), &mut model.embed, Box::new(move |r, c| format!("{}: {}", vocab[r], CHANNELS[c]))),
        ("Position embeddings".into(), &mut model.position, rows("Position".into())),
    ];
    for (b, block) in model.blocks.iter_mut().enumerate() {
        for head in &mut block.heads {
            let group = format!("Block {}, head: {}", b + 1, head.name);
            all.push((group.clone(), &mut head.query, rows("Query".into())));
            all.push((group.clone(), &mut head.key, rows("Key".into())));
            all.push((group.clone(), &mut head.value, rows("Value".into())));
            all.push((group, &mut head.output, columns("Output".into())));
        }
        let group = format!("Block {}, feed-forward layer", b + 1);
        all.push((group.clone(), &mut block.ffn.gate, rows("Gate".into())));
        all.push((group.clone(), &mut block.ffn.value, rows("Value".into())));
        all.push((group, &mut block.ffn.output, columns("Output".into())));
    }
    all
}

impl Session {
    pub fn new(csv: &str) -> Result<Self, String> {
        let sheet = sheet::parse(csv)?;
        let compiled = compile(&sheet)?;
        Ok(Session { sheet, original: compiled.clone(), compiled, desk: Desk::new(deal::rate_card()) })
    }

    pub fn request(&mut self, request: &str) -> Result<String, String> {
        let words: Vec<&str> = request.split(' ').collect();
        let index = |i: usize| words.get(i).and_then(|w| w.parse::<usize>().ok()).ok_or("The request is not complete.".to_string());
        match words[0] {
            "sheet" => Ok(self.describe()),
            "weights" => Ok(self.weights()),
            "reset" => {
                self.compiled = self.original.clone();
                Ok("true".into())
            }
            "set" => {
                let value: f64 = words.get(3).and_then(|w| w.parse().ok()).filter(|v: &f64| v.is_finite()).ok_or("Enter a number.")?;
                let mut all = tensors(&mut self.compiled.model);
                let cell = all.get_mut(index(1)?).and_then(|t| t.1.cells.get_mut(index(2).ok()?));
                *cell.ok_or("There is no such weight.")? = value;
                Ok("true".into())
            }
            "quote" | "check" => {
                let (product, term) = (index(1)?, index(2)?);
                if product >= self.sheet.products.len() || term >= self.sheet.terms.len() {
                    return Err("That product or term is not in the sheet.".into());
                }
                if words[0] == "check" {
                    return Ok(self.check(product, term));
                }
                let quantity = index(3)?;
                if !(1..=MAX_QUANTITY as usize).contains(&quantity) {
                    return Err("Enter a whole number of seats from 1 to 9,999.".into());
                }
                Ok(self.quote(product, quantity as u32, term))
            }
            "deal-card" => Ok(self.rate_card()),
            "deal-price" => {
                let cents = index(2)?;
                if !(1..=10_000_000).contains(&cents) {
                    return Err("Enter a price from $0.01 to $100,000.".into());
                }
                let mut items = self.desk.items.clone();
                items.get_mut(index(1)?).ok_or("That item is not on the rate card.")?.cents = cents as u32;
                self.desk = Desk::new(items);
                Ok("true".into())
            }
            "deal-check" => {
                let (answers, wrong) = self.desk.check(index(1)? as u64, index(2)? as u32);
                Ok(format!(r#"{{"answers":{answers},"wrong":{wrong}}}"#))
            }
            "deal" => {
                let deal = Deal { term: index(1)?, discount: index(2)? as u32, billing: index(3)?, lines: words[4..].iter().map(|w| line(w)).collect::<Option<_>>().ok_or("A line is not complete.")? };
                let fits = deal.term < deal::TERMS.len() && deal.discount <= deal::TOP_DISCOUNT && deal.billing < deal::BILLING.len() && deal.lines.len() <= deal::LINES;
                if !fits || deal.lines.iter().any(|l| l.item >= self.desk.items.len() || l.increase > deal::TOP_INCREASE) {
                    return Err("That is not on the rate card.".into());
                }
                if deal.lines.iter().any(|l| !(1..=deal::MOST).contains(&l.quantity)) {
                    return Err("Enter a whole number from 1 to 9,999.".into());
                }
                self.deal(&deal)
            }
            _ => Err("Unknown request.".into()),
        }
    }

    fn rate_card(&self) -> String {
        let weights = |m: &Matrix| (m.cells.len(), m.cells.iter().filter(|w| **w != 0.0).count());
        let model = &self.desk.model;
        let parts = model.blocks.iter().flat_map(|b| {
            let heads = b.heads.iter().flat_map(|h| [&h.query, &h.key, &h.value, &h.output]);
            heads.chain([&b.ffn.gate, &b.ffn.value, &b.ffn.output])
        });
        let (all, used) = parts.chain([&model.embed, &model.position]).map(weights).fold((0, 0), |a, b| (a.0 + b.0, a.1 + b.1));
        format!(
            r#"{{"items":{},"terms":{},"billing":{},"tiers":{},"increase":{},"weights":{all},"used":{used},"heads":{}}}"#,
            list(&self.desk.items, |i| format!(r#"{{"name":{},"unit":{},"cents":{},"recurring":{},"tiered":{}}}"#, text(i.name), text(i.unit), i.cents, i.recurring, i.tiered)),
            list(&deal::TERMS, |t| format!(r#"{{"name":{},"months":{},"off":{}}}"#, text(t.0), t.1, t.2)),
            list(&deal::BILLING, |b| format!(r#"{{"name":{},"months":{}}}"#, text(b.0), b.1)),
            list(&deal::TIERS, |t| format!(r#"{{"from":{},"off":{}}}"#, t.0, t.1)),
            deal::TOP_INCREASE,
            list(model.blocks.iter().flat_map(|b| &b.heads), |h| text(&h.name)),
        )
    }

    /// The answers, as text because they can be longer than a JavaScript number holds, with every attention weight that isn't zero as [token, head, source, share].
    fn deal(&self, deal: &Deal) -> Result<String, String> {
        let (answers, trace) = self.desk.answer(deal)?;
        let mut reads = vec![];
        for (t, heads) in trace.attention.iter().enumerate() {
            for (h, shares) in heads.iter().enumerate() {
                reads.extend(shares.iter().enumerate().skip(1).filter(|(_, w)| **w != 0.0).map(|(i, w)| format!("[{t},{h},{i},{}]", number(*w))));
            }
        }
        let names = self.desk.channels();
        Ok(format!(
            r#"{{"answers":{},"tokens":{},"reads":[{}],"state":{}}}"#,
            list(&answers, |a| format!(r#"{{"token":{},"output":"{}","right":{}}}"#, a.token, a.output(), a.right())),
            list(self.desk.tokens(deal), |t| text(&self.desk.model.vocab[t])),
            reads.join(","),
            list(&trace.state, |row| {
                let named = row.iter().enumerate().filter(|(_, x)| **x != 0.0);
                format!("{{{}}}", named.map(|(c, x)| format!("{}:{}", text(names[c]), number(*x))).collect::<Vec<_>>().join(","))
            }),
        ))
    }

    fn describe(&self) -> String {
        format!(
            r#"{{"products":{},"terms":{},"tiers":{}}}"#,
            list(&self.sheet.products, |p| format!(r#"{{"name":{},"cents":{}}}"#, text(&p.name), p.cents)),
            list(&self.sheet.terms, |t| format!(r#"{{"name":{},"off":{},"months":{}}}"#, text(&t.name), t.off, t.months)),
            list(&self.sheet.tiers, |t| format!(r#"{{"from":{},"off":{}}}"#, t.from, t.off)),
        )
    }

    fn weights(&mut self) -> String {
        let total: usize = tensors(&mut self.compiled.model).iter().map(|t| t.1.cells.len()).sum();
        let mut out = vec![];
        for (t, (group, matrix, name)) in tensors(&mut self.original.model).into_iter().enumerate() {
            for (c, w) in matrix.cells.iter().enumerate().filter(|(_, w)| **w != 0.0) {
                let label = name(c / matrix.cols, c % matrix.cols);
                out.push(format!(r#"{{"tensor":{t},"cell":{c},"group":{},"name":{},"value":{}}}"#, text(&group), text(&label), number(*w)));
            }
        }
        format!(r#"{{"total":{total},"weights":[{}]}}"#, out.join(","))
    }

    fn quote(&self, product: usize, quantity: u32, term: usize) -> String {
        let (output, trace) = check::quote(&self.compiled, product, quantity, term);
        let expected = calculate(&self.sheet, product, quantity, term);
        let tokens = self.compiled.rows.iter().copied().chain(self.compiled.question(product, quantity, term));
        let state = list(&trace.state, |row| {
            let named = row.iter().enumerate().filter(|(_, x)| **x != 0.0);
            format!("{{{}}}", named.map(|(c, x)| format!("{}:{}", text(CHANNELS[c]), number(*x))).collect::<Vec<_>>().join(","))
        });
        format!(
            r#"{{"output":{},"expected":{expected},"right":{},"tokens":{},"attention":{},"state":{state}}}"#,
            number(output),
            check::matches(output, expected),
            list(tokens, |t| text(&self.compiled.model.vocab[t])),
            list(&trace.attention, |heads| list(heads, |weights| list(weights, |w| number(*w)))),
        )
    }

    fn check(&self, product: usize, term: usize) -> String {
        let wrong = check::check(&self.sheet, &self.compiled, product, term);
        let mut ranges: Vec<(u32, u32)> = vec![];
        for w in &wrong {
            match ranges.last_mut() {
                Some(last) if last.1 + 1 == w.quantity => last.1 = w.quantity,
                _ => ranges.push((w.quantity, w.quantity)),
            }
        }
        let gap = |w: &&check::Wrong| if w.model.is_finite() { (w.model - w.expected as f64).abs() } else { f64::INFINITY };
        let worst = wrong.iter().max_by(|a, b| gap(a).total_cmp(&gap(b)));
        let worst = worst.map_or("null".into(), |w| format!(r#"{{"quantity":{},"model":{},"expected":{}}}"#, w.quantity, number(w.model), w.expected));
        format!(r#"{{"checked":{MAX_QUANTITY},"wrong":{},"worst":{worst},"ranges":{}}}"#, wrong.len(), list(ranges, |r| format!("[{},{}]", r.0, r.1)))
    }
}
