/**
 * The film in "How it works". The camera travels past glass plates while subtitles tell the story of one order.
 * Every frame follows from the time and the current order, so the film can be paused, dragged and changed.
 * The numbers come from the model, or from the small training run below.
 */
const film = { t: 0, playing: false, speed: 1.5, voice: false, knob: null, chapters: [], paint: [], end: 0, last: 0, said: -1, wait: false, shown: null, wall: null, red: null };
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
const mix = (a, b, t) => a + (b - a) * t;
const dollars = (cents) => money(cents / 100);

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
const priceWeight = () => weights.weights[weightAt("Token", `${sheet.products[asked.product].name} row: price`)];
/** Quotes from the model with one price weight changed. The weight is put back straight away. */
function changedPrices(quotes, cents) {
  return remember(`changed ${asked.product} ${cents} ${quotes.map((q) => [q.product, q.term, q.seats])}`, () => {
    const w = priceWeight();
    ask(`set ${w.tensor} ${w.cell} ${cents}`);
    try { return quotes.map((q) => ask(`quote ${q.product} ${q.term} ${q.seats}`)); } finally { ask("reset"); }
  });
}

// Drawing. A film plate is 600 units wide and 417 high.
let pen;
function type(text, x, y, size, { color = WHITE, alpha = 1, align = "left", weight = 500, room = 9999 } = {}) {
  if (alpha <= 0.01) return;
  pen.textAlign = align; pen.textBaseline = "middle";
  do pen.font = `${weight} ${size}px ${FACE}`; while (pen.measureText(text).width > room && (size -= 0.5) > 8);
  pen.fillStyle = css(color, alpha); pen.shadowColor = css(color, 0.5 * alpha); pen.shadowBlur = size * 0.5;
  pen.fillText(text, x, y);
  pen.shadowBlur = 0;
}
const fill = (x, y, w, h, color, alpha) => { if (w > 0 && alpha > 0.01) { pen.fillStyle = css(color, alpha); pen.fillRect(x, y, w, h); } };
/** Paints one plate with its heading. The text sits between 34 and 566. */
function sheetOf(n, heading, draw) {
  pane(scene.plates[n], (_, w, h, ink) => { pen = ink; const s = w / 600; pen.setTransform(s, 0, 0, s, 0, 0); type(heading, 34, 42, 23, { color: MINT, alpha: 0.85, room: 532 }); draw(); });
}

// The plates, in the order the film passes them: the companies, the order, the model's five, then two for each later chapter.
const [COMPANIES, ORDER, SHEET, FOUND, SEATS, TIER, TOTAL, INSIDE, CHANGED, LEARNED, ERROR, WORDS, COMPARED] = [5, 6, 0, 1, 2, 3, 4, 7, 8, 9, 10, 11, 12];
const ROUTE = [COMPANIES, ORDER, SHEET, FOUND, SEATS, TIER, TOTAL, INSIDE, CHANGED, LEARNED, ERROR, WORDS, COMPARED];
const pixel = (n, x, y) => scene.on(scene.plates[n], x, y);
const part = (n, x, y) => pixel(n, scene.plates[n].art.width * x, scene.plates[n].art.height * y);
const beam = (from, to, lift, delay = 0, more = {}) => ({ path: curve(from, to, lift), delay, color: MINT, ...more });

/**
 * The script. Each line is a subtitle, with the plates in view and the beams that light up. `paint` says how the
 * plates look: on(id) goes from 0 to 1 as that line starts, and during(id) from 0 to 1 while it lasts.
 */
