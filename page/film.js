/**
 * The film in "How it works". Every frame is drawn from the time and the current quote, so it can be
 * paused, dragged and changed. The numbers come from the model, or from the small training run below.
 */
let high = 480;
const film = { t: 0, playing: false, speed: 1, voice: false, knob: null, chapters: [], end: 0, last: 0, said: -1, wait: false };
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
const mix = (a, b, t) => a + (b - a) * t;
const dollars = (cents) => money(cents / 100);

/** Softmax over -strength × distance², which is the score the product head uses. Its own strength is 1,000. */
function match(asked, count, strength) {
  const scores = Array.from({ length: count }, (_, i) => -strength * (i - asked) ** 2);
  const powers = scores.map(Math.exp), sum = powers.reduce((a, b) => a + b);
  return { scores, shares: powers.map((p) => p / sum) };
}
/** Learns up to five prices from order totals alone, with plain gradient descent. */
const ROUNDS = 120;
function train(products) {
  const random = randomFrom("training"), truth = products.slice(0, 5).map((p) => p.cents / 100), top = Math.max(...truth);
  const order = () => { const x = truth.map(() => Math.floor(random() * 4)); if (!x.some(Boolean)) x[0] = 1; return x; };
  const sum = (x, w) => x.reduce((a, n, i) => a + n * w[i], 0);
  const tests = Array.from({ length: 40 }, order);
  let w = truth.map(() => random() * top);
  const rounds = [];
  for (let r = 0; r <= ROUNDS; r++) {
    const batch = Array.from({ length: 8 }, order);
    rounds.push({ w, order: batch[0], guess: sum(batch[0], w), total: sum(batch[0], truth), error: tests.reduce((a, x) => a + Math.abs(sum(x, w) - sum(x, truth)), 0) / tests.length });
    const slope = w.map((_, i) => batch.reduce((a, x) => a + (sum(x, w) - sum(x, truth)) * x[i], 0) / batch.length);
    w = w.map((x, i) => x - 0.05 * slope[i]);
  }
  return { truth, rounds, names: products.slice(0, 5).map((p) => p.name) };
}
const memo = new Map();
const remember = (key, make) => { if (!memo.has(key)) { if (memo.size > 400) memo.clear(); memo.set(key, make()); } return memo.get(key); };
const priceOf = (q) => remember(`${q.product} ${q.term} ${q.seats}`, () => healthy(`quote ${q.product} ${q.term} ${q.seats}`));
/** Quotes from the model with one price weight changed. The weight is put back straight away. */
function changedPrices(quotes, cents) {
  return remember(`changed ${asked.product} ${cents} ${quotes.map((q) => [q.product, q.term, q.seats])}`, () => {
    const w = weights.weights[weightAt("Token", `${sheet.products[asked.product].name} row: price`)];
    ask(`set ${w.tensor} ${w.cell} ${cents}`);
    try { return quotes.map((q) => ask(`quote ${q.product} ${q.term} ${q.seats}`)); } finally { ask("reset"); }
  });
}

