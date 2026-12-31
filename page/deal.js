/**
 * The order form. A second transformer fills in every amount, and choosing an amount draws the path that made it.
 * Each path follows the model's own attention, leaving out reads that add nothing to the chosen amount.
 */
const desk = startEngine(WASM);
const DEALS = {
  Enterprise: { term: 2, discount: 10, billing: 1, lines: [[0, 1], [1, 1250], [2, 4000], [3, 20], [4, 75], [5, 120], [6, 1]] },
  Software: { term: 0, discount: 0, billing: 2, lines: [[1, 120], [6, 1]] },
  "API credits": { term: 1, discount: 5, billing: 1, lines: [[0, 1], [2, 6000], [3, 60]] },
  Hardware: { term: 2, discount: 0, billing: 0, lines: [[4, 220], [1, 220], [5, 40]] },
};
const MOST_LINES = 8;
let card, deal, form, chosen = { line: 1 }, asksDone = 0, writing = 0, drawn = [];
const amount = (x) => money(Math.floor(x / 1e6 + 0.5) / 100);
const spotFor = () => { const rows = 1 + card.items.length + card.terms.length + card.tiers.length; return { rows, line: (i) => rows + 4 + i * 6 }; };
const of = (token, key) => form.state[token][key] ?? 0;
const readsOf = (token, head) => form.reads.filter(([t, h]) => t === token && card.heads[h] === head).map((r) => r[2]);

/** What each summary amount takes from one line: its monthly charge times some months, plus its one-time charge. */
const share = (sum, i) => { const s = form.answers[MOST_LINES + sum].token, l = form.answers[i].token; return of(l, "line monthly") * of(s, "months counted") + of(l, "line one-time") * of(s, "one-time counted"); };

/** A new deal opens on its largest line, because one path is easier to follow than all of them. Narrow pages show the totals first, so they open on the total. */
const largest = () => (innerWidth <= 1080 ? { sum: 3 } : { line: deal.lines.reduce((best, _, i) => (form.answers[i].output > form.answers[best].output ? i : best), 0) });

function runDeal() {
  form = desk(`deal ${deal.term} ${deal.discount} ${deal.billing} ${deal.lines.map(([i, q]) => `${i}:${q}`).join(" ")}`.trimEnd());
}
/** The deal lives in the address, so a link opens the same one. Nothing is sent anywhere. */
function toLink() {
  const prices = card.items.flatMap((x, i) => x.cents === card.items[i].first ? [] : [`${i}x${x.cents}`]);
  return `#deal=${[deal.term, deal.discount, deal.billing].join(".")}-${deal.lines.map((l) => l.join("x")).join(".")}${prices.length ? `-${prices.join(".")}` : ""}`;
}
function fromLink(hash) {
  const found = /^#deal=(\d)\.(\d\d?)\.(\d)-((?:\d+x\d+(?:\.|(?=-|$)))*)(?:-([\dx.]+))?$/.exec(hash);
  if (!found) return null;
  const pairs = (text) => (text ?? "").split(".").filter(Boolean).map((p) => p.split("x").map(Number));
  return { deal: { term: +found[1], discount: +found[2], billing: +found[3], lines: pairs(found[4]) }, prices: pairs(found[5]) };
}
const remembered = () => { try { history.replaceState(null, "", toLink()); } catch { /* Some viewers don't allow this. The deal still works. */ } };

