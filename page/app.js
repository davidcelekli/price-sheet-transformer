const WASM = "__WASM__";
/** Starts one copy of the Rust engine. The page and its background worker each have their own. */
function startEngine(base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const engine = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  return (text) => {
    const data = new TextEncoder().encode(text);
    const at = engine.input(data.length);
    new Uint8Array(engine.memory.buffer, at, data.length).set(data);
    const worked = engine.request();
    const answer = new TextDecoder().decode(new Uint8Array(engine.memory.buffer, engine.answer(), engine.answer_length()));
    if (!worked) throw new Error(answer);
    return JSON.parse(answer);
  };
}
/** Checks every quote for the listed products and terms, and stops when a newer job arrives. */
function checker(ask, send) {
  let latest = 0;
  return async ({ job, csv, changes, tiles, terms }) => {
    latest = job;
    ask("load\n" + csv);
    for (const c of changes) ask(`set ${c.tensor} ${c.cell} ${c.value}`);
    for (const tile of tiles) {
      await new Promise((done) => setTimeout(done));
      if (latest !== job) return;
      send({ job, tile, part: ask(`check ${Math.floor(tile / terms)} ${tile % terms}`) });
    }
  };
}

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const plain = (x) => x === null || x === undefined ? "not a number" : x.toLocaleString("en-US", { maximumFractionDigits: 4 });
const money = (x) => x === null ? "not a number" : x.toLocaleString("en-US", { style: "currency", currency: "USD" });
/** The model counts in millionths of a dollar. Half a cent rounds up. */
const total = (x) => x === null ? "not a number" : money(Math.floor(x / 10000 + 0.5) / 100);
const months = (n) => `${plain(n)} month${n === 1 ? "" : "s"}`;
const title = (w) => w.name.replace(/: price$/, ": price in cents");

const SAMPLE = $("csv").value;
const MINT = [0.65, 0.95, 0.82], WHITE = [0.9, 0.98, 0.95], RED = [1, 0.36, 0.28];
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const ask = startEngine(WASM), healthy = startEngine(WASM);
let scene = null;
try { scene = createScene($("scene"), still); } catch (error) { console.warn(error); }
// Without 3D graphics, the words and controls still work, and a stand-in takes the drawing calls.
if (!scene) {
  const nothing = () => {};
  const field = { shown: [], states: new Uint8Array(0) };
  const plate = (width, height) => { const art = Object.assign(document.createElement("canvas"), { width, height }); return { art, ink: art.getContext("2d") }; };
  const plates = [plate(1620, 1050), ...Array.from({ length: 12 }, () => plate(1080, 750))];
  scene = { flat: true, plates, field, look: nothing, setBeams: nothing, sendStates: nothing, upload: nothing, wake: nothing, show: nothing, hide: nothing, spot: () => [0, 0, 0],
    setField(p, t) { field.states = new Uint8Array(p * t * 9999); } };
}

let csv, sheet, weights, quote, sound, asked = { product: 2, seats: 1250, term: 2 };
let mode = "deal", stage = 0, timer = 0, changes = [], game = null;

// The background worker
let job = 0, onPart = () => {}, post;
const receive = (message) => { if (message.job === job) onPart(message); };
try {
  const code = `${startEngine}\n${checker}\nconst run = checker(startEngine(${JSON.stringify(WASM)}), postMessage); onmessage = (e) => run(e.data);`;
  const worker = new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
  worker.onmessage = (e) => receive(e.data);
  worker.onerror = () => { post = checker(startEngine(WASM), receive); if (pending) post(pending); };
  post = (message) => worker.postMessage(message);
} catch { post = checker(startEngine(WASM), receive); }
let pending = null;
/** Marks one tile of quotes as right, then the wrong ones among them. */
function mark(states, tile, ranges) {
  states.fill(1, tile * 9999, (tile + 1) * 9999);
  for (const [from, to] of ranges) states.fill(2, tile * 9999 + from - 1, tile * 9999 + to);
}
/** `paint` is off when the film checks a changed weight ahead of time. */
function check(tiles, handler, finished, paint = true, made = changes) {
  const mine = ++job;
  let left = tiles.length;
  onPart = ({ tile, part }) => {
    if (paint) { mark(scene.field.states, tile, part.ranges); scene.show(tile); scene.sendStates(); }
    handler(tile, part);
    if (!--left && mine === job) { pending = null; finished(); }
  };
  pending = { job: mine, csv, changes: made.map(({ tensor, cell, value }) => ({ tensor, cell, value })), tiles, terms: sheet.terms.length };
  post(pending);
}

// Loading a sheet
function load(text) {
  const next = (healthy("load\n" + text), healthy("sheet"));
  const pairs = next.products.length * next.terms.length;
  if (pairs > 40) { healthy("load\n" + csv); throw new Error(`This view can show 40 combinations of product and term. Your sheet has ${pairs}. The simple version can show them all.`); }
  ask("load\n" + text);
  [csv, sheet, weights, changes] = [text, next, ask("weights"), []];
  asked = { product: Math.min(asked.product, sheet.products.length - 1), seats: asked.seats, term: Math.min(asked.term, sheet.terms.length - 1) };
  $("size").textContent = `This sheet gives ${plain(weights.weights.length)} weights that aren't zero, out of ${plain(weights.total)}.`;
  scene.setField(sheet.products.length, sheet.terms.length);
  if (!scene.flat) drawLabels();
  listWeights();
  price();
}
const allTiles = () => Array.from({ length: sheet.products.length * sheet.terms.length }, (_, i) => i);
const name = ({ product, seats, term } = asked) => `${sheet.products[product].name}, ${plain(seats)} seat${seats === 1 ? "" : "s"}, ${sheet.terms[term].name}`;

