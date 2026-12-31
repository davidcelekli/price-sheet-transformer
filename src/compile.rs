use crate::model::{Block, FeedForward, Head, Matrix, Model};
use crate::sheet::{MAX_QUANTITY, Sheet};

/// What each number in a token's vector means.
pub const CHANNELS: [&str; 36] = [
    "one", "is start", "is product row", "is term row", "is tier row", "is question", "is end",
    "product row id", "product row -id²", "product asked id", "is product asked",
    "term row id", "term row -id²", "term asked id", "is term asked",
    "tier slope", "tier offset",
    "price", "months", "term keep %", "tier keep %",
    "digit", "place value",
    "found price", "found months", "found term keep %", "digit value",
    "quote price", "quote months", "quote term keep %", "quantity",
    "price × quantity", "months × term keep %", "found tier keep %", "all factors", "total",
];
const WIDTH: usize = CHANNELS.len();

/// Softmax turns a score gap of 1,000 into exp(-1000), which a 64-bit number stores as exactly 0.
/// Every calculated gap is at least this large, so a lookup reads one row and nothing else.
pub const GAP: f64 = 1000.0;

pub type Weights<'a> = &'a [(&'a str, f64)];

/// Builds weight matrices from the names of the channels they read and write.
pub struct Space<'a>(pub &'a [&'static str]);
impl Space<'_> {
    pub fn channel(&self, name: &str) -> usize {
        self.0.iter().position(|c| *c == name).unwrap_or_else(|| panic!("no channel called {name}"))
    }
    pub fn vector(&self, weights: Weights) -> Vec<f64> {
        let mut out = vec![0.0; self.0.len()];
        for (name, w) in weights {
            out[self.channel(name)] = *w;
        }
        out
    }
    pub fn matrix(&self, rows: &[Weights]) -> Matrix {
        Matrix::new(self.0.len(), rows.iter().map(|row| self.vector(row)).collect())
    }
    /// An output matrix: column i writes to channel `to[i]`.
    pub fn writes(&self, to: &[&str], w: f64) -> Matrix {
        let rows = self.0.iter().map(|name| to.iter().map(|t| if t == name { w } else { 0.0 }).collect());
        Matrix::new(to.len(), rows.collect())
    }
    /// A value matrix that copies the named channels.
    pub fn copies(&self, from: &[&str]) -> Matrix {
        Matrix::new(self.0.len(), from.iter().map(|name| self.vector(&[(name, 1.0)])).collect())
    }

    /// Scores each row by -(asked id - row id)², leaving out the part that is the same for every row.
    /// Tokens that ask nothing read the start token, which holds no values.
    pub fn lookup(&self, name: &str, kind: &str, from: &[&str], to: &[&str]) -> Head {
        let (asked, is_asked) = (format!("{kind} asked id"), format!("is {kind} asked"));
        let (id, square, is_row) = (format!("{kind} row id"), format!("{kind} row -id²"), format!("is {kind} row"));
        Head {
            name: name.into(),
            query: self.matrix(&[&[(&asked, 2.0 * GAP)], &[(&is_asked, GAP)], &[("one", GAP)], &[("one", GAP), (&is_asked, -2.0 * GAP)]]),
            key: self.matrix(&[&[(&id, 1.0)], &[(&square, 1.0)], &[(&is_row, 1.0), ("is start", 1.0), ("one", -1.0)], &[("is start", 1.0)]]),
            value: self.copies(from),
            output: self.writes(to, 1.0),
        }
    }
}
const SPACE: Space = Space(&CHANNELS);
pub fn channel(name: &str) -> usize {
    SPACE.channel(name)
}
fn vector(weights: Weights) -> Vec<f64> {
    SPACE.vector(weights)
}
fn matrix(rows: &[Weights]) -> Matrix {
    SPACE.matrix(rows)
}
fn writes(to: &[&str], w: f64) -> Matrix {
    SPACE.writes(to, w)
}
fn copies(from: &[&str]) -> Matrix {
    SPACE.copies(from)
}
fn lookup(name: &str, kind: &str, from: &[&str], to: &[&str]) -> Head {
    SPACE.lookup(name, kind, from, to)
}

/// One gated unit per product: out = ReLU(a) * b. Every value here is zero or more.
fn multiply(units: &[(&str, &str, &str)]) -> FeedForward {
    let to: Vec<&str> = units.iter().map(|u| u.2).collect();
    FeedForward {
        names: to.iter().map(|s| s.to_string()).collect(),
        gate: copies(&units.iter().map(|u| u.0).collect::<Vec<_>>()),
        value: copies(&units.iter().map(|u| u.1).collect::<Vec<_>>()),
        output: writes(&to, 1.0),
    }
}

#[derive(Clone, Debug)]
pub struct Compiled {
    pub model: Model,
    /// The start token and every row of the sheet. These come before each question.
    pub rows: Vec<usize>,
    products: Vec<usize>,
    terms: Vec<usize>,
    digits: Vec<usize>,
    seats: usize,
    word: usize,
    end: usize,
}
impl Compiled {
    /// For example: Pro 0 2 5 0 seats 2-year term =
    pub fn question(&self, product: usize, quantity: u32, term: usize) -> [usize; 9] {
        assert!((1..=MAX_QUANTITY).contains(&quantity));
        let digit = |place: u32| self.digits[(quantity / place % 10) as usize];
        [self.products[product], digit(1000), digit(100), digit(10), digit(1), self.seats, self.terms[term], self.word, self.end]
    }
}

pub fn compile(sheet: &Sheet) -> Result<Compiled, String> {
    let price = sheet.products.iter().map(|p| u128::from(p.cents)).max().unwrap_or(0);
    let months = sheet.terms.iter().map(|t| u128::from(t.months)).max().unwrap_or(0);
    if price * u128::from(MAX_QUANTITY) * months * 10_000 > 1 << 53 {
        return Err("These prices are too high: the largest quote would no longer be exact.".into());
    }

    let mut vocab: Vec<String> = vec![];
    let mut embed: Vec<Vec<f64>> = vec![];
    let mut token = |name: String, weights: Weights| {
        let mut row = vector(weights);
        row[channel("one")] = 1.0;
        vocab.push(name);
        embed.push(row);
        vocab.len() - 1
    };

    let mut rows = vec![token("start".into(), &[("is start", 1.0)])];
    for (i, p) in sheet.products.iter().enumerate() {
        let id = (i + 1) as f64;
        rows.push(token(
            format!("{} row", p.name),
            &[("is product row", 1.0), ("product row id", id), ("product row -id²", -id * id), ("price", p.cents.into())],
        ));
    }
    for (i, t) in sheet.terms.iter().enumerate() {
        let id = (i + 1) as f64;
        rows.push(token(
            format!("{} row", t.name),
            &[("is term row", 1.0), ("term row id", id), ("term row -id²", -id * id), ("months", t.months.into()), ("term keep %", (100 - t.off).into())],
        ));
    }
    // Each tier is a straight line in the quantity. A tier's line passes the one before it half a unit before the tier starts.
    let mut offset = 0.0;
    for (i, t) in sheet.tiers.iter().enumerate() {
        if i > 0 {
            offset -= f64::from(t.from) - 0.5;
        }
        rows.push(token(
            format!("{}+ row", t.from),
            &[("is tier row", 1.0), ("tier slope", i as f64), ("tier offset", offset), ("tier keep %", (100 - t.off).into())],
        ));
    }
    let asked = |i: usize| (i + 1) as f64;
    let products = sheet.products.iter().enumerate();
    let products = products.map(|(i, p)| token(p.name.clone(), &[("is question", 1.0), ("is product asked", 1.0), ("product asked id", asked(i))])).collect();
    let terms = sheet.terms.iter().enumerate();
    let terms = terms.map(|(i, t)| token(t.name.clone(), &[("is question", 1.0), ("is term asked", 1.0), ("term asked id", asked(i))])).collect();
    let digits = (0..10).map(|d| token(d.to_string(), &[("is question", 1.0), ("digit", f64::from(d))])).collect();
    let seats = token("seats".into(), &[("is question", 1.0)]);
    let word = token("term".into(), &[("is question", 1.0)]);
    let end = token("=".into(), &[("is end", 1.0)]);

    let position = (0..rows.len() + 9).map(|i| match i.checked_sub(rows.len() + 1) {
        Some(place @ 0..=3) => vector(&[("place value", [1000.0, 100.0, 10.0, 1.0][place])]),
        _ => vector(&[]),
    });
    let position = Matrix::new(WIDTH, position.collect());

    let collect = Head {
        // Reads all eight question tokens equally, so each weight is exactly 1/8. The output multiplies by 8.
        name: "Collect the question".into(),
        query: matrix(&[&[("is end", GAP)], &[("one", GAP), ("is end", -GAP)]]),
        key: matrix(&[&[("is question", 1.0)], &[("is start", 1.0)]]),
        value: copies(&["found price", "found months", "found term keep %", "digit value"]),
        output: writes(&["quote price", "quote months", "quote term keep %", "quantity"], 8.0),
    };
    let tier = Head {
        name: "Find the volume tier".into(),
        query: matrix(&[&[("quantity", 2.0 * GAP)], &[("is end", 2.0 * GAP)], &[("one", GAP)], &[("one", GAP), ("is end", -2.0 * GAP)]]),
        key: matrix(&[&[("tier slope", 1.0)], &[("tier offset", 1.0)], &[("is tier row", 1.0), ("is start", 1.0), ("one", -1.0)], &[("is start", 1.0)]]),
        value: copies(&["tier keep %"]),
        output: writes(&["found tier keep %"], 1.0),
    };
    let blocks = vec![
        Block {
            heads: vec![
                lookup("Find the product", "product", &["price"], &["found price"]),
                lookup("Find the term", "term", &["months", "term keep %"], &["found months", "found term keep %"]),
            ],
            ffn: multiply(&[("digit", "place value", "digit value")]),
        },
        Block {
            heads: vec![collect],
            ffn: multiply(&[("quote price", "quantity", "price × quantity"), ("quote months", "quote term keep %", "months × term keep %")]),
        },
        Block { heads: vec![tier], ffn: multiply(&[("found tier keep %", "months × term keep %", "all factors")]) },
        Block { heads: vec![], ffn: multiply(&[("price × quantity", "all factors", "total")]) },
    ];
    let model = Model {
        channels: CHANNELS.iter().map(|c| c.to_string()).collect(),
        embed: Matrix::new(WIDTH, embed),
        vocab,
        position,
        blocks,
        readout: vector(&[("total", 1.0)]),
    };
    Ok(Compiled { model, rows, products, terms, digits, seats, word, end })
}