const option = (text, value) => Object.assign(el("option", "", text), { value });
function buildDesk() {
  desk("load\n" + SAMPLE);
  card = desk("deal-card");
  card.items.forEach((x) => { x.first = x.cents; });
  const linked = fromLink(location.hash);
  deal = structuredClone(DEALS.Enterprise);
  if (linked) {
    const before = deal;
    try { for (const [i, cents] of linked.prices) { desk(`deal-price ${i} ${cents}`); card.items[i].cents = cents; } deal = linked.deal; runDeal(); }
    catch { deal = before; }
  }
  runDeal();
  chosen = deal.lines.length ? largest() : { sum: 3 };
  $("tiny").textContent = plain(card.used);
  $("rates").replaceChildren(
    ...card.items.map((x, i) => {
      const row = el("div", "rate"), label = el("button", "", x.name), input = el("input");
      row.id = `item-${i}`; label.title = `Show every amount that uses the ${x.name} price`;
      label.onclick = () => choose({ item: i });
      Object.assign(input, { inputMode: "decimal", autocomplete: "off", value: dollars(x.cents) });
      input.setAttribute("aria-label", `${x.name}: dollars for each ${x.unit}${x.recurring ? " a month" : ""}`);
      input.onchange = () => changePrice(i, input);
      row.append(label, el("span", "", x.recurring ? "a month" : "once"), input);
      return row;
    }),
    el("h3", "", "Contract length"), el("p", "", "Monthly charges only"), ...card.terms.map((t, i) => { const row = el("div", "rate"); row.id = `term-${i}`; row.append(el("span", "", t.name), el("b", "", `${t.off}% off`)); return row; }),
    el("h3", "", "Volume"), el("p", "", "Seats, usage, credits and hardware"), ...card.tiers.map((t, i) => { const row = el("div", "rate"); row.id = `tier-${i}`; row.append(el("span", "", `${plain(t.from)} or more`), el("b", "", `${t.off}% off`)); return row; }),
  );
  $("deal-term").replaceChildren(...card.terms.map((t, i) => option(t.name, i)));
  $("deal-billing").replaceChildren(...card.billing.map((b, i) => option(b.name, i)));
  $("deal-term").onchange = (e) => change({ term: +e.target.value });
  $("deal-billing").onchange = (e) => change({ billing: +e.target.value });
  $("deal-discount").oninput = (e) => change({ discount: +e.target.value });
  $("starts").replaceChildren(...Object.keys(DEALS).map((key) => { const b = el("button", "", key); b.onclick = () => { restorePrices(); deal = structuredClone(DEALS[key]); drawLines(); runDeal(); chosen = largest(); refresh(true); }; return b; }));
  $("add-line").onclick = () => {
    const unused = card.items.findIndex((_, i) => !deal.lines.some(([item]) => item === i));
    deal.lines.push([Math.max(unused, 0), 1]); drawLines(); refresh();
    $("lines").lastElementChild.querySelector("select").focus();
  };
  const order = [3, 2, 1, 0, 4, 5, 6, 7];
  $("sums").replaceChildren(...order.map((k) => {
    const b = el("button", k === 3 ? "sum big" : k > 4 ? "sum year" : "sum"), names = ["One-time charges", "Monthly recurring", "Annual recurring", "Total contract value", "Due at signing", "Invoiced in year 1", "Invoiced in year 2", "Invoiced in year 3"];
    b.id = `sum-${k}`; b.append(el("span", "", names[k]), el("b"), el("i")); b.onclick = () => choose({ sum: k });
    return b;
  }));
  $("copy-deal").onclick = async () => {
    const link = location.href.split("#")[0] + toLink();
    try { await navigator.clipboard.writeText(link); $("copy-deal").textContent = "Copied"; setTimeout(() => { $("copy-deal").textContent = "Copy link"; }, 1800); }
    catch { report("Copy this link", link); }
  };
  $("prove").onclick = prove;
  // The lines are measured from the page, so they are drawn again when it changes size.
  new ResizeObserver(() => { if (mode === "deal") wires(drawn, true); }).observe($("board"));
  drawLines();
}
/** A ready-made deal also brings back the original rate card. */
function restorePrices() {
  card.items.forEach((x, i) => {
    if (x.cents === x.first) return;
    desk(`deal-price ${i} ${x.first}`); x.cents = x.first;
    $(`item-${i}`).querySelector("input").value = dollars(x.cents);
  });
}
function change(next) { const before = deal; deal = { ...deal, ...next }; refresh(false, before); }
function changePrice(i, input) {
  const cents = Math.round(Number(input.value.replace(/[$,\s]/g, "")) * 100), before = card.items[i].cents;
  const back = (message) => { input.value = dollars(before); report("That price didn't work", message, true); };
  if (!Number.isFinite(cents)) return back("Enter a number, such as 49.00.");
  if (cents === before) { input.value = dollars(cents); return; }
  const old = form.answers.map((a) => a.output);
  try { desk(`deal-price ${i} ${cents}`); runDeal(); } catch (error) { desk(`deal-price ${i} ${before}`); runDeal(); return back(error.message); }
  card.items[i].cents = cents; input.value = dollars(cents);
  chosen = { item: i };
  const moved = form.answers.filter((a, n) => a.output !== old[n]).length;
  show(); remembered();
  report("You changed one weight in the model", moved ? `${card.items[i].name} is now ${dollars(cents)}, and ${moved} amount${moved === 1 ? "" : "s"} changed. The lines show where they are.` : `${card.items[i].name} is now ${dollars(cents)}. This deal doesn't use it, so nothing else changed.`);
}