function price() {
  const line = `quote ${asked.product} ${asked.term} ${asked.seats}`;
  quote = ask(line);
  sound = healthy(line);
  drawPlates();
}

/** Reads "Pro, 250 seats, 2-year". Anything left out keeps its last value. */
function understand(text) {
  const tidy = (s) => ` ${s.toLowerCase().replace(/[-\s]+/g, " ").trim()} `;
  let rest = tidy(text.replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/[,;=?]/g, " "));
  const next = { ...asked };
  const take = (rows, key) => {
    const found = rows.map((row, i) => [tidy(row.name), i]).sort((a, b) => b[0].length - a[0].length)
      .find(([words]) => rest.includes(words) || rest.includes(words.trimEnd() + "s "));
    if (!found) return;
    rest = rest.replace(rest.includes(found[0]) ? found[0] : found[0].trimEnd() + "s ", "  ");
    next[key] = found[1];
  };
  take(sheet.terms, "term");
  take(sheet.products, "product");
  const numbers = rest.match(/(?<=\s)\d+(?=\s)/g) ?? [];
  const strange = rest.replace(/\b(seats?|users?|terms?|for|an?|on|the|of|with|quote|price|please|x|\d+)\b/g, " ").trim();
  if (strange) throw new Error(`"${strange.replace(/\s+/g, " ")}" isn't in the price sheet. Products: ${sheet.products.map((p) => p.name).join(", ")}. Terms: ${sheet.terms.map((t) => t.name).join(", ")}.`);
  if (numbers.length > 1) throw new Error("Give one number of seats.");
  if (numbers.length) next.seats = Number(numbers[0]);
  if (next.seats < 1 || next.seats > 9999) throw new Error("Ask for 1 to 9,999 seats.");
  return next;
}

// What each step says and shows
const tokenCount = () => quote.tokens.length;
const value = (from, key, token) => from.state[token ?? from.tokens.length - 1][key] ?? 0;
function reads(token, head) {
  const found = quote.attention[token][head].map((w, i) => [w, i]).filter(([w]) => w >= 0.001).sort((a, b) => b[0] - a[0]);
  if (!found.length) return "breaks down";
  if (found[0][1] === 0) return "reads no row";
  return "reads " + found.slice(0, 3).map(([w, i]) => `the ${quote.tokens[i].endsWith(" row") ? quote.tokens[i] : `"${quote.tokens[i]}" token`}${w < 0.999 ? ` (${plain(w * 100)}%)` : ""}`).join(" and ");
}
const STAGES = ["Sheet", "Look up", "Multiply", "Tier", "Total", "All quotes"];
function words() {
  const last = tokenCount() - 1, first = last - 8, v = (key, token) => value(quote, key, token);
  return [
    ["This price sheet is a working transformer", "Its weights were calculated from the prices, with no training. Ask for a quote and follow it through the model."],
    ["Two attention heads look things up", `"${quote.tokens[first]}" ${reads(first, 0)}: ${money(v("found price", first) / 100)} a month. "${quote.tokens[first + 6]}" ${reads(first + 6, 1)}: ${months(v("found months", first + 6))}, ${plain(v("found term keep %", first + 6))}% of the price.`],
    ["One head collects the question", `It now holds ${plain(v("quantity"))} seats. The feed-forward layer multiplies ${money(v("quote price") / 100)} by ${plain(v("quantity"))} to get ${money(v("price × quantity") / 100)} a month.`],
    ["Another head finds the volume tier", `"=" ${reads(last, 3)}: ${plain(v("found tier keep %"))}% of the price. With the term, that makes ${months(v("all factors") / 10000)} at full price.`],
    [total(quote.output), quote.right ? `${name()}, for the whole term. An ordinary calculator gives exactly the same amount.` : `This is wrong. The calculator gives ${total(quote.expected)}. Red marks every value the change has touched.`],
    [`All ${plain(sheet.products.length * sheet.terms.length * 9999)} quotes`, "Each point is one quote. Every tile is a product and term, and every line in it is a hundred seats. Yours is circled."],
  ][stage];
}
function say(heading, text, bad) {
  $("words").replaceChildren(el(mode === "learn" ? "h1" : "h2", "", heading), el("p", bad ? "bad" : "", text));
}

