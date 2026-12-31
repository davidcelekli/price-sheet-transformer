# Price sheet transformer

A small transformer that fills in an order form, and shows where every amount came from. Its weights are calculated from the price list, not trained.

![An order form between its rate card and its totals. Light runs from the software seat price and its discounts, through one line, to the total contract value.](docs/order-form.png)

**[Try it in your browser](https://davidcelekli.github.io/price-sheet-transformer/)**

The page is one file and sends your prices and deals nowhere. You can also download `index.html` and open it offline.

- **Order form:** choose any amount and follow it back to the prices, discounts and terms the model read. Change a price and you change one weight.
- **Step inside:** follow one quote through the model in 3D.
- **How it works:** a four-minute interactive film on attention, heads and weights, told with a quote.
- **Break it:** change a weight and see which quotes go wrong.
- **Repair game:** one weight is wrong. Find it from the quotes it spoils. There is a new puzzle every day.
- **Prices:** use your own price sheet. It stays in the page.

This is a teaching tool. For real quotes, an ordinary formula is simpler and faster.

## Two models

| | One quote | Order form |
|---|---|---|
| Prices | Seats, with volume tiers and terms | Seats, platform fee, usage, credits, hardware, services, one-time fees |
| Answers | The total | Up to 8 lines, contract value, annual and monthly recurring, due at signing, invoices for 3 years |
| Size | 4 blocks, 4 heads | 6 blocks, 7 heads |
| Weights that aren't zero | 208 of 4,212 | 682 of 24,648 |
| Checked against an ordinary calculator | All 149,985 quotes in the sample sheet | A sample, because there are too many deals to check them all |

For the order form, the tests check every item at every quantity from 1 to 9,999 for each contract length, at one extra discount, up to the size limit. That is 186,230 lines. They also check 4,000 made-up deals. No amount was wrong. The page can check 1,000 more at a time.

## Use it

Needs Rust. There are no other packages.

```bash
cargo run --release -- quote sheet.csv Pro 250 2-year
```

Price every product, term and quantity from 1 to 9,999, and compare each one with an ordinary calculator:

```bash
cargo run --release -- check sheet.csv
```

To rebuild the page after a change, you need Python 3 and Rust's web target (`rustup target add wasm32-unknown-unknown`):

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

## How the one-quote model works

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

## How the order-form model works

It reads the rate card, then the deal terms, then the lines, then the words of the summary. An answer comes after each `=` and after each summary word.

| Block | Attention | Feed-forward layer |
|---|---|---|
| 1 | Finds each item's row. Finds the term's row. | Multiplies each digit by its place |
| 2 | Each `=` collects its line's item, its digits and the deal terms | Price × quantity. Term × extra discount. Months to count. |
| 3 | Finds the volume tier | Splits recurring from one-time |
| 4 and 5 | None | Applies the volume, term and extra discounts |
| 6 | One head reads all eight lines at once and adds them up | Multiplies by the months each summary word counts |

- **Adding up:** the last head gives each of the eight lines a share of exactly 1/8, then multiplies by 8.
- **Years:** the months that fall in a year come from two units, `ReLU(months − start)` minus `ReLU(months − start − 12)`.
- **Limit:** amounts are whole hundred-millionths of a dollar. A deal over about $90 million is refused, because 64-bit numbers could no longer hold it exactly.
- **Rules:** the term and extra discounts apply to recurring charges only. One-time charges fall due at signing. Totals are added before rounding, so they can differ by a cent from the rounded lines.

## What is left out

Both are decoder-only transformers with a causal mask and residual connections. They leave out layer norm, and they answer with a number, not text. Rounding to cents happens after the model.

## Code

| File | Job |
|---|---|
| `src/sheet.rs` | Reads the price sheet |
| `src/compile.rs` | Calculates the one-quote weights |
| `src/deal.rs` | Calculates the order-form weights |
| `src/model.rs` | Runs the transformer. Knows nothing about prices. |
| `src/calculator.rs` | The ordinary calculation used as the check |
| `src/check.rs` | Compares the two for every quote |
| `src/session.rs`, `src/web.rs`, `page/` | The web page |

```bash
cargo test
```

## Related work

The idea of calculating weights isn't new. [transformer-vm](https://github.com/Percepta-Core/transformer-vm) and [wsp-compiler](https://github.com/ahmedehabb/wsp-compiler) compile general programs into transformers, and [weight-space-programming](https://github.com/ctrimm/weight-space-programming) writes US benefit formulas as small networks. This project uses none of their code.

## Licence

[MIT](LICENSE)