// Drawing
let pen, tall = false;
function type(text, x, y, size, { color = WHITE, alpha = 1, align = "left", weight = 500, room = 9999 } = {}) {
  if (alpha <= 0.01) return 0;
  pen.textAlign = align; pen.textBaseline = "middle";
  do pen.font = `${weight} ${size}px ${FACE}`; while (pen.measureText(text).width > room && (size -= 0.5) > 8);
  pen.fillStyle = css(color, alpha);
  pen.fillText(text, x, y);
  return pen.measureText(text).width;
}
const fill = (x, y, w, h, color, alpha) => { if (w > 0 && alpha > 0.01) { pen.fillStyle = css(color, alpha); pen.fillRect(x, y, w, h); } };
const halves = () => tall ? [{ x: 0, y: 0, w: 400, h: 236 }, { x: 0, y: 254, w: 400, h: 236 }] : [{ x: 0, y: 0, w: 585, h: high }, { x: 615, y: 0, w: 585, h: high }];
/** A pane of glass with a heading. Returns the space inside it. */
function glass({ x, y, w, h }, heading, alpha = 1) {
  if (alpha <= 0.01) return { x, y, w, h };
  pen.fillStyle = `rgba(10,24,20,${0.85 * alpha})`; pen.fillRect(x, y, w, h);
  const rim = pen.createLinearGradient(0, y, 0, y + h);
  rim.addColorStop(0, css(MINT, 0.2 * alpha)); rim.addColorStop(1, css(MINT, 0.75 * alpha));
  pen.strokeStyle = rim; pen.lineWidth = 1.5; pen.strokeRect(x, y, w, h);
  const pad = tall ? 14 : 28, top = tall ? 32 : 56;
  type(heading, x + pad, y + (tall ? 18 : 34), tall ? 15 : 21, { color: MINT, alpha, room: w - pad * 2 });
  return { x: x + pad, y: y + top, w: w - pad * 2, h: h - top - (tall ? 8 : 20) };
}
/** Rows of text in columns. `at` gives each column's position from 0 to 1. */
function table({ x, y, w, h }, at, rows, size = tall ? 15 : 22, most = tall ? 28 : 52) {
  const gap = Math.min(most, h / rows.length);
  rows.forEach(({ cells, alpha = 1, colors = [], mark = 0 }, i) => {
    const mid = y + gap * (i + 0.5);
    fill(x - 8, mid - gap * 0.44, w + 16, gap * 0.88, MINT, mark * 0.13);
    cells.forEach((text, c) => {
      const right = c === cells.length - 1 && c > 0, next = right ? at[c - 1] + 0.12 : at[c + 1] ?? 1;
      if (typeof text === "function") text(x + w * at[c], mid, gap);
      else type(text, x + w * (right ? 1 : at[c]), mid, Math.min(size, gap * 0.62), { alpha, color: colors[c] ?? WHITE, align: right ? "right" : "left", room: w * (right ? 1 - next : next - at[c] - 0.02) });
    });
  });
  return gap;
}
/** Small boxed words that wrap. Returns the middle of each one. */
function chips(words, x, y, w, size, look) {
  const start = x, high = size * 1.75, places = [];
  words.forEach((word, i) => {
    pen.font = `500 ${size}px ${FACE}`;
    const wide = Math.max(size * 1.7, pen.measureText(word).width + size);
    if (x + wide > start + w) { x = start; y += high + size * 0.5; }
    const { alpha = 1, color = WHITE, from } = look(i), to = [x + wide / 2, y + high / 2], move = from ? ease(alpha) : 1;
    const [cx, cy] = from ? [mix(from[0], to[0], move), mix(from[1], to[1], move)] : to;
    pen.strokeStyle = css(color, 0.6 * alpha); pen.lineWidth = 1; pen.strokeRect(cx - wide / 2, cy - high / 2, wide, high);
    type(word, cx, cy, size, { align: "center", alpha, color });
    places.push(to); x += wide + size * 0.45;
  });
  return { places, bottom: y + high };
}
const few = (rows, keep, most = tall ? 5 : 7) => {
  const from = rows.length <= most ? 0 : clamp(keep - (most >> 1), 0, rows.length - most);
  return rows.map((row, i) => [row, i]).slice(from, from + most);
};