// Drawing on the glass
const FACE = "'Avenir Next', Avenir, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
const css = ([r, g, b], a = 1) => `rgba(${r * 255 | 0},${g * 255 | 0},${b * 255 | 0},${a})`;
let spots = {};
function pane(p, paint) {
  const { ink, art } = p, { width: w, height: h } = art;
  ink.setTransform(1, 0, 0, 1, 0, 0);
  ink.clearRect(0, 0, w, h);
  ink.fillStyle = "rgba(9,26,21,.72)";
  ink.fillRect(6, 6, w - 12, h - 12);
  ink.shadowBlur = 0;
  // Light enters at the lower edge, so that edge is the brightest.
  const rim = ink.createLinearGradient(0, 0, 0, h);
  rim.addColorStop(0, css(MINT, 0.25)); rim.addColorStop(1, css(MINT, 0.95));
  ink.strokeStyle = rim; ink.lineWidth = 3;
  ink.strokeRect(6, 6, w - 12, h - 12);
  const write = (text, x, y, size, { color = WHITE, align = "left", alpha = 1, weight = 500, room = w } = {}) => {
    ink.textAlign = align; ink.textBaseline = "middle";
    do { ink.font = `${weight} ${size}px ${FACE}`; } while (ink.measureText(text).width > room && (size -= 2) > 12);
    ink.fillStyle = css(color, alpha); ink.shadowColor = css(color, 0.55 * alpha); ink.shadowBlur = size * 0.35;
    ink.fillText(text, x, y);
    ink.shadowBlur = 0;
  };
  paint(write, w, h, ink);
  scene.upload(p);
}
/** How a plate looks at one moment. The film changes these; everywhere else the whole plate shows. */
const WHOLE = { row: () => 1, token: () => 1, lit: null, label: () => null, band: () => 0, head: "", under: () => "", part: () => 1 };
const drawPlates = () => [0, 1, 2, 3, 4].forEach((n) => paintPlate(n));
function paintPlate(n, change = {}) {
  const look = { ...WHOLE, ...change }, last = tokenCount() - 1, first = last - 8;
  const v = (key, token) => value(quote, key, token);
  const color = (key, token) => v(key, token) === value(sound, key, token) ? WHITE : RED;
  if (n === 0) {
    const groups = [["Plans", sheet.products], ["Contracts", sheet.terms], ["Volume discounts", sheet.tiers]];
    const read = new Set([[first, 0], [first + 6, 1], [last, 3]].flatMap(([t, h]) => quote.attention[t][h].flatMap((w, i) => w > 0.001 && i ? [i] : [])));
    spots = { row: [], token: [] };
    return pane(scene.plates[0], (write, w, h, ink) => {
      const most = Math.max(...groups.map(([, rows]) => rows.length)), gap = Math.min(92, 640 / most), size = Math.min(44, gap * 0.56);
      let token = 1;
      groups.forEach(([heading, rows], g) => {
        const left = 70 + g * 510, right = left + 440, seen = look.row(token);
        write(heading, left, 90, 34, { color: MINT, alpha: 0.75 * seen });
        if (g === 0) write(look.head, right, 90, 34, { color: MINT, align: "right" });
        ink.fillStyle = css(MINT, 0.35 * seen); ink.fillRect(left, 128, 440, 2);
        rows.forEach((_, i) => {
          const y = 128 + gap * (i + 0.6), on = look.lit ? look.lit(token) : Number(read.has(token)), keys = [["price"], ["term keep %", "months"], ["tier keep %", "tier offset"]][g];
          const tone = keys.some((k) => color(k, token) === RED) ? RED : WHITE, alpha = (0.62 + 0.38 * on) * look.row(token);
          const label = [() => money(v("price", token) / 100), () => `${plain(v("months", token))} mo, ${plain(100 - v("term keep %", token))}% off`, () => `${plain(100 - v("tier keep %", token))}% off`][g]();
          ink.fillStyle = css(MINT, 0.3 * look.band(token)); ink.fillRect(left - 14, y - gap * 0.42, 468, gap * 0.84);
          write(quote.tokens[token].replace(/ row$/, ""), left, y, size, { alpha, color: tone, room: g === 1 ? 150 : 230 });
          const other = look.label(token);
          write(other ?? label, right, y, size, { alpha, align: "right", color: other ? MINT : tone, room: g === 1 ? 280 : 200 });
          spots.row[token] = [left + 220, y + size * 0.62];
          token++;
        });
      });
      ink.fillStyle = css(MINT, 0.35); ink.fillRect(70, h - 216, w - 140, 2);
      const shares = [2.6, 1, 1, 1, 1, 1.5, 2, 1.3, 1], unit = (w - 140) / shares.reduce((a, b) => a + b);
      let x = 70;
      shares.forEach((share, i) => {
        write(quote.tokens[first + i], x + share * unit / 2, h - 116, 58, { align: "center", alpha: look.token(i), room: share * unit - 16, color: i > 0 && i < 5 && color("digit value", first + i) === RED ? RED : WHITE });
        write(look.under(i), x + share * unit / 2, h - 52, 34, { align: "center", color: MINT });
        spots.token[first + i] = [x + share * unit / 2, h - 158];
        x += share * unit;
      });
    });
  }
  // Each line of a plate has its text, height, size and colour, and the part of the story it belongs to.
  const simple = (lines) => pane(scene.plates[n], (write, w, h) => lines.forEach(([text, y, size, part, tone = WHITE, alpha = 1]) => write(text, w / 2, h * y, size, { align: "center", color: tone, alpha: alpha * look.part(part), room: w - 120 })));
  if (n === 1) return simple([
    ["Monthly price", 0.13, 38, 0, MINT, 0.75], [money(v("found price", first) / 100), 0.27, 104, 0, color("found price", first)],
    ["Contract", 0.46, 38, 1, MINT, 0.75], [`${months(v("found months", first + 6))} at ${plain(v("found term keep %", first + 6))}%`, 0.58, 72, 1, [color("found months", first + 6), color("found term keep %", first + 6)].includes(RED) ? RED : WHITE],
    ["Digits by place", 0.76, 38, 2, MINT, 0.75], [[1, 2, 3, 4].map((d) => plain(v("digit value", first + d))).join(" + "), 0.87, 60, 2, [1, 2, 3, 4].some((d) => color("digit value", first + d) === RED) ? RED : WHITE],
  ]);
  if (n === 2) return simple([
    ["Price × seats", 0.15, 38, 0, MINT, 0.75], [`${money(v("quote price") / 100)} × ${plain(v("quantity"))}`, 0.36, 78, 0, [color("quote price"), color("quantity")].includes(RED) ? RED : WHITE],
    [money(v("price × quantity") / 100), 0.63, 118, 1, color("price × quantity")], ["a month, before discounts", 0.83, 42, 1, WHITE, 0.7],
  ]);
  if (n === 3) return simple([
    ["Volume discount", 0.15, 38, 0, MINT, 0.75], [`${plain(v("found tier keep %"))}% of the price`, 0.35, 78, 0, color("found tier keep %")],
    [months(v("all factors") / 10000), 0.63, 112, 1, color("all factors")], ["at full price", 0.83, 42, 1, WHITE, 0.7],
  ]);
  simple([["Total", 0.18, 38, 0, MINT, 0.75], [total(quote.output), 0.48, 128, 0, quote.right ? WHITE : RED], [name(), 0.8, 46, 0, WHITE, 0.75]]);
}
function drawLabels() {
  const p = scene.labels, { ink, art } = p, { field } = scene, unit = art.width / p.w;
  ink.clearRect(0, 0, art.width, art.height);
  ink.fillStyle = css(MINT, 0.9); ink.textBaseline = "middle";
  const fit = (text, size, room) => { do ink.font = `500 ${size}px ${FACE}`; while (ink.measureText(text).width > room && (size -= 1) > 9); };
  const left = 2.6 * unit, top = 0.9 * unit;
  sheet.products.forEach((row, i) => { fit(row.name, 0.42 * unit, 2.9 * unit); ink.textAlign = "left"; ink.fillText(row.name, left + i * 3.55 * unit, top - 0.36 * unit); });
  sheet.terms.forEach((row, i) => { fit(row.name, 0.42 * unit, 2.2 * unit); ink.textAlign = "right"; ink.fillText(row.name, left - 0.3 * unit, top + (i * 3.55 + 1.5) * unit); });
  scene.upload(p);
}