function script() {
  const q = quote, last = q.tokens.length - 1, first = last - 8, v = (key, token = last) => value(q, key, token);
  const product = sheet.products[asked.product], term = sheet.terms[asked.term], seats = plain(asked.seats), client = CLIENTS[0].name;
  const course = remember(`train ${csv}`, () => train(sheet.products)), off = 100 - v("found tier keep %"), all = sheet.products.length * sheet.terms.length * 9999;
  const higher = higherPrice(), other = { ...asked, product: (asked.product + 1) % sheet.products.length }, many = sheet.products.length > 1;
  const productRow = 1 + asked.product, termRow = 1 + sheet.products.length + asked.term, tierRow = 1 + sheet.products.length + sheet.terms.length + sheet.tiers.findLastIndex((t) => t.from <= asked.seats);
  const row = (n) => pixel(SHEET, ...spots.row[n]), token = (i) => pixel(SHEET, ...spots.token[first + i]), orderRow = (i) => part(ORDER, 0.48, (110 + i * 66) / 417);
  // One dot for each weight. How many are bright is exact; where they sit is only a picture.
  const wide = Math.ceil(Math.sqrt(weights.total * 532 / 260)), size = 532 / wide, every = weights.total / weights.weights.length, chosen = Math.floor(Math.floor(weights.weights.length * 0.45) * every);
  const dot = (i) => [34 + i % wide * size, 76 + Math.floor(i / wide) * size];
  const near = { x: 0.27, y: 0.5, fit: [2.4, 3.6] };
  const chapters = [
    { title: "An order comes in", lines: [
      { id: "seller", text: `${SELLER.name} sells staff scheduling software.`, view: [COMPANIES, ORDER], focus: COMPANIES },
      { id: "client", text: `${client} wants to buy it: the ${product.name} plan, ${seats} seat${asked.seats === 1 ? "" : "s"}, on a ${term.name} contract.`, view: [COMPANIES, ORDER], focus: COMPANIES, beams: () => [beam(part(COMPANIES, 0.9, 0.7), part(ORDER, 0.04, 0.45), [0.4, 0.2, 0.8], 0.3)] },
      { id: "vars", text: "The total depends on four things: the monthly price, the seats, the contract length and the discounts.", view: [ORDER] },
      { id: "inside", text: "A transformer can work it out. That's the kind of AI model behind chatbots. Let's go inside one.", view: [ORDER, SHEET], focus: SHEET },
    ] },
    { title: "The order becomes tokens", lines: [
      { id: "tokens", text: "First, the order is cut into small pieces called tokens. Every digit gets its own.", view: [ORDER, SHEET], focus: SHEET, beams: () => [[0, 0], [1, 1], [1, 2], [1, 3], [1, 4], [2, 6]].map(([from, to], i) => beam(orderRow(from), token(to), [0.3, 0.5 + i * 0.06, 0.8], 0.3 + i * 0.12, { strength: 0.6, width: 7 })) },
      { id: "rows", text: "The rate card goes in too, one token for each row. The model sees nothing else.", view: [SHEET] },
      { id: "numbers", text: `To the model, every token is a list of numbers. The ${product.name} row holds its place, ${asked.product + 1}, and its price in cents, ${plain(product.cents)}.`, view: [SHEET], zoom: near },
      { id: "shared", text: `The word ${product.name} in the order also holds a ${asked.product + 1}. That shared number is how the two find each other.`, view: [SHEET], zoom: near, beams: () => [beam(token(0), row(productRow), [0, 0.1, 0.9], 0.6)] },
    ] },
    { title: "Attention heads look things up", lines: [
      { id: "asks", text: `An attention head works like a lookup in a spreadsheet. The word ${product.name} asks every row: do you match me?`, view: [SHEET, FOUND], focus: SHEET, zoom: near, beams: () => sheet.products.map((_, i) => beam(token(0), row(1 + i), [0, 0.1, 0.9], 0.4 + i * 0.15, { strength: 0.35, width: 6 })) },
      { id: "share", text: "Each row gets a share of the attention. Here the matching row gets 100%, and the others get 0%.", view: [SHEET, FOUND], focus: SHEET, zoom: near, beams: () => [beam(token(0), row(productRow), [0, 0.1, 0.9], -1)] },
      { id: "price", text: `So the head brings back one number: ${dollars(product.cents)} a month.`, view: [SHEET, FOUND], focus: FOUND, beams: () => [beam(token(0), row(productRow), [0, 0.1, 0.9], -1), beam(row(productRow), part(FOUND, 0.2, 0.27), [0.2, 0.5, 1], 0.2)] },
      { id: "term", text: `A second head does the same for the contract: ${months(term.months)}, at ${100 - term.off}% of the price.`, view: [SHEET, FOUND], focus: FOUND, beams: () => [beam(token(6), row(termRow), [0, 0.1, 0.9], 0.2), beam(row(termRow), part(FOUND, 0.1, 0.58), [0.2, 0.5, 1], 1)] },
    ] },
    { title: "Layers do the arithmetic", lines: [
      { id: "gather", text: `A third head gathers the pieces in one place. Now the model holds ${seats} seat${asked.seats === 1 ? "" : "s"} at ${dollars(product.cents)}.`, view: [FOUND, SEATS], focus: SEATS, beams: () => [beam(part(FOUND, 0.8, 0.27), part(SEATS, 0.12, 0.34), [0.4, 0.5, 0.9], 0.2), beam(part(FOUND, 0.85, 0.87), part(SEATS, 0.12, 0.38), [0.4, -0.5, 0.9], 0.5)] },
      { id: "times", text: `Next comes a layer. Heads look things up, and layers calculate: ${dollars(v("price × quantity"))} a month.`, view: [FOUND, SEATS], focus: SEATS },
      { id: "tier", text: off ? `A fourth head finds the volume discount. For ${seats} seat${asked.seats === 1 ? "" : "s"}, that's ${plain(off)}% off.` : `A fourth head checks for a volume discount. For ${seats} seat${asked.seats === 1 ? "" : "s"}, there isn't one.`, view: [SEATS, TIER], focus: TIER, beams: () => [beam(row(tierRow), part(TIER, 0.12, 0.35), [0.4, 1.3, 1.8], 0.3)] },
      { id: "total", text: `The last layer multiplies everything together: ${total(q.output)} for the whole contract.`, view: [TIER, TOTAL], focus: TOTAL, beams: () => [beam(part(SEATS, 0.9, 0.63), part(TOTAL, 0.02, 0.48), [0.6, 1.6, -0.8], 0.2), beam(part(TIER, 0.86, 0.63), part(TOTAL, 0.02, 0.5), [0.5, -0.7, 0.4], 0.4)] },
      { id: "agree", text: "An ordinary calculator gives exactly the same amount.", view: [TOTAL] },
    ] },
    { title: "Weights are the stored numbers", tried: many ? "The order that reads this weight changes. The other one doesn't." : "The order reads this weight, so its total changes.",
      knob: { label: `The ${product.name} price weight`, from: 1, min: Math.max(1, Math.round(product.cents * 0.5 / 100) * 100), max: Math.round(product.cents * 1.5 / 100) * 100 || 200, step: 1, at: ({ on, during }) => on("change") > 0.4 && during("calm") < BACK ? higher : product.cents, show: (n) => dollars(n) },
      lines: [
        { id: "weights", text: `So what are weights? They are the numbers stored inside the model. This one has ${plain(weights.total)}, and most are zero.`, view: [INSIDE, CHANGED], focus: INSIDE },
        { id: "change", text: `The ${product.name} price is one of them. Change it from ${dollars(product.cents)} to ${dollars(higher)}, and the total changes too.`, view: [INSIDE, CHANGED], focus: CHANGED, beams: () => [beam(part(INSIDE, (dot(chosen)[0] + 8) / 600, dot(chosen)[1] / 417), part(CHANGED, 0.04, 0.45), [0.4, 0.4, 0.8], 0.3, { color: RED })] },
        { id: "wall", text: `Here are all ${plain(all)} quotes this model can give, one point for each. Red ones read the weight we changed.`, view: [], wall: "red" },
        { id: "calm", text: many ? "The rest never looked at that weight, so they stay right. Put it back, and every quote is right again." : "Put the weight back, and every quote is right again.", view: [], wall: "back" },
      ] },
    { title: "How a chatbot gets its weights", tried: "With more rounds, the guesses move closer to the real prices.",
      knob: { label: "Rounds of training", from: 1, min: 0, max: ROUNDS, step: 1, at: ({ during }) => Math.round(ROUNDS * (0.2 * during("guess") + 0.8 * ease(during("rounds") * 1.3))), show: (n) => `${plain(n)} of ${ROUNDS}` },
      lines: [
        { id: "learn", text: "We calculated these weights from the rate card. There is no rate card for language, so a chatbot has to learn its weights.", view: [LEARNED, ERROR], focus: LEARNED },
        { id: "guess", text: "Learning starts with random numbers. The model makes a guess, measures the error, and moves each weight a little.", view: [LEARNED, ERROR], focus: LEARNED },
        { id: "rounds", text: `Here it learns prices from past orders. In ${ROUNDS} rounds, the average error falls from ${money(course.rounds[0].error)} to ${money(course.rounds[ROUNDS].error)}.`, view: [LEARNED, ERROR], focus: ERROR },
        { id: "close", text: "Learned weights usually end up close, not exact.", view: [LEARNED, ERROR], focus: LEARNED },
      ] },
    { title: "The same parts in a chatbot", lines: [
      { id: "it", text: "In a chatbot, heads connect words. To make sense of “it” here, a head can look back to “order”.", view: [WORDS, COMPARED], focus: WORDS },
      { id: "same", text: "The rest is the same: tokens, layers and weights, often billions of them.", view: [WORDS, COMPARED], focus: COMPARED },
      { id: "likely", text: "But a chatbot writes likely words, one piece at a time. A wrong price can sound as sure as a right one.", view: [WORDS, COMPARED], focus: COMPARED },
      { id: "advice", text: "So let the chatbot read the request, and let a calculator work out the price.", view: [COMPARED] },
    ] },
  ];
  const rowKind = (n) => n <= sheet.products.length ? 0 : n <= sheet.products.length + sheet.terms.length ? 1 : 2, ids = [productRow, termRow, tierRow];
  const paint = [
    [COMPANIES, ({ on }) => sheetOf(COMPANIES, "Seller", () => {
      const s = on("seller"); type(SELLER.name, 34, 92, 42, { alpha: s, room: 532 }); type(SELLER.about, 34, 140, 23, { alpha: 0.75 * s, room: 532 });
      const a = on("client"); fill(34, 196, 532 * a, 1, MINT, 0.5);
      type("Client", 34, 240, 23, { color: MINT, alpha: 0.85 * a }); type(client, 34, 290, 42, { alpha: a, room: 532 }); type("Wants every ward on one schedule.", 34, 338, 23, { alpha: 0.75 * a, room: 532 });
    })],
    [ORDER, ({ on }) => sheetOf(ORDER, "The order", () => {
      const a = on("client"), b = on("vars");
      [["Plan", product.name, "sets the monthly price"], ["Seats", seats, "set the volume discount"], ["Contract", term.name, "sets months and discount"]].forEach(([label, text, why], i) => {
        const y = 110 + i * 66; fill(24, y - 29, 552, 58, MINT, 0.12 * b);
        type(label, 34, y, 23, { color: MINT, alpha: a }); type(text, 144, y, 32, { alpha: a, room: 150 }); type(why, 566, y, 22, { alpha: 0.85 * b * (1 - on("tokens")), align: "right", room: 262 });
      });
      fill(34, 296, 532, 1, MINT, 0.5 * a); type("Total", 34, 350, 28, { color: MINT, alpha: a }); type("?", 566, 350, 58, { alpha: a, align: "right" });
    })],
    [SHEET, ({ on }) => {
      const cut = on("tokens"), rows = on("rows"), numbers = on("numbers") * (1 - on("asks")), sharing = on("share") * (1 - on("price"));
      const lit = [Math.max(on("numbers"), 0), on("term"), on("tier")];
      paintPlate(SHEET, {
        token: (i) => clamp(cut * 3 - i * 0.22), row: (n) => clamp(rows * 3 - n * 0.14), lit: (n) => n === ids[rowKind(n)] ? lit[rowKind(n)] : 0,
        band: (n) => n === productRow ? Math.max(numbers, on("share")) * (1 - on("term")) : n === termRow ? on("term") * (1 - on("gather")) : n === tierRow ? on("tier") * (1 - on("total")) : 0,
        label: (n) => rowKind(n) > 0 ? null : numbers > 0.5 ? `${n} | ${plain(sheet.products[n - 1].cents)}` : sharing > 0.5 ? `${plain(q.attention[first][0][n] * 100)}%` : null,
        head: numbers > 0.5 ? "place | cents" : sharing > 0.5 ? "share" : "",
        under: (i) => i === 0 && on("shared") > 0.3 && on("asks") < 0.5 ? `holds ${asked.product + 1}` : "",
      });
    }],
    [FOUND, ({ on }) => { const a = [on("price"), on("term"), on("gather")]; paintPlate(FOUND, { part: (i) => a[i] }); }],
    [SEATS, ({ on }) => { const a = [on("gather"), on("times")]; paintPlate(SEATS, { part: (i) => a[i] }); }],
    [TIER, ({ on }) => { const a = [on("tier"), on("total")]; paintPlate(TIER, { part: (i) => a[i] }); }],
    [TOTAL, ({ on }) => { const a = on("total"); paintPlate(TOTAL, { part: () => a }); }],
    [INSIDE, ({ on }) => sheetOf(INSIDE, `${plain(weights.total)} weights`, () => {
      const a = on("weights");
      for (let i = 0, k = 0; i < weights.total; i++) {
        const bright = i === Math.floor(k * every), [x, y] = dot(i);
        if (bright) k++;
        if (i === chosen) { const c = on("change"); fill(x - 5 * c, y - 5 * c, size * 0.7 + 10 * c, size * 0.7 + 10 * c, c > 0.4 ? RED : WHITE, 1); } else fill(x, y, size * 0.6, size * 0.6, bright ? WHITE : MINT, bright ? a : 0.16);
      }
      type(`The ${plain(weights.weights.length)} bright ones aren't zero.`, 34, 378, 23, { alpha: a, room: 532 });
    })],
    [CHANGED, ({ on, knob }) => sheetOf(CHANGED, "Change one weight", () => {
      const a = on("change"), cents = Math.round(knob(4)), rows = many ? [asked, other] : [asked], before = rows.map(priceOf), after = a > 0.01 ? changedPrices(rows, cents) : before;
      type("Before", 380, 84, 21, { align: "right", color: MINT, alpha: 0.85 }); type("After", 566, 84, 21, { align: "right", color: MINT, alpha: 0.85 * a });
      const lines = [[`${product.name} price weight`, dollars(product.cents), dollars(cents), cents !== product.cents], ...rows.map((r, i) => [i ? `Same order, ${sheet.products[r.product].name}` : `This order, ${product.name}`, total(before[i].output), total(after[i].output), !after[i].right])];
      lines.forEach(([label, x, y2, red], i) => {
        const y = 134 + i * 84; fill(24, y - 36, 552, 72, red ? RED : MINT, (red ? 0.14 : 0.08) * a);
        type(label, 34, y, 21, { room: 185 }); type(x, 380, y, 24, { align: "right", room: 150 }); type(y2, 566, y, 26, { align: "right", alpha: a, color: red ? RED : WHITE, room: 172 });
      });
    })],
    [LEARNED, ({ on, knob }) => sheetOf(LEARNED, "Learning prices from past orders", () => {
      const now = course.rounds[knob(5)], a = on("guess"), high = Math.max(...course.truth, ...course.rounds[0].w) * 1.05, gap = 250 / course.truth.length;
      course.truth.forEach((truth, i) => {
        const y = 74 + gap * (i + 0.5); type(course.names[i], 34, y, 23, { room: 125 });
        fill(170, y - gap * 0.2, 280 * clamp(now.w[i] / high), gap * 0.4, MINT, 0.65 * a); fill(170 + 280 * truth / high - 1.5, y - gap * 0.36, 3, gap * 0.72, WHITE, 1);
        type(a > 0.5 ? money(now.w[i]) : money(truth), 566, y, 23, { align: "right", room: 105 });
      });
      type("White marks show the real prices.", 34, 346, 21, { alpha: 0.8 }); type(`This order: guess ${money(now.guess)}, real total ${money(now.total)}`, 34, 380, 21, { alpha: a, color: MINT, room: 532 });
    })],
    [ERROR, ({ on, knob }) => sheetOf(ERROR, "Average error on new orders", () => {
      const round = knob(5), a = on("guess"), high = course.rounds[0].error, at = (r) => [34 + 532 * r / ROUNDS, 340 - 200 * course.rounds[r].error / high];
      type(money(course.rounds[round].error), 34, 96, 42, { alpha: a }); type(`round ${plain(round)} of ${ROUNDS}`, 566, 96, 23, { align: "right", alpha: 0.85 * a });
      fill(34, 340, 532, 1.5, MINT, 0.6);
      pen.strokeStyle = css(MINT, a); pen.lineWidth = 3; pen.beginPath(); for (let r = 0; r <= round; r++) pen.lineTo(...at(r)); pen.stroke();
      pen.fillStyle = css(WHITE, a); pen.beginPath(); pen.arc(...at(round), 7, 0, 7); pen.fill();
      type("First guess", 34, 372, 21, { alpha: 0.8 }); type("More practice", 566, 372, 21, { alpha: 0.8, align: "right" });
    })],
    [WORDS, ({ on }) => sheetOf(WORDS, "Attention between words", () => {
      const words = ["The", "client", "signed", "the", "order", "so", "it", "starts", "Monday"], a = on("it"), size = 27, places = [];
      let x = 34, y = 200;
      words.forEach((word) => { pen.font = `500 ${size}px ${FACE}`; const w = pen.measureText(word).width; if (x + w > 566) { x = 34; y += 104; } places.push([x + w / 2, y, w]); x += w + 21; });
      const [from, to] = [places[6], places[4]];
      fill(to[0] - to[2] / 2 - 8, to[1] - 24, to[2] + 16, 48, MINT, 0.28 * a); fill(from[0] - from[2] / 2 - 8, from[1] - 24, from[2] + 16, 48, MINT, 0.28 * a);
      words.forEach((word, i) => type(word, places[i][0], places[i][1], size, { align: "center", alpha: i === 4 || i === 6 ? 1 : 0.7 }));
      const link = (i, strength) => { const p = places[i], top = Math.min(p[1], from[1]) - 90; pen.strokeStyle = css(MINT, strength * a); pen.lineWidth = 1 + 4 * strength; pen.beginPath(); pen.moveTo(from[0], from[1] - 26); pen.bezierCurveTo(from[0], top, p[0], top, p[0], p[1] - 26); pen.stroke(); };
      link(4, 0.95); link(1, 0.25); link(2, 0.12);
      type("An illustration, not a measurement.", 34, 380, 21, { alpha: 0.75 });
    })],
    [COMPARED, ({ on }) => sheetOf(COMPARED, "Side by side", () => {
      const a = on("same"), b = on("likely"), c = on("advice");
      type("This model", 330, 84, 21, { align: "right", color: MINT, alpha: 0.85 * a }); type("A chatbot", 566, 84, 21, { align: "right", color: MINT, alpha: 0.85 * a });
      [["Weights", plain(weights.total), "often billions", a], ["Set by", "calculation", "training", a], ["Answer", "one number", "likely words", b], ["Mistakes", "easy to check", "can sound right", b]].forEach(([label, x, y2, alpha], i) => {
        const y = 126 + i * 50; fill(24, y - 23, 552, 46, MINT, 0.12 * alpha * (i > 1 ? 1 : 1 - b)); type(label, 34, y, 23, { color: MINT, alpha }); type(x, 330, y, 24, { align: "right", alpha }); type(y2, 566, y, 24, { align: "right", alpha });
      });
      fill(24, 316, 552, 76, MINT, 0.22 * c); type("Chatbot: reads the request", 38, 338, 25, { alpha: c, room: 520 }); type("Calculator: works out the price", 38, 370, 25, { alpha: c, room: 520 });
    })],
  ];
  return { chapters, paint };
}
/** How far into its line the changed weight goes back. */
const BACK = 0.55;
const higherPrice = () => { const { cents } = sheet.products[asked.product]; return Math.round(cents * 1.2 / 100) * 100 || cents + 100; };