// The script. Each line is a subtitle, and `draw` shows what it describes.
function script() {
  const q = priceOf(asked), last = q.tokens.length - 1, first = last - 8, v = (key, token = last) => value(q, key, token);
  const product = sheet.products[asked.product], term = sheet.terms[asked.term], seats = plain(asked.seats), digits = q.tokens.slice(first + 1, first + 5);
  const factors = v("all factors") / 10000, course = remember(`train ${csv}`, () => train(sheet.products));
  const higher = Math.round(product.cents * 1.2 / 100) * 100 || product.cents + 100;
  const other = (asked.product + 1) % sheet.products.length, later = (asked.term + 1) % sheet.terms.length;
  const samples = [asked, { ...asked, seats: 10 }, { ...asked, term: later, seats: 1000 }, { ...asked, product: other }];
  const strengthAt = (n) => 10 ** (n / 20 - 2), strict = 100;
  return [
    {
      title: "A quote becomes tokens",
      lines: [
        `A customer wants a quote: ${name()}.`,
        "A transformer doesn't see a form. It reads a row of small pieces, called tokens.",
        `The number of seats is split into digits: ${digits.slice(0, 3).join(", ")} and ${digits[3]}.`,
        `The price sheet goes in first, with one token for each row. That makes ${last + 1} tokens in all.`,
      ],
      draw({ on }) {
        const [a, b] = halves(), form = glass(a, "What you fill in", on(0)), read = glass(b, "What the model reads", on(1));
        const gap = form.h / 3, spot = [0, 1, 2].map((i) => [form.x + form.w * 0.62, form.y + gap * (i + 0.5)]);
        [["Product", product.name], ["Seats", seats], ["Term", term.name]].forEach(([label, text], i) => {
          type(label, form.x, spot[i][1], tall ? 15 : 22, { color: MINT, alpha: on(0) * 0.8 });
          pen.strokeStyle = css(MINT, 0.45 * on(0)); pen.lineWidth = 1; pen.strokeRect(form.x + form.w * 0.32, spot[i][1] - gap * 0.32, form.w * 0.68, gap * 0.64);
          type(text, form.x + form.w * 0.36, spot[i][1], tall ? 18 : 28, { alpha: on(0), room: form.w * 0.6 });
        });
        const size = tall ? 14 : 20, source = (i) => i === 0 ? spot[0] : i < 6 ? spot[1] : spot[2];
        type("Your question", read.x, read.y + size * 0.4, size * 0.85, { color: MINT, alpha: on(1) * 0.8 });
        const { bottom } = chips(q.tokens.slice(first), read.x, read.y + size * 1.3, read.w, size, (i) => ({ alpha: clamp(on(1) * 2.2 - i * 0.12), from: source(i), color: i > 0 && i < 5 && on(2) > 0.5 ? MINT : WHITE }));
        const rows = q.tokens.slice(0, first), shown = rows.length > 16 ? [...rows.slice(0, 15), `and ${rows.length - 15} more`] : rows, small = tall ? 11.5 : 17;
        type("The price sheet", read.x, bottom + size, size * 0.85, { color: MINT, alpha: on(3) * 0.8 });
        chips(shown, read.x, bottom + size * 1.8, read.w, small, (i) => ({ alpha: clamp(on(3) * 2.5 - i * 0.1) * 0.85 }));
      },
    },
    {
      title: "Every token is a list of numbers",
      lines: [
        "You see words. The model holds only numbers.",
        `The ${product.name} row holds its place in the list, ${asked.product + 1}, and its price in cents, ${plain(product.cents)}.`,
        `The word "${product.name}" in your question also holds ${asked.product + 1}. That is how the two will find each other.`,
        "Each list has empty places too. The next steps fill them in.",
      ],
      draw({ on }) {
        const [a, b] = halves(), left = glass(a, "What you see", on(0)), right = glass(b, "What the model holds", on(0));
        const rows = few(sheet.products, asked.product, tall ? 4 : 5), hit = (i) => i === asked.product;
        table({ ...left, h: left.h * 0.74 }, [0, 0.6], rows.map(([p, i]) => ({ cells: [p.name, dollars(p.cents)], alpha: on(0) * (hit(i) ? 1 : 0.6), mark: hit(i) ? on(1) : 0 })));
        type(`"${product.name}, please"`, left.x, left.y + left.h * 0.9, tall ? 16 : 24, { alpha: on(0), color: on(2) > 0.5 ? MINT : WHITE, room: left.w });
        const seen = (i) => on(0) * (hit(i) ? 1 : 0.6);
        table({ ...right, h: right.h * 0.74 }, [0, 0.36, 0.62], rows.map(([p, i]) => ({ cells: [`${p.name} row`, `place ${i + 1}`, `price ${plain(p.cents)}`], alpha: seen(i), mark: hit(i) ? on(1) : 0, colors: [WHITE, hit(i) && on(2) > 0.5 ? MINT : WHITE] })));
        table({ ...right, y: right.y + right.h * 0.8, h: right.h * 0.2 }, [0, 0.36, 0.62], [{ cells: [`"${product.name}"`, `place ${asked.product + 1}`, on(3) > 0.5 ? "price: empty" : ""], alpha: on(2), mark: on(2), colors: [WHITE, MINT] }]);
      },
    },
    {
      title: "Attention is a lookup",
      tried: "The stricter the match, the closer the answer gets to one exact row.",
      knob: { label: "How strict is the match?", min: 0, max: 100, step: 1, at: ({ during }) => strict - 58 * ease(during(3) * 2.5) + 58 * ease(during(4) * 2.5), show: (n) => n >= 100 ? "Strict, as in this model" : `Softer: strength ${strengthAt(n) < 1 ? strengthAt(n).toFixed(2) : plain(Math.round(strengthAt(n)))}, not 1,000` },
      lines: [
        `In a spreadsheet you look up "${product.name}" and get one price back.`,
        "An attention head does the same job by scoring every row. The closer a row's number is to yours, the higher its score.",
        `The scores then become shares of 100%. Here the best row takes everything, so the head reads ${dollars(product.cents)}.`,
        "Make the match less strict and the shares spread out. The answer becomes a blend of several prices.",
        "Chatbots often blend like this, which helps with language. A price needs one exact row.",
      ],
      draw({ on, during, knob }) {
        const [a, b] = halves(), left = glass(a, "A spreadsheet lookup", on(0)), right = glass(b, "An attention head", on(1));
        const rows = few(sheet.products, asked.product, tall ? 5 : 6), { scores, shares } = match(asked.product, sheet.products.length, strengthAt(knob));
        const step = during(0) < 0.85 ? Math.min(Math.floor(during(0) * 1.4 * rows.length), rows.findIndex(([, i]) => i === asked.product)) : rows.findIndex(([, i]) => i === asked.product);
        type(`=XLOOKUP("${product.name}", Product, Price)`, left.x, left.y + left.h * 0.05, tall ? 14 : 21, { alpha: on(0), room: left.w });
        const body = (p) => ({ ...p, y: p.y + p.h * 0.13, h: p.h * 0.7 }), foot = (p) => p.y + p.h * 0.92;
        table(body(left), [0, 0.6], rows.map(([p, i], r) => ({ cells: [p.name, dollars(p.cents)], alpha: on(0) * (i === asked.product ? 1 : 0.55), mark: r === step ? 1 : 0 })));
        type(`Answer: ${dollars(product.cents)}`, left.x, foot(left), tall ? 17 : 27, { alpha: on(0) * ease(during(0) * 3 - 2) });
        const head = right.y + right.h * 0.05, small = tall ? 13 : 18;
        type("Row", right.x, head, small, { color: MINT, alpha: on(1) * 0.8 }); type("Score", right.x + right.w * 0.34, head, small, { color: MINT, alpha: on(1) * 0.8 }); type("Share", right.x + right.w * 0.6, head, small, { color: MINT, alpha: on(2) * 0.8 });
        table(body(right), [0, 0.34, 0.6, 0.6], rows.map(([p, i]) => ({
          alpha: on(1) * (0.5 + 0.5 * Math.max(shares[i], i === asked.product ? 1 : 0)), mark: shares[i] * on(2),
          cells: [p.name, scores[i] === 0 ? "0" : Math.abs(scores[i]) < 10 ? scores[i].toFixed(2) : plain(Math.round(scores[i])), (x, y, gap) => fill(x, y - gap * 0.2, right.w * 0.22 * shares[i] * on(2), gap * 0.4, MINT, 0.8), on(2) > 0.5 ? `${(shares[i] * 100).toFixed(shares[i] > 0.9995 || shares[i] < 0.0005 ? 0 : 1)}%` : ""],
        })));
        const blend = shares.reduce((sum, s, i) => sum + s * sheet.products[i].cents, 0), exact = Math.abs(blend - product.cents) < 0.5;
        type(`${exact ? "Answer" : "Blended answer"}: ${dollars(blend)}`, right.x, foot(right), tall ? 17 : 27, { alpha: on(2), color: exact ? WHITE : RED, room: right.w });
      },
    },
    {
      title: "Four heads, four lookups",
      tried: "The highest line at this number of seats wins.",
      knob: { label: "Seats", from: 3, min: 1, max: () => Math.min(9999, Math.max(300, asked.seats * 2)), step: 1, at: () => asked.seats, show: (n) => `${plain(n)} seat${n === 1 ? "" : "s"}` },
      lines: [
        "This model has four attention heads, and each one has a single job. The first two find your product and your term.",
        `The third gathers your question. It gives all 8 pieces an equal share, 12.5% each, then multiplies by 8 to get back the full ${seats} seats.`,
        "The fourth finds the volume tier.",
        "It turns every tier into a line. The lines cross where a new tier starts, and the highest line wins.",
        `At ${seats} seats, that is the ${plain(sheet.tiers.findLast((t) => t.from <= asked.seats).from)}+ tier. Move the seats to see the winner change.`,
      ],
      draw({ on, knob }) {
        const chart = on(3), pane = tall ? { x: 0, y: 0, w: 400, h: 490 } : { x: 0, y: 0, w: 1200, h: high };
        const box = glass(pane, chart > 0.5 ? "How the fourth head picks a volume tier" : "What each head reads", on(0));
        if (chart < 1) {
          const lanes = [["Find the product", first, 0, 0], ["Find the term", first + 6, 1, 0], ["Collect the question", last, 2, 1], ["Find the volume tier", last, 3, 2]], gap = box.h / 4;
          lanes.forEach(([label, token, head, line], i) => {
            const alpha = on(line) * (1 - chart), y = box.y + gap * (i + (tall ? 0.24 : 0.36)), shares = q.attention[token][head], size = tall ? 15 : 22;
            const x = tall ? box.x : box.x + 250, w = tall ? box.w : 640, cell = w / q.tokens.length;
            type(label, box.x, y, size, { alpha });
            // A token can read only itself and what came before it, so later places stay empty.
            q.tokens.forEach((_, n) => {
              const share = shares[n] ?? 0;
              const top = tall ? y + 16 : y - 17, high = tall ? 26 : 34, lit = share > 0.001 ? clamp(alpha * 2 - n / shares.length) : 0;
              fill(x + n * cell + 1, top, cell - 2, high, MINT, 0.09 * alpha); fill(x + n * cell + 1, top, cell - 2, high, MINT, lit * (0.35 + 0.6 * share));
            });
            const reads = shares.flatMap((share, n) => share > 0.001 ? [n] : []);
            const text = reads.length > 1 ? `${reads.length} pieces, ${plain(shares[reads[0]] * 100)}% each` : `${q.tokens[reads[0]]}, ${plain(shares[reads[0]] * 100)}%`;
            type(text, box.x + box.w, y, size, { align: "right", alpha, color: MINT, room: tall ? 190 : 230 });
            if (!tall && i === 0) { type("price sheet", x, y + 36, 16, { alpha: 0.7 * alpha }); type("your question", x + first * cell, y + 36, 16, { alpha: 0.7 * alpha }); }
          });
        }
        if (chart > 0) {
          const most = this.knob.max(), row = (t) => sheet.products.length + sheet.terms.length + 1 + t;
          const line = (t, n) => n * value(q, "tier slope", row(t)) + value(q, "tier offset", row(t));
          const now = sheet.tiers.map((_, t) => line(t, knob)), win = now.indexOf(Math.max(...now)), lead = Math.max(...sheet.tiers.map((_, t) => line(t, most)));
          const low = -Math.max(lead * 0.35, 20), g = { x: box.x, y: box.y + (tall ? 70 : 10), w: tall ? box.w - 44 : box.w * 0.68, h: box.h - (tall ? 100 : 45) };
          const px = (n) => g.x + n / most * g.w, py = (s) => g.y + g.h * (1 - (s - low) / (lead - low));
          pen.save(); pen.beginPath(); pen.rect(g.x, g.y - 4, g.w + 2, g.h + 6); pen.clip();
          sheet.tiers.forEach((t, i) => {
            pen.strokeStyle = css(i === win ? WHITE : MINT, chart * (i === win ? 1 : 0.4)); pen.lineWidth = i === win ? 3 : 1.5;
            pen.beginPath(); pen.moveTo(px(0), py(line(i, 0))); pen.lineTo(px(most * chart), py(line(i, most * chart))); pen.stroke();
          });
          fill(px(knob) - 0.75, g.y, 1.5, g.h, WHITE, 0.6 * chart);
          pen.fillStyle = css(WHITE, chart); pen.beginPath(); pen.arc(px(knob), py(now[win]), tall ? 5 : 7, 0, 7); pen.fill();
          pen.restore();
          fill(g.x, g.y + g.h, g.w, 1, MINT, 0.5 * chart);
          const small = tall ? 13 : 17;
          let above = -99;
          sheet.tiers.map((t, i) => [t, i, py(line(i, most))]).sort((m, n) => m[2] - n[2]).forEach(([t, i, y]) => {
            if (y > g.y + g.h - 8 || y - above < small) return;
            above = y; type(`${plain(t.from)}+`, g.x + g.w + 8, y, small, { alpha: chart * (i === win ? 1 : 0.8), color: i === win ? WHITE : MINT });
          });
          sheet.tiers.forEach((t, i) => { if (i && t.from < most * 0.92 && t.from > most * 0.04) { fill(px(t.from), g.y + g.h, 1, 6, MINT, chart); type(plain(t.from), px(t.from), g.y + g.h + 18, small, { align: "center", alpha: 0.85 * chart }); } });
          type("0", g.x, g.y + g.h + 18, small, { alpha: 0.85 * chart }); type(`${plain(most)} seats`, g.x + g.w, g.y + g.h + 18, small, { align: "right", alpha: 0.85 * chart });
          const tier = sheet.tiers[win], side = tall ? { x: box.x, y: box.y + 14 } : { x: box.x + box.w * 0.77, y: box.y + box.h * 0.36 };
          type(`${plain(tier.from)}+ tier wins`, side.x, side.y, tall ? 20 : 32, { alpha: chart }); type(`${tier.off}% off every seat`, side.x, side.y + (tall ? 26 : 42), tall ? 15 : 22, { alpha: chart, color: MINT });
        }
      },
    },
    {
      title: "Layers do the arithmetic",
      lines: [
        "Next, the feed-forward layers multiply what the heads found. Finance would write the same thing as one formula.",
        `Price times seats: ${dollars(v("quote price"))} × ${seats} is ${dollars(v("price × quantity"))} a month.`,
        `The term is ${months(term.months)} at ${100 - term.off}% of the price, and the volume tier is ${plain(v("found tier keep %"))}%. Together, that equals ${plain(factors)} months at full price.`,
        `The last layer multiplies the two: ${total(q.output)}. An ordinary calculator gives exactly the same amount.`,
      ],
      draw({ on }) {
        const [a, b] = halves(), left = glass(a, "The formula", on(0)), right = glass(b, "The model's = token, block by block", on(0)), lit = (i) => on(i) * (1 - 0.45 * (i < 3 ? on(i + 1) : 0));
        table({ ...left, h: left.h * 0.78 }, [0, 0.55], [
          { cells: ["Price a month", dollars(product.cents)], mark: lit(1) }, { cells: ["× Seats", seats], mark: lit(1) }, { cells: ["× Months", plain(term.months)], mark: lit(2) },
          { cells: [`× Term, ${term.off}% off`, `${100 - term.off}%`], mark: lit(2) }, { cells: ["× Volume tier", `${plain(v("found tier keep %"))}%`], mark: lit(2) },
        ].map((r) => ({ ...r, alpha: on(0) })));
        type(`= ${total(q.expected)}`, left.x, left.y + left.h * 0.92, tall ? 20 : 32, { alpha: on(3) });
        const step = (block, label, text, i) => ({ cells: [block, label, text], alpha: on(i), mark: lit(i), colors: [MINT] });
        table({ ...right, h: right.h * 0.78 }, [0, 0.24, 0.62], [
          step("Block 2", "Price × seats", dollars(v("price × quantity")), 1), step("Block 2", "Term", `${plain(v("months × term keep %") / 100)} months`, 2),
          step("Block 3", "Volume tier", `${plain(v("found tier keep %"))}%`, 2), step("Block 3", "All factors", `${plain(factors)} months`, 2), step("Block 4", "Total", total(q.output), 3),
        ]);
        type(total(q.output), right.x, right.y + right.h * 0.92, tall ? 20 : 32, { alpha: on(3) });
      },
    },
    {
      title: "A weight is a stored number",
      tried: "The red quotes read the weight you changed. The white ones don't.",
      knob: { label: `The ${product.name} price weight`, from: 1, min: Math.max(1, Math.round(product.cents * 0.5 / 100) * 100), max: Math.round(product.cents * 1.5 / 100) * 100 || 200, step: 1, at: ({ on }) => on(1) > 0.4 ? higher : product.cents, show: (n) => dollars(n) },
      lines: [
        `This model has ${plain(weights.total)} weights, most of them zero: numbers it keeps between quotes. One of them is the ${product.name} price.`,
        `Change that one number from ${dollars(product.cents)} to ${dollars(higher)}, and every ${product.name} quote changes.`,
        sheet.products.length > 1 ? `Quotes for ${sheet.products[other].name} stay the same, because they never read that weight.` : "Every quote that reads the weight is affected.",
        "Try your own number. The Break it tab lets you change any weight and check every quote.",
      ],
      draw({ on, knob }) {
        const [a, b] = halves(), left = glass(a, "The model as calculated", on(0)), right = glass(b, "The same model, one weight changed", on(1));
        const cents = Math.round(knob), rows = sheet.products.length > 1 ? samples : samples.slice(0, 3), changed = on(1) > 0.01 ? changedPrices(rows, cents) : rows.map(priceOf);
        const show = (box, number, results, alpha, line) => {
          type(`${product.name} price weight`, box.x, box.y + box.h * 0.06, tall ? 14 : 20, { alpha, color: MINT });
          type(dollars(number), box.x + box.w, box.y + box.h * 0.06, tall ? 20 : 32, { alpha, align: "right", color: number === product.cents ? WHITE : RED });
          table({ ...box, y: box.y + box.h * 0.2, h: box.h * 0.8 }, [0, 0.56], results.map((r, i) => ({ cells: [name(rows[i]), total(r.output)], alpha: alpha * (i === 3 && line ? 0.5 + 0.5 * on(2) : 1), mark: i === 3 ? on(2) : 0, colors: [WHITE, r.right ? WHITE : RED] })), tall ? 14 : 20);
        };
        show(left, product.cents, rows.map(priceOf), on(0)); show(right, cents, changed, on(1), true);
      },
    },
    {
      title: "Where weights come from",
      tried: "With more rounds, the guesses move closer to the real prices.",
      knob: { label: "Rounds of training", from: 1, min: 0, max: ROUNDS, step: 1, at: ({ during }) => Math.round(ROUNDS * (0.04 * during(1) + 0.16 * during(2) + 0.8 * ease(during(3)))), show: (n) => `${plain(n)} of ${ROUNDS}` },
      lines: [
        "These weights were calculated from the price sheet. A chatbot has no such sheet for language, so its weights are learned.",
        "Here is learning in miniature. The prices start as random guesses, and the model sees only past orders and their totals.",
        "For each order it guesses the total, measures the error, and moves every price a little to make the error smaller.",
        `After ${ROUNDS} rounds, the average error on new orders falls from ${money(course.rounds[0].error)} to ${money(course.rounds[ROUNDS].error)}.`,
        "Nobody typed those prices in. Learned weights usually end up close, not exact, so they need testing.",
      ],
      draw({ on, knob }) {
        const [a, b] = halves(), left = glass(a, "Prices the model has learned", on(0)), right = glass(b, "Average error on new orders", on(1));
        const now = course.rounds[Math.round(knob)], top = Math.max(...course.truth, ...course.rounds[0].w) * 1.05, gap = left.h * 0.76 / course.truth.length, size = tall ? 14 : 20;
        course.truth.forEach((truth, i) => {
          const y = left.y + gap * (i + 0.5), x = left.x + left.w * 0.26, w = left.w * 0.5;
          type(course.names[i], left.x, y, size, { alpha: on(0), room: left.w * 0.24 });
          fill(x, y - gap * 0.2, w * clamp(now.w[i] / top), gap * 0.4, MINT, 0.65 * on(1)); fill(x + w * truth / top - 1, y - gap * 0.36, 2.5, gap * 0.72, WHITE, on(0));
          type(on(1) > 0.5 ? money(now.w[i]) : money(truth), left.x + left.w, y, size, { align: "right", alpha: on(0) });
        });
        const bought = now.order.flatMap((n, i) => n ? [`${n} ${course.names[i]}`] : []).join(", ");
        type(on(1) > 0.5 ? `Order: ${bought}` : "White marks show the real prices.", left.x, left.y + left.h * 0.84, size * 0.95, { alpha: on(0), room: left.w });
        type(`Guess ${money(now.guess)}, real total ${money(now.total)}`, left.x, left.y + left.h * 0.96, size * 0.95, { alpha: on(1), color: MINT, room: left.w });
        const g = { x: right.x, y: right.y + right.h * 0.16, w: right.w, h: right.h * 0.7 }, high = course.rounds[0].error;
        const at = (r) => [g.x + g.w * r / ROUNDS, g.y + g.h * (1 - course.rounds[r].error / high)];
        fill(g.x, g.y + g.h, g.w, 1, MINT, 0.5 * on(1));
        pen.strokeStyle = css(MINT, on(1)); pen.lineWidth = 2.5; pen.beginPath();
        for (let r = 0; r <= Math.round(knob); r++) pen.lineTo(...at(r));
        pen.stroke(); pen.fillStyle = css(WHITE, on(1)); pen.beginPath(); pen.arc(...at(Math.round(knob)), tall ? 4 : 6, 0, 7); pen.fill();
        type(money(now.error), right.x, right.y + right.h * 0.05, tall ? 20 : 32, { alpha: on(1) });
        type(`round ${plain(Math.round(knob))}`, right.x + right.w, right.y + right.h * 0.05, size, { align: "right", alpha: 0.8 * on(1) });
        type("0", g.x, g.y + g.h + size, size * 0.85, { alpha: 0.8 * on(1) }); type(`${ROUNDS} rounds`, g.x + g.w, g.y + g.h + size, size * 0.85, { align: "right", alpha: 0.8 * on(1) });
      },
    },
    {
      title: "What this means for your work",
      lines: [
        "A chatbot uses the same parts: tokens, attention heads, layers and weights. It just has far more of them.",
        "It also gives a different kind of answer. This model returns one number. A chatbot picks the next piece of text, again and again.",
        "Every quote here can be checked. Nobody can check every sentence a chatbot might write, so a wrong price can look just as sure as a right one.",
        "So let a chatbot read the request, and let a calculator work out the price.",
      ],
      draw({ on }) {
        const [a, b] = halves(), count = plain(sheet.products.length * sheet.terms.length * 9999);
        const list = (pane, heading, rows) => {
          const box = glass(pane, heading, on(0)), gap = box.h / 5;
          rows.forEach(([label, text, line], i) => {
            const y = box.y + gap * (i + 0.5);
            fill(box.x - 8, y - gap * 0.44, box.w + 16, gap * 0.88, MINT, 0.13 * on(line) * (line < 3 ? 1 - on(line + 1) : 1));
            type(label, box.x, y, tall ? 13 : 19, { alpha: on(line) * 0.85, color: MINT, room: box.w * 0.27 }); type(text, box.x + box.w * 0.3, y, tall ? 15 : 22, { alpha: on(line), room: box.w * 0.7 });
          });
        };
        list(a, "This price model", [["Weights", `${plain(weights.total)}, calculated`, 0], ["Attention", "Reads the exact row", 0], ["Answer", "One number", 1], ["Checking", `All ${count} quotes`, 2], ["Good for", "Seeing how it works", 3]]);
        list(b, "A chatbot", [["Weights", "Far more, learned from text", 0], ["Attention", "Often blends many tokens", 0], ["Answer", "The next piece of text", 1], ["Checking", "Only a sample", 2], ["Good for", "Reading the request", 3]]);
      },
    },
  ];
}