// Beams follow the real attention weights.
const curve = (a, b, lift) => (t) => {
  const s = 1 - t, k = 3 * s * t;
  return a.map((x, i) => s * s * s * x + t * t * t * b[i] + k * (s * (x + lift[i]) + t * (b[i] + lift[i])));
};
const ring = (at, size) => (t) => [at[0] + Math.cos(t * 6.2832) * size, at[1] + Math.sin(t * 6.2832) * size, at[2] + 0.1];
function beamsFor(step) {
  if (scene.flat || !quote) return [];
  const [p0, p1, p2, p3, p4] = scene.plates, last = tokenCount() - 1, first = last - 8, list = [];
  const at = (p, [x, y]) => scene.on(p, x, y), slot = (p, x, y) => scene.on(p, p.art.width * x, p.art.height * y);
  const same = (t, h) => quote.attention[t][h].every((w, i) => w === sound.attention[t][h][i]);
  const lookup = (token, head, from, to, delay) => quote.attention[token][head].forEach((w, i) => {
    if (w < 0.001 || !spots.row[i]) return;
    const color = same(token, head) ? MINT : RED, row = at(p0, spots.row[i]), strength = 0.3 + 0.7 * w;
    list.push({ path: curve(from, row, head === 3 ? [0, 1.3, -1.6] : [0, 0.1, 0.9]), delay, color, strength });
    list.push({ path: curve(row, to, head === 3 ? [0, -0.4, 1.8] : [0.2, 0.5, 1]), delay: delay + 0.8, color, strength });
  });
  if (step === 1) {
    lookup(first, 0, at(p0, spots.token[first]), slot(p1, 0.2, 0.27), 0.7);
    lookup(first + 6, 1, at(p0, spots.token[first + 6]), slot(p1, 0.1, 0.58), 1.2);
    [1, 2, 3, 4].forEach((d) => list.push({ path: curve(at(p0, spots.token[first + d]), slot(p1, 0.14 + d * 0.05, 0.93), [0.4, -0.35, 0.6]), delay: 1.7 + d * 0.08, color: WHITE, strength: 0.4, width: 6 }));
  }
  if (step === 2) quote.attention[last][2].forEach((w, i) => {
    if (w > 0.001 && spots.token[i]) list.push({ path: curve(at(p0, spots.token[i]), slot(p2, 0.12, 0.36), [1.2, 1.5 - (i - first) * 0.3, 1.4]), delay: 0.5 + (i - first) * 0.07, color: MINT, strength: 0.25 + 1.6 * w, width: 7 });
  });
  if (step === 3) {
    lookup(last, 3, slot(p2, 0.9, 0.36), slot(p3, 0.12, 0.35), 0.5);
    list.push({ path: curve(slot(p2, 0.5, 0.92), slot(p3, 0.3, 0.72), [0.5, -0.9, 0.4]), delay: 1.7, color: WHITE, strength: 0.4, width: 6 });
  }
  if (step === 4) {
    list.push({ path: curve(slot(p2, 0.9, 0.63), slot(p4, 0.02, 0.48), [0.6, 1.6, -0.8]), delay: 0.4, color: quote.right ? MINT : RED });
    list.push({ path: curve(slot(p3, 0.86, 0.63), slot(p4, 0.02, 0.5), [0.5, -0.7, 0.4]), delay: 0.6, color: quote.right ? MINT : RED });
  }
  if (step === 5) list.push({ path: ring(point(asked), 0.17), delay: 0.9, color: quote.right ? WHITE : RED, width: 6 });
  return list;
}
const point = ({ product, seats, term }) => scene.spot(product * sheet.terms.length + term, seats);

