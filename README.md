# Price sheet transformer

Turns a price sheet into a small transformer. The weights are calculated from the sheet, not trained.

It shows how attention can look something up: one head finds the product's price, one finds the term, and one finds the volume tier. For real quotes, an ordinary formula is simpler and faster.

## Use it

Needs Rust. There are no other packages.

```bash
cargo run --release -- quote sheet.csv Pro 250 2-year
```

Price every product, term and quantity from 1 to 9,999, and compare each one with an ordinary calculator:

```bash
cargo run --release -- check sheet.csv
```

To see the web page, open `demo.html` in a browser. To rebuild it after a change, you need Python 3 and Rust's web target (`rustup target add wasm32-unknown-unknown`):

```bash
./build.sh
```

## The price sheet

`sheet.csv` is an invented example.

```
kind,name,value,months
product,Pro,49.00
term,2-year,8%,24
tier,200,12%
```

- Prices are per seat per month.
- A tier starts at the quantity given. Its discount applies to every seat.
- Discounts are whole percentages. The term discount applies after the volume discount.
- A sheet can have up to 12 products, 12 terms and 12 tiers.

## How it works

The model reads the sheet's rows, then a question such as `Pro 0 2 5 0 seats 2-year term =`. Only the row tokens hold prices, so the question can't be answered without looking them up.

| Block | Attention | Feed-forward layer |
|---|---|---|
| 1 | Finds the product's row. Finds the term's row. | Multiplies each digit by its place |
| 2 | Collects the eight question tokens | Price × quantity. Months × term discount. |
| 3 | Finds the volume tier | Adds the volume discount |
| 4 | None | Multiplies everything into the total |

- **Finding a row by name:** each row has a number, and a row scores `2 × asked × row − row²`. The matching row always scores highest.
- **Finding a tier:** each tier is a straight line in the quantity. The next tier's line takes the lead half a seat before that tier starts.
- **Exact lookups:** this is ordinary softmax. The winning row leads by at least 1,000, and `exp(-1000)` is exactly 0 in 64-bit numbers.
- **Multiplying:** each feed-forward unit computes `ReLU(a) × b`.
- **Exact totals:** every value is a whole number below 2^53, or an eighth of one. Sheets that could go over the limit are refused.

It is a decoder-only transformer with a causal mask and residual connections. It leaves out layer norm, and it answers with a number, not text. Rounding to cents happens after the model.

## Code

| File | Job |
|---|---|
| `src/sheet.rs` | Reads the price sheet |
| `src/compile.rs` | Calculates the weights |
| `src/model.rs` | Runs the transformer. Knows nothing about prices. |
| `src/calculator.rs` | The ordinary calculation used as the check |
| `src/check.rs` | Compares the two |
| `src/session.rs`, `src/web.rs`, `page/` | The web page |

```bash
cargo test
```

## Related work

The idea of calculating weights isn't new. [transformer-vm](https://github.com/Percepta-Core/transformer-vm) and [wsp-compiler](https://github.com/ahmedehabb/wsp-compiler) compile general programs into transformers, and [weight-space-programming](https://github.com/ctrimm/weight-space-programming) writes US benefit formulas as small networks. This project uses none of their code.