// The timeline
const FADE = 1.1;
function writeFilm() {
  const place = film.chapters.length ? spotNow() : null;
  let t = 0;
  film.chapters = script().map((c) => {
    const lines = c.lines.map((text) => { const start = t; t += Math.max(4, text.split(" ").length * 0.36 + 1.4); return { text, start, end: t }; });
    return { ...c, lines, start: lines[0].start, end: t };
  });
  film.end = t;
  // A new quote changes the length of some lines, so stay at the same place in the story.
  if (place) { const l = film.chapters[place.c].lines[place.l]; film.t = mix(l.start, l.end, place.part); }
}
function spotNow() {
  const c = Math.max(0, film.chapters.findLastIndex((x) => film.t >= x.start)), lines = film.chapters[c].lines, l = Math.max(0, lines.findLastIndex((x) => film.t >= x.start));
  return { c, l, part: clamp((film.t - lines[l].start) / (lines[l].end - lines[l].start), 0, 0.999) };
}
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
function drawFilm() {
  if (mode !== "learn") return;
  const canvas = $("film"), box = canvas.getBoundingClientRect(), dense = Math.min(devicePixelRatio || 1, 2);
  if (!box.width || !box.height) return;
  const [w, h] = [Math.round(box.width * dense), Math.round(box.height * dense)];
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  pen = canvas.getContext("2d");
  tall = box.width < 820;
  high = clamp(1200 * box.height / box.width, 390, 540);
  const [W, H] = tall ? [400, 490] : [1200, high], s = Math.min(w / (W + 6), h / (H + 6));
  pen.setTransform(1, 0, 0, 1, 0, 0); pen.clearRect(0, 0, w, h);
  pen.setTransform(s, 0, 0, s, (w - W * s) / 2, (h - H * s) / 2);
  const { c, l } = spotNow(), chapter = film.chapters[c], line = (i) => chapter.lines[i];
  const time = { on: (i) => ease((film.t - line(i).start + (still ? FADE : 0)) / FADE), during: (i) => clamp((film.t - line(i).start) / (line(i).end - line(i).start) * (still ? 9 : 1)) };
  const { knob } = chapter, number = knob ? film.knob ?? knob.at(time) : 0;
  chapter.draw({ ...time, knob: number });
  // The words and controls outside the picture
  const text = film.knob !== null && chapter.tried ? chapter.tried : line(l).text;
  if ($("words").lastChild?.textContent !== text || $("words").firstChild.textContent !== chapter.title) { say(chapter.title, text); if (still || !film.playing) requestAnimationFrame(fitFilm); }
  $("seek").value = film.t; $("seek").style.setProperty("--done", `${film.t / film.end * 100}%`);
  $("seek").setAttribute("aria-valuetext", `${clock(film.t)} of ${clock(film.end)}, ${chapter.title}`);
  $("time").textContent = `${clock(film.t)} / ${clock(film.end)}`;
  $("chapter").value = c;
  $("ask").hidden = Boolean(knob); $("knob").hidden = !knob;
  if (knob) {
    const input = $("dial");
    $("dial-name").textContent = knob.label;
    [input.min, input.max, input.step] = [knob.min, typeof knob.max === "function" ? knob.max() : knob.max, knob.step];
    input.value = number; $("dial-value").textContent = knob.show(Number(number)); input.setAttribute("aria-valuetext", knob.show(Number(number)));
  }
}
function tick(now) {
  if (!film.playing) return;
  const step = Math.min(0.1, (now - film.last) / 1000) * film.speed, { c, l } = spotNow(), line = film.chapters[c].lines[l];
  film.last = now;
  if (film.voice) speak(line);
  // The picture waits for the voice to finish its sentence.
  film.t = film.voice && film.wait ? Math.min(film.t + step, line.end - 0.01) : film.t + step;
  if (film.t >= film.end) { film.t = film.end - 0.01; playFilm(false); }
  drawFilm();
  requestAnimationFrame(tick);
}
/** Only voices stored on this computer are used, so no text leaves the page. */
const localVoice = () => globalThis.speechSynthesis?.getVoices().find((v) => v.localService && v.lang.startsWith("en") && v.default) ?? globalThis.speechSynthesis?.getVoices().find((v) => v.localService && v.lang.startsWith("en"));
function speak(line) {
  if (film.said === line.start) return;
  film.said = line.start;
  speechSynthesis.cancel();
  const words = new SpeechSynthesisUtterance(line.text.replaceAll("×", "times").replaceAll("+", " plus"));
  words.voice = localVoice(); words.lang = words.voice.lang; words.rate = film.speed;
  film.wait = true;
  words.onend = words.onerror = () => { if (film.said === line.start) film.wait = false; };
  speechSynthesis.speak(words);
}
const hush = () => { film.said = -1; film.wait = false; globalThis.speechSynthesis?.cancel(); };
function playFilm(on) {
  if (on && film.t >= film.end - 0.1) film.t = 0;
  if (on) film.knob = null;
  film.playing = on;
  $("play").textContent = on ? "Pause" : "Play";
  $("words").setAttribute("aria-live", on ? "off" : "polite");
  hush();
  if (on) { film.last = performance.now(); requestAnimationFrame(tick); }
}
function seekFilm(t) { film.t = clamp(t, 0, film.end - 0.01); film.knob = null; hush(); drawFilm(); }
/** Moves one subtitle back or on, and shows it complete when the film is paused. */
function stepFilm(by) {
  const lines = film.chapters.flatMap((c) => c.lines), i = clamp(lines.findLastIndex((x) => film.t >= x.start) + by, 0, lines.length - 1);
  seekFilm(film.playing ? lines[i].start : lines[i].end - 0.05);
}
function openFilm() {
  writeFilm();
  $("seek").max = film.end;
  $("seek").style.setProperty("--marks", film.chapters.slice(1).map((c) => { const at = c.start / film.end * 100; return `linear-gradient(90deg, transparent calc(${at}% - 1px), var(--ground) calc(${at}% - 1px) calc(${at}% + 2px), transparent calc(${at}% + 2px))`; }).join(","));
  $("chapter").replaceChildren(...film.chapters.map((c, i) => Object.assign(el("option", "", `${i + 1}. ${c.title}`), { value: i })));
  $("script").replaceChildren(...film.chapters.flatMap((c) => [el("h3", "", c.title), ...c.lines.map((l) => el("p", "", l.text))]));
}
function setUpFilm() {
  $("play").onclick = () => playFilm(!film.playing);
  $("back").onclick = () => stepFilm(-1);
  $("next").onclick = () => stepFilm(1);
  $("seek").oninput = () => seekFilm(Number($("seek").value));
  $("chapter").onchange = () => { const c = film.chapters[$("chapter").value]; seekFilm(film.playing ? c.start : c.lines[0].end - 0.05); };
  $("speed").onclick = () => { film.speed = { 1: 1.5, 1.5: 0.75, 0.75: 1 }[film.speed]; $("speed").textContent = `${film.speed}×`; $("speed").setAttribute("aria-label", `Speed: ${film.speed} times`); hush(); };
  $("voice").onclick = () => { film.voice = !film.voice && Boolean(localVoice()); $("voice").textContent = film.voice ? "Voice on" : "Voice off"; $("voice").setAttribute("aria-pressed", String(film.voice)); hush(); };
  const findVoice = () => { $("voice").hidden = !localVoice(); };
  findVoice(); globalThis.speechSynthesis?.addEventListener?.("voiceschanged", findVoice);
  $("read").onclick = () => { playFilm(false); $("transcript").showModal(); };
  $("dial").oninput = () => {
    const number = Number($("dial").value), { c } = spotNow(), { knob, lines } = film.chapters[c];
    if (film.playing) playFilm(false);
    // Skip to the part of the chapter that shows what the control does.
    if (film.t < lines[knob.from ?? 2].end - 0.1) film.t = lines[knob.from ?? 2].end - 0.05;
    film.knob = number; drawFilm();
  };
}