/** Without 3D, each step is a flat picture. */
function flatPicture() {
  const canvas = $("film"), list = mode === "learn" ? filmView() : (mode === "break" || mode === "prices") && stage < 5 ? [stage] : [];
  canvas.hidden = !list.length;
  if (!list.length) return;
  const { width, height } = placeFilm(), dense = Math.min(devicePixelRatio || 1, 2), cell = width * dense / list.length;
  [canvas.width, canvas.height] = [width * dense, height * dense];
  list.map((n) => scene.plates[n].art).forEach((art, i) => {
    const s = Math.min((cell - 12) / art.width, canvas.height / art.height), [w, h] = [art.width * s, art.height * s];
    canvas.getContext("2d").drawImage(art, cell * (i + 0.5) - w / 2, (canvas.height - h) / 2, w, h);
  });
}
/** Where the picture can start: under the menu, or under the film's subtitles. */
const openTop = () => (mode === "learn" ? $("words").getBoundingClientRect().bottom : document.querySelector("header").offsetHeight) + 4;
/** The part of the window, in pixels, that no text or panel covers. */
function openRoom() {
  const narrow = innerWidth <= 820, side = document.body.classList.contains("side");
  const foot = $("foot").getBoundingClientRect(), pad = narrow && side ? 0 : parseFloat(getComputedStyle($("foot")).paddingTop);
  return { left: narrow ? 8 : 32, right: innerWidth - (side && !narrow ? 408 : narrow ? 8 : 32), top: openTop(), bottom: foot.top + pad - 8 };
}
function pose(step) {
  if (scene.flat) return flatPicture();
  const narrow = innerWidth <= 820, { field, plates } = scene;
  if (mode === "learn") return filmCamera();
  const room = openRoom();
  if (mode === "deal") return scene.look({ target: [9, 0, -15], fit: [16, 9], yaw: 0.35, pitch: 0.1, room: { left: 0, right: innerWidth, top: 0, bottom: innerHeight }, wall: 0.16 });
  if (step === 5) return scene.look({ target: [9 - 0.9, 0.05, -15], fit: [field.w + 3.6, field.h + 1.5], room, wall: 1 });
  const p = plates[step], view = narrow || step === 4 ? { x: p.x, fit: [4.3, 2.9] } : step === 1 ? { x: 2.55, fit: [11.4, 3.7] } : { x: p.x - 1.9, fit: [8.6, 3] };
  if (step === 0) Object.assign(view, { x: 0, fit: [5.9, 3.9] });
  scene.look({ target: [view.x, 0, p.z], fit: view.fit, yaw: step === 0 ? 0.3 : 0.24, pitch: 0.03, room, wall: 0.55 });
}
function go(step, travelling) {
  clearTimeout(timer);
  stage = step;
  [...$("stages").children].forEach((b, i) => i === step ? b.setAttribute("aria-current", "step") : b.removeAttribute("aria-current"));
  scene.plates.forEach((p, i) => { p.goal = step === 5 || i > 4 ? 0 : i === step ? 1 : i < step ? 0.4 : 0.06; });
  if (mode === "learn" || mode === "deal") scene.setBeams([]);
  else if (mode !== "repair") {
    say(...words(), step === 4 && !quote.right);
    scene.setBeams(beamsFor(step));
  }
  pose(step);
  if (travelling && step < 4) timer = setTimeout(() => go(step + 1, true), 4600);
}

// Breaking weights
const weightAt = (group, label) => weights.weights.findIndex((w) => w.group.includes(group) && w.name === label);
function listWeights() {
  const groups = new Map();
  weights.weights.forEach((w, i) => {
    if (!groups.has(w.group)) { const g = el("optgroup"); g.label = w.group; groups.set(w.group, g); }
    const option = el("option", "", `${title(w)} = ${plain(w.value)}`);
    option.value = i;
    groups.get(w.group).append(option);
  });
  $("weight").replaceChildren(...groups.values());
  const product = sheet.products[Math.min(2, sheet.products.length - 1)], tier = sheet.tiers[2] ?? sheet.tiers[1];
  const presets = [[`Raise the ${product.name} price by $1.00`, weightAt("Token", `${product.name} row: price`), product.cents + 100]];
  if (tier) {
    const i = weightAt("Token", `${tier.from}+ row: tier offset`);
    presets.push([`Start the ${plain(tier.from)}+ tier 10 seats early`, i, weights.weights[i].value + 10]);
  }
  presets.push(
    ["Make hundreds count as 90", weights.weights.findIndex((w) => w.group === "Position embeddings" && w.value === 100), 90],
    ["Halve one weight in the product lookup", weightAt("Find the product", "Query 1: product asked id"), 1000],
    ["Switch off the term lookup", weightAt("Find the term", "Query 2: is term asked"), 0],
  );
  $("presets").replaceChildren(...presets.map(([label, i, number]) => {
    const button = el("button", "", label);
    button.setAttribute("aria-pressed", "false");
    button.onclick = () => { $("weight").value = i; $("value").value = number; apply([]); button.setAttribute("aria-pressed", "true"); };
    return button;
  }));
  $("value").value = weights.weights[$("weight").value].value;
}
function useChanges(next) {
  changes = next;
  ask("reset");
  for (const c of changes) ask(`set ${c.tensor} ${c.cell} ${c.value}`);
  price();
}
function apply(keep) {
  $("weight-error").textContent = "";
  const w = weights.weights[$("weight").value], number = $("value").value.trim().replaceAll(",", "");
  if (number === "" || !Number.isFinite(Number(number))) { $("weight-error").textContent = "Enter a number."; return; }
  for (const button of $("presets").children) button.setAttribute("aria-pressed", "false");
  useChanges([...keep.filter((c) => c.w !== w), { w, tensor: w.tensor, cell: w.cell, value: Number(number) }]);
  measure();
}
function measure() {
  go(5);
  const tiles = allTiles(), size = (x) => x.model === null ? Infinity : Math.abs(x.model - x.expected);
  let done = 0, wrong = 0, worst = null;
  tiles.forEach((t) => scene.hide(t));
  const what = !changes.length ? "Nothing is broken." : changes.length > 1 ? `${changes.length} weights changed.` : `${title(changes[0].w)}: ${plain(changes[0].w.value)} is now ${plain(changes[0].value)}.`;
  const report = (strong, rest) => $("damage").replaceChildren(el("strong", "", strong), document.createTextNode(` ${rest}`));
  report(`Checking ${plain(tiles.length * 9999)} quotes.`, what);
  check(tiles, (tile, part) => {
    done += part.checked; wrong += part.wrong;
    if (part.worst && (!worst || size(part.worst) > size(worst))) worst = { ...part.worst, product: Math.floor(tile / sheet.terms.length), term: tile % sheet.terms.length };
    report(`${plain(wrong)} wrong so far, ${plain(done)} checked.`, what);
  }, () => {
    if (!wrong) return report(`All ${plain(done)} quotes are right.`, what);
    report(`${plain(wrong)} of ${plain(done)} quotes are wrong.`, `${what} The worst is ${name({ product: worst.product, seats: worst.quantity, term: worst.term })}: ${total(worst.model)}, not ${total(worst.expected)}.`);
  });
}

