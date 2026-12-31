//! A decoder-only transformer: token and position embeddings, blocks of softmax attention and a
//! gated feed-forward layer, residual connections and a causal mask. It has no layer norm.
//! This file knows nothing about prices.

#[derive(Clone, Debug)]
pub struct Matrix {
    pub rows: usize,
    pub cols: usize,
    pub cells: Vec<f64>,
}
impl Matrix {
    pub fn new(cols: usize, rows: Vec<Vec<f64>>) -> Self {
        assert!(rows.iter().all(|row| row.len() == cols));
        Matrix { rows: rows.len(), cols, cells: rows.concat() }
    }
    pub fn row(&self, i: usize) -> &[f64] {
        &self.cells[i * self.cols..(i + 1) * self.cols]
    }
}

#[derive(Clone, Debug)]
pub struct Head {
    pub name: String,
    pub query: Matrix,
    pub key: Matrix,
    pub value: Matrix,
    pub output: Matrix,
}
/// Each hidden unit computes ReLU(gate . x) * (value . x), and the output matrix adds it back.
#[derive(Clone, Debug)]
pub struct FeedForward {
    pub names: Vec<String>,
    pub gate: Matrix,
    pub value: Matrix,
    pub output: Matrix,
}
#[derive(Clone, Debug)]
pub struct Block {
    pub heads: Vec<Head>,
    pub ffn: FeedForward,
}
#[derive(Clone, Debug)]
pub struct Model {
    pub channels: Vec<String>,
    pub vocab: Vec<String>,
    pub embed: Matrix,
    pub position: Matrix,
    pub blocks: Vec<Block>,
    pub readout: Vec<f64>,
}

/// Skipping zero weights changes the speed, not the result.
struct Sparse(Vec<(usize, usize, f64)>, usize);
impl Sparse {
    fn new(m: &Matrix) -> Self {
        let cells = m.cells.iter().enumerate().filter(|(_, w)| **w != 0.0);
        Sparse(cells.map(|(i, w)| (i / m.cols, i % m.cols, *w)).collect(), m.rows)
    }
    fn add(&self, x: &[f64], out: &mut [f64]) {
        for &(row, col, w) in &self.0 {
            out[row] += w * x[col];
        }
    }
    fn set(&self, x: &[f64], out: &mut Vec<f64>) {
        out.clear();
        out.resize(self.1, 0.0);
        self.add(x, out);
    }
}

struct FastHead {
    query: Sparse,
    key: Sparse,
    value: Sparse,
    output: Sparse,
    /// Keys and values of the tokens read so far, one row per token.
    keys: Vec<f64>,
    values: Vec<f64>,
}
struct FastBlock {
    heads: Vec<FastHead>,
    gate: Sparse,
    value: Sparse,
    output: Sparse,
}

#[derive(Default, Clone, Debug)]
pub struct Trace {
    /// attention[token][head] lists the weight on each earlier token, heads counted across blocks.
    pub attention: Vec<Vec<Vec<f64>>>,
    /// The vector of each token after the last block.
    pub state: Vec<Vec<f64>>,
}

/// Reads tokens one at a time. The causal mask means earlier tokens never change, so their keys
/// and values are kept, as in any language model with a key-value cache.
pub struct Runner<'a> {
    model: &'a Model,
    blocks: Vec<FastBlock>,
    length: usize,
    last: Vec<f64>,
    a: Vec<f64>,
    b: Vec<f64>,
    scores: Vec<f64>,
    pub trace: Option<Trace>,
}

impl<'a> Runner<'a> {
    pub fn new(model: &'a Model) -> Self {
        let head = |h: &Head| FastHead {
            query: Sparse::new(&h.query),
            key: Sparse::new(&h.key),
            value: Sparse::new(&h.value),
            output: Sparse::new(&h.output),
            keys: vec![],
            values: vec![],
        };
        let blocks = model.blocks.iter().map(|b| FastBlock {
            heads: b.heads.iter().map(head).collect(),
            gate: Sparse::new(&b.ffn.gate),
            value: Sparse::new(&b.ffn.value),
            output: Sparse::new(&b.ffn.output),
        });
        Runner {
            model,
            blocks: blocks.collect(),
            length: 0,
            last: vec![],
            a: vec![],
            b: vec![],
            scores: vec![],
            trace: None,
        }
    }

    pub fn length(&self) -> usize {
        self.length
    }

    /// Forgets every token after the first `length`.
    pub fn rewind(&mut self, length: usize) {
        assert!(length <= self.length);
        self.length = length;
        for head in self.blocks.iter_mut().flat_map(|b| &mut b.heads) {
            head.keys.truncate(length * head.key.1);
            head.values.truncate(length * head.value.1);
        }
    }

    pub fn read(&mut self, token: usize) {
        let position = self.model.position.row(self.length);
        let mut x: Vec<f64> = self.model.embed.row(token).iter().zip(position).map(|(a, b)| a + b).collect();
        let mut maps = vec![];
        for block in &mut self.blocks {
            let input = x.clone();
            for head in &mut block.heads {
                head.key.set(&input, &mut self.a);
                head.keys.extend_from_slice(&self.a);
                head.value.set(&input, &mut self.a);
                head.values.extend_from_slice(&self.a);
                head.query.set(&input, &mut self.a);
                let query = &self.a;
                self.scores.clear();
                self.scores.extend(head.keys.chunks_exact(query.len()).map(|key| key.iter().zip(query).map(|(k, q)| k * q).sum::<f64>()));
                softmax(&mut self.scores);
                self.b.clear();
                self.b.resize(head.value.1, 0.0);
                for (w, value) in self.scores.iter().zip(head.values.chunks_exact(head.value.1)) {
                    if *w == 0.0 {
                        continue;
                    }
                    for (sum, v) in self.b.iter_mut().zip(value) {
                        *sum += w * v;
                    }
                }
                head.output.add(&self.b, &mut x);
                if self.trace.is_some() {
                    maps.push(self.scores.clone());
                }
            }
            block.gate.set(&x, &mut self.a);
            block.value.set(&x, &mut self.b);
            for (hidden, gate) in self.b.iter_mut().zip(&self.a) {
                *hidden *= gate.max(0.0);
            }
            block.output.add(&self.b, &mut x);
        }
        if let Some(trace) = &mut self.trace {
            trace.attention.push(maps);
            trace.state.push(x.clone());
        }
        self.length += 1;
        self.last = x;
    }

    /// The number the model gives after the last token.
    pub fn output(&self) -> f64 {
        self.read_off(&self.model.readout)
    }
    /// Any other number held after the last token.
    pub fn read_off(&self, weights: &[f64]) -> f64 {
        self.last.iter().zip(weights).map(|(x, w)| x * w).sum()
    }
}

fn softmax(scores: &mut [f64]) {
    let top = scores.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let mut total = 0.0;
    for score in scores.iter_mut() {
        // exp() of anything below -746 is exactly 0 in 64 bits, and slow to work out.
        let gap = *score - top;
        *score = if gap < -746.0 { 0.0 } else { gap.exp() };
        total += *score;
    }
    for score in scores {
        *score /= total;
    }
}