function drawLines() {
  $("lines").replaceChildren(...deal.lines.map(([item, quantity], i) => {
    const row = el("div", "line"), pick = el("select"), count = el("input"), total = el("button", "amount"), remove = el("button", "remove", "×");
    row.id = `line-${i}`;
    pick.append(...card.items.map((x, n) => option(x.name, n))); pick.value = item;
    pick.setAttribute("aria-label", `Line ${i + 1}: item`);
    pick.onchange = () => { deal.lines[i][0] = +pick.value; refresh(); };
    Object.assign(count, { inputMode: "numeric", autocomplete: "off", value: plain(quantity) });
    count.setAttribute("aria-label", `Line ${i + 1}: quantity`);
    count.onchange = () => {
      const n = Number(count.value.replace(/[,\s]/g, ""));
      if (!Number.isInteger(n) || n < 1 || n > 9999) { count.value = plain(deal.lines[i][1]); return report("That quantity didn't work", "Enter a whole number from 1 to 9,999.", true); }
      const before = deal.lines[i][1]; deal.lines[i][1] = n; count.value = plain(n);
      refresh(false, null, () => { deal.lines[i][1] = before; count.value = plain(before); });
    };
    count.onkeydown = (e) => { if (e.key === "Enter") count.blur(); };
    total.onclick = () => choose({ line: i });
    remove.setAttribute("aria-label", `Remove line ${i + 1}`);
    remove.onclick = () => { deal.lines.splice(i, 1); if (chosen.line !== undefined) chosen = { sum: 3 }; drawLines(); refresh(); ($("lines").querySelectorAll(".remove")[Math.min(i, deal.lines.length - 1)] ?? $("add-line")).focus(); };
    row.append(pick, count, el("span", "unit"), el("span", "volume"), el("span", "charge"), total, remove);
    return row;
  }));
  $("add-line").disabled = deal.lines.length >= MOST_LINES;
}
function refresh(fresh, before, undo) {
  try { runDeal(); }
  catch (error) {
    if (undo) undo(); else if (before) deal = before;
    try { runDeal(); } catch { deal.lines = []; drawLines(); runDeal(); }
    show();
    return report("That deal is too large", error.message, true);
  }
  if (chosen.line >= deal.lines.length) chosen = { sum: 3 };
  show(fresh); remembered();
}
/** Puts the model's answers on the form. A new deal is filled in from the top, in the order the model reads it. */
function show(fresh) {
  clearTimeout(writing);
  $("deal-term").value = deal.term; $("deal-billing").value = deal.billing; $("deal-discount").value = deal.discount;
  $("discount-value").textContent = `${deal.discount}%`;
  const fills = [];
  const put = (node, text, line) => { if (node.textContent !== text && !fresh && !still && node.textContent) node.animate?.([{ color: "#fff", textShadow: "0 0 14px #a5f2d0" }, {}], 900); node.textContent = text; fills.push([node, line]); };
  deal.lines.forEach(([item], i) => {
    const row = $(`line-${i}`), x = card.items[item], token = form.answers[i].token, monthly = of(token, "line monthly");
    row.querySelector(".unit").textContent = x.unit === "fixed fee" || x.unit === "platform" ? "" : `${x.unit}s`.replace("callss", "calls");
    row.querySelector(".volume").textContent = x.tiered && of(token, "found tier keep %") < 100 ? `${100 - of(token, "found tier keep %")}% off` : "";
    put(row.querySelector(".charge"), x.recurring ? `${amount(monthly)} a month` : "once", i);
    put(row.querySelector(".amount"), amount(form.answers[i].output), i);
  });
  const top = Math.max(1, ...[5, 6, 7].map((k) => form.answers[MOST_LINES + k].output));
  for (let k = 0; k < 8; k++) {
    const b = $(`sum-${k}`), x = form.answers[MOST_LINES + k].output;
    put(b.querySelector("b"), amount(x), deal.lines.length + k * 0.4);
    if (k > 4) b.querySelector("i").style.transform = `scaleX(${x / top})`;
  }
  const wrong = form.answers.filter((a) => !a.right).length;
  $("agree").textContent = wrong ? `${wrong} amounts differ from an ordinary calculator.` : "An ordinary calculator agrees with every amount.";
  $("agree").classList.toggle("bad", wrong > 0);
  if (fresh && !still) {
    wires([]); unlight();
    for (const [node, line] of fills) node.animate?.([{ opacity: 0 }, { opacity: 0, offset: 0.7 }, { opacity: 1 }], { duration: 260 + line * 130, fill: "backwards" });
    writing = setTimeout(() => choose(chosen), 500 + (deal.lines.length + 3) * 130);
  } else choose(chosen);
}