// The repair game. Every suspect leaves a different pattern of wrong quotes, so each puzzle has one answer.
const DAY = new Date().toISOString().slice(0, 10);
function randomFrom(text) {
  let a = 2166136261;
  for (const c of text) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function suspects() {
  const place = (n) => weights.weights.findIndex((w) => w.group === "Position embeddings" && w.value === n);
  const token = (label) => weightAt("Token", label);
  return [
    { group: "Prices", items: sheet.products.map((p) => ({ label: `${p.name} price`, cells: [token(`${p.name} row: price`)] })) },
    { group: "Terms", items: sheet.terms.map((t) => ({ label: `${t.name} months or discount`, cells: [token(`${t.name} row: months`), token(`${t.name} row: term keep %`)] })) },
    { group: "Volume discounts", items: sheet.tiers.map((t) => ({ label: `${plain(t.from)}+ discount`, cells: [token(`${t.from}+ row: tier keep %`)] })) },
    { group: "Where tiers start", items: sheet.tiers.slice(1).map((t) => ({ label: `Start of ${plain(t.from)}+`, cells: [token(`${t.from}+ row: tier offset`)], from: t.from })) },
    { group: "Place values", items: [["Thousands", 1000], ["Hundreds", 100], ["Tens", 10], ["Ones", 1]].map(([label, n]) => ({ label, cells: [place(n)] })) },
    { group: "Digits", items: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => ({ label: `The digit ${d}`, cells: [token(`${d}: digit`)] })) },
  ];
}
function sabotage(random) {
  const pick = (list) => list[Math.floor(random() * list.length)], sign = () => random() < 0.5 ? -1 : 1;
  const groups = suspects(), group = pick(groups), item = pick(group.items), w = weights.weights[pick(item.cells)], old = w.value;
  let next = old;
  if (group.group === "Prices") next = Math.round(old * (1 + sign() * (0.06 + 0.2 * random())));
  else if (group.group === "Where tiers start") next = old + sign() * Math.round(item.from * (0.1 + 0.1 * random()));
  else if (group.group === "Place values") next = old === 1 ? 2 : old + sign() * old / 10;
  else if (group.group === "Digits") next = old === 1 ? 2 : old + sign();
  else if (w.name.endsWith("months")) next = old + sign() * (1 + Math.floor(random() * 3));
  else { const step = 3 + Math.floor(random() * 6); next = old + (old + step > 100 ? -step : sign() * step); }
  return { item, w, tensor: w.tensor, cell: w.cell, value: next };
}
function stored(day) { try { return JSON.parse(localStorage.getItem("repair " + day)); } catch { return null; } }
function startGame(practice) {
  if (csv !== SAMPLE) { load(SAMPLE); $("csv").value = SAMPLE; $("question").value = name(); }
  const secret = sabotage(randomFrom(practice ? `practice ${Math.random()}` : `daily ${DAY}`));
  game = { practice, secret, points: 0, asks: 0, scans: 0, misses: 0, log: [], scanned: new Set(), out: new Set(), busy: false, done: false, note: "" };
  const before = practice ? null : stored(DAY);
  if (before) Object.assign(game, before, { scanned: new Set(before.scanned), out: new Set(before.out) });
  job++;
  useChanges(game.done ? [] : [secret]);
  scene.field.states.fill(game.done ? 1 : 0);
  if (!game.done) for (const q of game.log) scene.field.states[(q.product * sheet.terms.length + q.term) * 9999 + q.seats - 1] = q.right ? 1 : 2;
  allTiles().forEach((t) => scene.show(t));
  scene.sendStates();
  go(5);
  if (game.log.length && !game.done) rings();
  // Tiles scanned earlier are paid for, so show them again.
  if (game.scanned.size && !game.done) { const current = game; game.busy = true; check([...game.scanned], () => {}, () => { if (game === current) { game.busy = false; drawGame(); } }); }
  say(game.done ? "You've done today's repair" : "One weight is broken", game.done ? "Try a practice puzzle, or come back tomorrow." : "Ask for quotes to find what goes wrong. Each question costs 1 point.");
  drawGame();
}
const result = () => `Price sheet transformer, ${game.practice ? "practice" : DAY}\nRepaired in ${game.points} point${game.points === 1 ? "" : "s"}: ${game.asks} asked, ${game.scans} scanned, ${game.misses} wrong guess${game.misses === 1 ? "" : "es"}`;
function save() {
  if (game.practice) return;
  const { points, asks, scans, misses, done, log } = game;
  try { localStorage.setItem("repair " + DAY, JSON.stringify({ points, asks, scans, misses, done, log, scanned: [...game.scanned], out: [...game.out] })); } catch { /* The score just isn't kept. */ }
}
function drawGame() {
  save();
  const box = $("game"), kept = box.querySelector("select")?.value;
  const nodes = [];
  if (game.done) {
    nodes.push(el("p", "score", `Repaired in ${game.points} point${game.points === 1 ? "" : "s"}`), el("p", "", `The fault was in "${game.secret.item.label}". The weight "${title(game.secret.w)}" should be ${plain(game.secret.w.value)}, but it was ${plain(game.secret.value)}.`));
    const row = el("div", "row"), copy = el("button", "main", "Copy my result"), again = el("button", "", "Practise another");
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(result()); copy.textContent = "Copied"; }
      catch { const area = el("textarea"); area.value = result(); area.style.minHeight = "96px"; area.setAttribute("aria-label", "Your result"); copy.replaceWith(area); area.select(); }
    };
    again.onclick = () => startGame(true);
    row.append(copy, again);
    nodes.push(row);
  } else {
    nodes.push(el("p", "score", `${game.points} point${game.points === 1 ? "" : "s"}`));
    nodes.push(el("p", "", "Fewer is better. The model shows its answer beside the right one."));
    const tile = asked.product * sheet.terms.length + asked.term;
    const scan = el("button", "", game.busy ? "Scanning" : `Scan ${sheet.products[asked.product].name}, ${sheet.terms[asked.term].name} (3 points)`);
    scan.disabled = game.busy || game.scanned.has(tile);
    scan.onclick = () => runScan(tile);
    nodes.push(scan);
    const field = el("div", "field"), label = el("label", "", "What is broken?"), select = el("select");
    label.htmlFor = select.id = "suspect";
    for (const { group, items } of suspects()) {
      const g = el("optgroup"); g.label = group;
      for (const item of items) { const o = el("option", "", item.label); o.value = item.label; o.disabled = game.out.has(item.label); g.append(o); }
      select.append(g);
    }
    if (kept && !game.out.has(kept)) select.value = kept;
    else select.selectedIndex = [...select.options].findIndex((o) => !o.disabled);
    const guess = el("button", "main", "Repair this");
    guess.onclick = () => tryRepair(select.value);
    field.append(label, select);
    nodes.push(field, guess, el("p", game.note ? "bad" : "", game.note || "A wrong guess costs 3 points."));
  }
  if (game.log.length) {
    const list = el("ul", "log");
    for (const q of [...game.log].reverse()) {
      const li = el("li", q.right ? "" : "bad");
      li.append(el("b", "", name(q)), el("span", "", total(q.output)));
      if (!q.right) li.append(el("span", "", "Should be"), el("span", "", total(q.expected)));
      list.append(li);
    }
    nodes.push(list);
  }
  const inner = nodes.map((n) => { n.style.marginBottom = "14px"; return n; });
  box.replaceChildren(...inner);
}
const rings = () => scene.setBeams(game.log.map((q, i) => ({ path: ring(point(q), i === game.log.length - 1 ? 0.17 : 0.09), color: q.right ? WHITE : RED, width: 6, delay: i === game.log.length - 1 ? 0 : -9 })));
function askGame() {
  if (game.done) return say("This one is repaired", "Try a practice puzzle for a new one.");
  const seen = game.log.find((q) => q.product === asked.product && q.seats === asked.seats && q.term === asked.term);
  price();
  if (!seen) {
    game.points++; game.asks++;
    game.log.push({ ...asked, output: quote.output, expected: quote.expected, right: quote.right });
  }
  game.note = "";
  const tile = asked.product * sheet.terms.length + asked.term;
  if (!game.scanned.has(tile)) scene.field.states[tile * 9999 + asked.seats - 1] = quote.right ? 1 : 2;
  scene.sendStates();
  rings();
  say(quote.right ? `${total(quote.output)} is right` : `${total(quote.output)} is wrong`, quote.right ? `${name()}. The fault doesn't touch this quote.` : `${name()} should be ${total(quote.expected)}.`, !quote.right);
  drawGame();
}
function runScan(tile) {
  const current = game;
  game.points += 3; game.scans++; game.busy = true; game.scanned.add(tile); game.note = "";
  drawGame();
  check([tile], (_, part) => {
    say(part.wrong ? `${plain(part.wrong)} of 9,999 quotes are wrong here` : "Every quote here is right", part.wrong ? "Each line in the tile is a hundred seats. The pattern shows what the fault touches." : "The fault is in another product or term.");
  }, () => { if (game === current) { game.busy = false; drawGame(); } });
}
function tryRepair(label) {
  if (label !== game.secret.item.label) {
    game.points += 3; game.misses++; game.out.add(label);
    game.note = `${label}: nothing wrong there. That cost 3 points.`;
    return drawGame();
  }
  game.done = true;
  useChanges([]);
  scene.setBeams([]);
  const tiles = allTiles();
  scene.field.states.fill(1);
  tiles.forEach((t) => scene.show(t));
  scene.sendStates();
  say("Repaired", `All ${plain(tiles.length * 9999)} quotes are right again.`);
  drawGame();
}