// The timeline
const FADE = 0.9;
function writeFilm() {
  const place = film.chapters.length ? spotNow() : null, { chapters, paint } = script();
  let t = 0;
  // Each subtitle comes up first. The picture moves at `show`, once there has been time to start reading.
  film.lines = {};
  film.chapters = chapters.map((c) => {
    const lines = c.lines.map((line) => { const start = t, words = line.text.split(" ").length, show = start + 0.4 + words * 0.11; t = Math.max(show + 2.8, start + words * 0.29 + 1.6); return film.lines[line.id] = { ...line, start, show, end: t }; });
    return { ...c, lines, start: lines[0].start, end: t };
  });
  film.paint = paint.map(([plate, draw]) => ({ plate, draw, seen: null, at: 0 }));
  film.end = t;
  film.shown = null;
  // A new order changes the length of some lines, so stay at the same place in the story.
  if (place) { const l = film.chapters[place.c].lines[place.l]; film.t = mix(l.start, l.end, place.part); }
}
function spotNow() {
  const c = Math.max(0, film.chapters.findLastIndex((x) => film.t >= x.start)), lines = film.chapters[c].lines, l = Math.max(0, lines.findLastIndex((x) => film.t >= x.start));
  return { c, l, part: clamp((film.t - lines[l].start) / (lines[l].end - lines[l].start), 0, 0.999) };
}
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
// Time is rounded to small steps, so a plate is painted again only when something on it has moved.
const clockwork = {
  on: (id) => still ? Number(film.t >= film.lines[id].show) : Math.round(ease((film.t - film.lines[id].show) / FADE) * 16) / 16,
  during: (id) => { const l = film.lines[id]; return Math.round(clamp((film.t - l.show) / (l.end - l.show) * (still ? 9 : 1)) * 120) / 120; },
  knob: (c) => { const { knob } = film.chapters[c]; return film.knob !== null && spotNow().c === c ? film.knob : knob.at(clockwork); },
};
/** Painting a plate is slow, so a playing film paints at most one in each frame, starting with those in view. */
function paintFilm() {
  const { view } = sceneNow(), order = [...film.paint].sort((a, b) => view.includes(b.plate) - view.includes(a.plate) || a.at - b.at);
  for (const p of order) {
    if (p.seen?.every(([kind, id, was]) => clockwork[kind](id) === was)) continue;
    const seen = p.seen = [], watch = (kind) => (id) => { const now = clockwork[kind](id); seen.push([kind, id, now]); return now; };
    p.at = performance.now();
    p.draw({ on: watch("on"), during: watch("during"), knob: watch("knob") });
    if (film.playing) return;
  }
}
/** The line whose picture is showing. It changes a moment after the subtitle. */
const sceneNow = () => { const lines = Object.values(film.lines); return lines.findLast((l) => film.t >= l.show) ?? lines[0]; };
/** Narrow windows show one plate at a time. Without 3D there is no wall of quotes, so the changed weight stays in view. */
const filmView = () => { const { view, focus } = sceneNow(); if (scene.flat && !view.length) return [CHANGED]; return innerWidth <= 820 && view.length ? [focus ?? view.at(-1)] : view; };
function filmCamera() {
  if (scene.flat) return flatPicture();
  const list = filmView().map((n) => scene.plates[n]), room = openRoom(), { zoom } = sceneNow(), { field } = scene;
  if (!list.length) return scene.look({ target: [9 - 0.9, 0.05, -15], fit: [field.w + 3.6, field.h + 1.5], room, speed: 4.5 * Math.max(1, film.speed), wall: 1 });
  if (zoom && innerWidth <= 820) return scene.look({ target: part(SHEET, zoom.x, zoom.y), fit: zoom.fit, yaw: 0.2, pitch: 0.03, room, speed: 4.5 * Math.max(1, film.speed), wall: 0 });
  const left = Math.min(...list.map((p) => p.x - p.w / 2)), right = Math.max(...list.map((p) => p.x + p.w / 2));
  scene.look({ target: [(left + right) / 2, 0, list.reduce((sum, p) => sum + p.z, 0) / list.length], fit: [right - left + 0.6, Math.max(...list.map((p) => p.h)) + 0.4], yaw: list.length > 1 ? 0.24 : 0.2, pitch: 0.03, room, speed: 4.5 * Math.max(1, film.speed), wall: 0 });
}
/** Finds the quotes that go wrong when the film's price weight changes, ready for the wall. */
function lookAhead() {
  const cents = higherPrice(), key = `${asked.product} ${cents} ${csv}`;
  if (scene.flat || (film.red?.key === key && film.red.done)) return;
  const red = film.red = { key, ready: false, done: false, states: new Uint8Array(scene.field.states.length).fill(1) }, w = priceWeight();
  // The changed product goes first, so the wall is ready soon. The rest are still checked.
  const mine = (tile) => Math.floor(tile / sheet.terms.length) === asked.product, tiles = allTiles().sort((a, b) => mine(b) - mine(a));
  let left = sheet.terms.length;
  check(tiles, (tile, found) => { mark(red.states, tile, found.ranges); if (!--left) { red.ready = true; drawFilm(); } },
    () => { red.done = true; film.wall = null; drawFilm(); }, false, [{ tensor: w.tensor, cell: w.cell, value: cents }]);
}
function paintWall(kind) {
  if (scene.flat || film.wall === kind) return;
  film.wall = kind;
  if (kind === "red") scene.field.states.set(film.red.states); else scene.field.states.fill(kind === "back" ? 1 : 0);
  scene.sendStates();
}
function drawFilm() {
  if (mode !== "learn") return;
  const { c, l } = spotNow(), chapter = film.chapters[c], line = sceneNow(), { knob } = chapter;
  paintFilm();
  const text = film.knob !== null && chapter.tried ? chapter.tried : chapter.lines[l].text;
  if ($("words").lastChild?.textContent !== text || $("words").firstChild.textContent !== chapter.title) say(chapter.title, text);
  $("ask").hidden = Boolean(knob); $("knob").hidden = !knob;
  if (film.shown !== line) {
    film.shown = line;
    const reached = Math.max(-1, ...line.view.map((n) => ROUTE.indexOf(n)));
    ROUTE.forEach((n, i) => { scene.plates[n].goal = !line.view.length ? 0 : line.view.includes(n) ? 1 : i < reached ? 0.3 : 0.05; });
    scene.setBeams(scene.flat ? [] : (line.beams?.() ?? []).map((b) => ({ ...b, delay: line.show + b.delay })), () => film.t);
    filmCamera();
  } else if (scene.flat) flatPicture();
  // The wall turns red halfway through the line, so the change can be seen.
  const part = (film.t - line.show) / (line.end - line.show);
  paintWall(line.wall === "red" && (part > 0.35 || still) && film.red?.ready ? "red" : line.wall === "back" && part < BACK && !still && film.red?.ready ? "red" : line.wall ? "back" : "plain");
  scene.wake();
  // The check behind the wall of quotes waits, so the opening stays smooth.
  if (!film.ahead && film.t > 12) { film.ahead = true; lookAhead(); }
  const tenth = Math.floor(film.t * 10);
  if (film.playing && tenth === film.tenth) return;
  film.tenth = tenth;
  $("seek").value = film.t; $("seek").style.setProperty("--done", `${film.t / film.end * 100}%`);
  $("seek").setAttribute("aria-valuetext", `${clock(film.t)} of ${clock(film.end)}, ${chapter.title}`);
  $("time").textContent = `${clock(film.t)} / ${clock(film.end)}`;
  $("chapter").value = c;
  if (knob) {
    const input = $("dial"), number = clockwork.knob(c);
    $("dial-name").textContent = knob.label;
    [input.min, input.max, input.step] = [knob.min, knob.max, knob.step];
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
  if (film.t >= film.end) { film.t = film.end - 0.01; playFilm(false); $("play").textContent = "Watch again"; }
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
  film.wall = null; film.ahead = false; film.tenth = -1;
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
  $("speed").onclick = () => { film.speed = { 2: 1.5, 1.5: 1, 1: 0.75, 0.75: 2 }[film.speed]; $("speed").textContent = `${film.speed}×`; $("speed").setAttribute("aria-label", `Speed: ${film.speed} times`); hush(); };
  $("voice").onclick = () => { film.voice = !film.voice && Boolean(localVoice()); $("voice").textContent = film.voice ? "Voice on" : "Voice off"; $("voice").setAttribute("aria-pressed", String(film.voice)); hush(); };
  const findVoice = () => { $("voice").hidden = !localVoice(); };
  findVoice(); globalThis.speechSynthesis?.addEventListener?.("voiceschanged", findVoice);
  $("read").onclick = () => { playFilm(false); $("transcript").showModal(); };
  $("dial").oninput = () => {
    const number = Number($("dial").value), { c } = spotNow(), { knob, lines } = film.chapters[c];
    if (film.playing) playFilm(false);
    // Skip to the part of the chapter that shows what the control does.
    if (film.t < lines[knob.from].end - 0.1 || !sceneNow().view.length) film.t = lines[knob.from].end - 0.05;
    film.knob = number; drawFilm();
  };
}