// Following an amount back to its sources
const parts = (list) => { $("path").replaceChildren(...list.flatMap(([join, text, label]) => { const part = el("span", "part"); part.append(el("b", "", text), el("small", "", label)); return join ? [el("span", "join", join), part] : [part]; })); };
function report(heading, text, bad) {
  $("why").textContent = heading; $("how").textContent = text; $("how").classList.toggle("bad", Boolean(bad));
}
const unlight = () => { for (const node of $("deal").querySelectorAll(".lit, .picked")) node.classList.remove("lit", "picked"); $("deal").classList.remove("traced"); };
/** The rate card rows and terms one line reads, found from the attention weights. */
function lineSources(i) {
  const { line, rows } = spotFor(), end = form.answers[i].token, monthly = of(end, "line monthly") > 0, out = [];
  for (const t of readsOf(end, "Read the line's item")) for (const r of readsOf(t, "Find the item")) out.push([`item-${r - 1}`, `line-${i}`]);
  if (of(end, "line tiered")) for (const r of readsOf(end, "Find the volume tier")) out.push([`tier-${r - 1 - card.items.length - card.terms.length}`, `line-${i}`]);
  if (monthly) for (const t of readsOf(end, "Read the deal terms")) if (t === rows + 1) out.push(["field-term", `line-${i}`]); else if (t === rows + 2 && deal.discount) out.push(["field-discount", `line-${i}`]);
  return out;
}
const termSource = () => readsOf(spotFor().rows + 1, "Find the term").map((r) => [`term-${r - 1 - card.items.length}`, "field-term"]);
function choose(next) {
  chosen = next;
  clearTimeout(writing);
  unlight();
  let links = [];
  if (next.sum !== undefined) links = traceSum(next.sum);
  else if (next.line !== undefined) links = traceLine(next.line);
  else links = traceItem(next.item);
  $("deal").classList.add("traced");
  for (const [from, to] of links) { $(from)?.classList.add("lit"); $(to)?.classList.add("lit"); }
  ($(next.sum !== undefined ? `sum-${next.sum}` : next.line !== undefined ? `line-${next.line}` : `item-${next.item}`))?.classList.add("lit", "picked");
  wires(links);
}
function traceLine(i) {
  const [item, quantity] = deal.lines[i], x = card.items[item], end = form.answers[i].token, term = card.terms[deal.term];
  const list = [["", dollars(x.cents), x.name], ["×", plain(of(end, "quantity")), "quantity"]];
  if (of(end, "line tiered") && of(end, "found tier keep %") < 100) list.push(["×", `${of(end, "found tier keep %")}%`, "volume"]);
  if (x.recurring) {
    if (term.off) list.push(["×", `${of(end, "deal term keep %")}%`, term.name]);
    if (deal.discount) list.push(["×", `${of(end, "deal extra keep %")}%`, "extra discount"]);
    list.push(["×", plain(of(end, "months counted")), "months"]);
  }
  list.push(["=", amount(form.answers[i].output), "this line"]);
  parts(list);
  report(`Line ${i + 1}: ${amount(form.answers[i].output)}`, `The model read the ${x.name} row of the rate card, then multiplied. ${x.recurring ? "It charges this line every month." : "It charges this line once, at signing."}`);
  return [...lineSources(i).map((l) => [...l, 0, 1]), ...(x.recurring ? termSource().map((l) => [...l, 0.5, 1]) : []), [`line-${i}`, "sum-3", 0.6, 1]];
}
function traceSum(k) {
  const answer = form.answers[MOST_LINES + k], used = deal.lines.map((_, i) => [i, share(k, i)]).filter(([, x]) => x > 0), top = Math.max(1, ...used.map((u) => u[1])), count = of(answer.token, "months counted");
  const monthly = used.some(([i]) => of(form.answers[i].token, "line monthly") > 0);
  parts(used.length ? [...used.map(([i, x], n) => [n ? "+" : "", amount(x), card.items[deal.lines[i][0]].name]), ...(used.length > 1 ? [["=", amount(answer.output), "total"]] : [])] : [["", "$0.00", "nothing to add"]]);
  const label = $(`sum-${k}`).firstChild.textContent;
  const how = {
    0: "One attention head reads every line at once and adds up the one-time charges.",
    1: "One attention head reads every line at once and adds up the monthly charges.",
    2: "The monthly charges, times 12.",
    3: `Every monthly charge for ${months(count)}, plus the one-time charges.`,
    4: `Billed ${card.billing[deal.billing].name.toLowerCase()}, so the first invoice covers ${months(count)}, plus the one-time charges.`,
  }[k] ?? (count ? `${months(count)} of this contract fall in year ${k - 4}${k === 5 && form.answers[MOST_LINES].output > 0 ? ", and the one-time charges are due then too" : ""}.` : `This contract ends before year ${k - 4}.`);
  report(`${label}: ${amount(answer.output)}`, used.length ? how : deal.lines.length ? how : "Add a line to start.");
  const links = used.map(([i, x]) => [`line-${i}`, `sum-${k}`, 0, 0.35 + 0.65 * x / top]);
  if (k === 4 && monthly) links.push(["field-billing", `sum-${k}`, 0, 0.6]);
  for (const [i] of used) links.push(...lineSources(i).map((l) => [...l, 0.45, 0.6]));
  if (monthly) links.push(...termSource().map((l) => [...l, 0.9, 0.6]));
  return links;
}
/** The other direction: every amount that uses one price. */
function traceItem(item) {
  const x = card.items[item], lines = deal.lines.flatMap(([n], i) => n === item ? [i] : []), sums = [0, 1, 2, 3, 4, 5, 6, 7].filter((k) => lines.some((i) => share(k, i) > 0));
  parts([["", dollars(x.cents), `for each ${x.unit}${x.recurring ? " a month" : ""}`]]);
  report(`${x.name} price`, lines.length ? `This price is one of the model's weights, and it affects ${lines.length + sums.length} amounts. Change it in the rate card and watch them move.` : "This deal doesn't use it. Add it as a line, or choose another price.");
  return [...lines.map((i) => [`item-${item}`, `line-${i}`, 0, 1]), ...lines.flatMap((i) => sums.filter((k) => share(k, i) > 0).map((k) => [`line-${i}`, `sum-${k}`, 0.45, 0.8]))];
}
/** Draws a curve for each link, behind the text. Links are [from, to, delay, strength]. */
function wires(links, quiet) {
  drawn = links;
  const svg = $("wires"), frame = $("board").getBoundingClientRect(), seen = new Set();
  svg.setAttribute("viewBox", `0 0 ${frame.width} ${frame.height}`); svg.setAttribute("width", frame.width); svg.setAttribute("height", frame.height);
  svg.replaceChildren(...links.flatMap(([from, to, delay = 0, strength = 1]) => {
    const key = `${from} ${to}`, a = $(from)?.getBoundingClientRect(), b = $(to)?.getBoundingClientRect();
    if (!a || !b || seen.has(key)) return [];
    seen.add(key);
    const beside = a.right <= b.left + 4, y = (r) => r.top + r.height / 2 - frame.top;
    let d;
    if (beside) { const [x1, y1, x2, y2] = [a.right - frame.left, y(a), b.left - frame.left, y(b)], bend = Math.max(24, (x2 - x1) * 0.5); d = `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`; }
    else if (innerWidth <= 1080 && from === "field-billing") return [];
    else if (innerWidth <= 1080 && Math.abs(a.left - b.left) < 60) { const x = Math.min(a.left, b.left) - frame.left, [y1, y2] = [y(a), y(b)], out = Math.min(14, 4 + Math.abs(y2 - y1) * 0.02); d = `M${a.left - frame.left} ${y1}C${x - out} ${y1} ${x - out} ${y2} ${b.left - frame.left} ${y2}`; }
    // The deal terms sit above the lines, so their light runs along the gap and down the left side, clear of the text.
    else { const x1 = a.left + 12 - frame.left, y1 = a.bottom - frame.top, x2 = b.left - frame.left, y2 = y(b), x = x2 - (from === "field-term" ? 10 : 16), gap = y1 + 5; d = from === "field-billing" ? `M${a.right - frame.left} ${y(a)}C${x2 - 24} ${y(a)} ${x2 - 34} ${y2} ${x2} ${y2}` : `M${x1} ${y1}Q${x1} ${gap} ${x1 - 6} ${gap}H${x + 6}Q${x} ${gap} ${x} ${gap + 6}V${y2 - 6}Q${x} ${y2} ${x + 6} ${y2}H${x2}`; }
    return ["glow", "core"].map((kind) => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d); path.setAttribute("class", kind); path.setAttribute("pathLength", 1);
      path.style.opacity = kind === "glow" ? 0.16 * strength : strength;
      if (!still && !quiet) path.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 600, delay: delay * 1000, easing: "cubic-bezier(.3,0,.2,1)", fill: "backwards" });
      return path;
    });
  }));
}

/** Compares made-up deals with the calculator, a few at a time so the page stays usable. */
async function prove() {
  const button = $("prove");
  let answers = 0, wrong = 0;
  button.disabled = true;
  for (let i = 0; i < 40 && mode === "deal"; i++) {
    const part = desk(`deal-check ${asksDone++ * 7919 + Math.floor(Math.random() * 1e6)} 25`);
    answers += part.answers; wrong += part.wrong;
    $("agree").textContent = `${plain((i + 1) * 25)} made-up deals: ${plain(answers)} amounts checked, ${plain(wrong)} wrong.`;
    $("agree").classList.toggle("bad", wrong > 0);
    await new Promise((done) => setTimeout(done));
  }
  button.disabled = false;
}

buildDesk();
setMode("deal");
show(true);