// Modes
function setMode(next) {
  // Leaving the game puts the weight back first, so the other tabs can't give away the answer.
  if (mode === "repair") { game = null; job++; useChanges([]); scene.setBeams([]); }
  if (mode === "learn") { playFilm(false); if (next !== "learn") { job++; drawPlates(); } }
  const wasBroken = changes.length > 0;
  mode = next;
  for (const b of $("modes").children) b.setAttribute("aria-pressed", String(b.dataset.mode === next));
  for (const id of ["break", "repair", "prices"]) $(id).hidden = id !== next;
  document.body.classList.toggle("side", ["break", "repair", "prices"].includes(next));
  document.body.classList.toggle("learn", next === "learn");
  document.body.classList.toggle("game", next === "repair");
  document.querySelector(`[data-mode=${next}]`).scrollIntoView({ block: "nearest", inline: "center" });
  $("deal").hidden = next !== "deal"; $("foot").hidden = next === "deal";
  $("film").hidden = !scene.flat || next !== "learn"; $("player").hidden = next !== "learn";
  if (next !== "learn") $("knob").hidden = true;
  $("stages").hidden = next !== "break";
  $("ask").hidden = next === "prices";
  $("send").textContent = next === "repair" ? "Ask (1 point)" : next === "learn" ? "Use this order" : "Get the quote";
  if (next === "repair") return startGame(false);
  if (wasBroken && next !== "break") { useChanges([]); restoreField(); }
  if (next === "deal") { restoreField(); go(5); return show(); }
  if (next === "learn") { restoreField(); openFilm(); if (still) stepFilm(0); else playFilm(true); return; }
  if (next === "break") { for (const b of $("presets").children) b.setAttribute("aria-pressed", "false"); return measure(); }
  restoreField();
  go(0);
  say("The prices are the model", "Change the sheet and every weight is calculated again.");
}
/** Unbroken weights were proved right for this sheet by the tests, so the wall can fill without a new check. */
function restoreField() { job++; scene.field.states.fill(0); allTiles().forEach((t) => scene.show(t)); scene.sendStates(); }

$("stages").append(...STAGES.map((label, i) => { const b = el("button", "", label); b.onclick = () => go(i); return b; }));
for (const b of $("modes").children) b.onclick = () => setMode(b.dataset.mode);
$("ask").onsubmit = (event) => {
  event.preventDefault();
  try { asked = understand($("question").value); } catch (error) { clearTimeout(timer); return say("Try that again", error.message, true); }
  if (mode === "repair") return askGame();
  price();
  if (mode === "learn") { const playing = film.playing; openFilm(); if (!playing) stepFilm(0); return; }
  if (still) go(4); else go(1, true);
};
$("weight").onchange = () => { $("value").value = weights.weights[$("weight").value].value; };
$("set").onclick = () => apply(changes);
$("restore").onclick = () => { for (const b of $("presets").children) b.setAttribute("aria-pressed", "false"); $("weight-error").textContent = ""; $("value").value = weights.weights[$("weight").value].value; useChanges([]); measure(); };
const rebuild = () => {
  $("csv-error").textContent = "";
  try { load($("csv").value); $("question").value = name(); restoreField(); go(0); say("The weights are ready", `Calculated from ${sheet.products.length} product${sheet.products.length === 1 ? "" : "s"}, ${sheet.terms.length} term${sheet.terms.length === 1 ? "" : "s"} and ${sheet.tiers.length} volume tier${sheet.tiers.length === 1 ? "" : "s"}.`); }
  catch (error) { $("csv-error").textContent = error.message; }
};
$("rebuild").onclick = rebuild;
$("sample").onclick = () => { $("csv").value = SAMPLE; rebuild(); };
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && (mode === "break" || mode === "repair" || mode === "prices") && !e.target.closest("dialog")) return setMode("learn");
  if (mode === "learn" && !e.target.closest("input, select, textarea, button, dialog")) {
    if (e.key === " ") { e.preventDefault(); playFilm(!film.playing); }
    if (e.key === "ArrowRight") stepFilm(1);
    if (e.key === "ArrowLeft") stepFilm(-1);
  }
  if (e.target.closest("input, select, textarea") || mode === "learn" || mode === "deal" || mode === "repair" || mode === "prices") return;
  if (e.key === "ArrowRight" && stage < 5) go(stage + 1);
  if (e.key === "ArrowLeft" && stage > 0) go(stage - 1);
});
let resized;
addEventListener("resize", () => { clearTimeout(resized); resized = setTimeout(() => { measureMenu(); pose(stage); }, 120); });
/** Places the flat picture in the open part of the window, clear of any panel. */
function placeFilm() {
  const top = openTop(), bottom = $("foot").getBoundingClientRect().top - 4, narrow = innerWidth <= 820;
  const side = narrow ? 10 : Math.max(32, (innerWidth - 1500) / 2), panel = document.body.classList.contains("side") && !narrow ? 376 : 0;
  const width = innerWidth - side * 2 - panel, height = Math.max(0, bottom - top);
  Object.assign($("film").style, { left: `${side}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  return { width, height };
}
setUpFilm();
load(SAMPLE);
restoreField();
if (scene.flat) document.querySelector("header").append(Object.assign(el("a", "", "Open the simple version"), { href: "simple.html" }));
/** The menu can wrap, so the subtitles under it follow its real height. */
function measureMenu() { document.body.style.setProperty("--menu", `${document.querySelector("header").offsetHeight}px`); }
measureMenu();
