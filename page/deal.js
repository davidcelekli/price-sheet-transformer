/**
 * The order form. A second transformer fills in every amount, and choosing an amount draws the path that made it.
 * Each path follows the model's own attention, leaving out reads that add nothing to the chosen amount.
 */
const desk = startEngine(WASM);
/** An invented seller and its invented clients. Each line is an item, a quantity and a yearly price increase. */
const SELLER = { name: "Fernhollow Systems", about: "Staff scheduling software, tablets and setup." };
const CLIENTS = [
  { kind: "Hospitals", name: "Marlow Vale Hospitals", about: "A group of 14 hospitals that wants every ward on one schedule.", deal: { term: 2, discount: 10, billing: 1, lines: [[0, 1, 3], [1, 1250, 5], [2, 4000, 0], [3, 20, 0], [4, 75, 0], [5, 120, 0], [6, 1, 0]] } },
  { kind: "Dentists", name: "Pell Street Dental", about: "Nine dental practices replacing a shared spreadsheet.", deal: { term: 0, discount: 0, billing: 2, lines: [[1, 120, 0], [6, 1, 0]] } },
  { kind: "Travel site", name: "Quillfeather Travel", about: "A booking site whose own app reads the schedules through the API.", deal: { term: 1, discount: 5, billing: 1, lines: [[0, 1, 4], [2, 6000, 7], [3, 60, 0]] } },
  { kind: "Grocers", name: "Stonecrop Grocers", about: "A chain of 44 grocery stores putting five tablets in each one.", deal: { term: 2, discount: 0, billing: 0, lines: [[4, 220, 0], [1, 220, 4], [5, 40, 0]] } },
];
/** What the client is buying, in words. The items are in the order of the rate card. */
const BUYING = [
  (n) => n === 1 ? "the platform" : `${plain(n)} platforms`,
  (n) => `${plain(n)} software seat${n === 1 ? "" : "s"}`,
  (n) => `${plain(n * 1000)} API calls a month`,
  (n) => `${plain(n)} pack${n === 1 ? "" : "s"} of prepaid credits`,
  (n) => `${plain(n)} tablet${n === 1 ? "" : "s"}`,
  (n) => `${plain(n)} hour${n === 1 ? "" : "s"} of services`,
  (n) => n === 1 ? "onboarding" : `${plain(n)} rounds of onboarding`,
];
const MOST_LINES = 8;
let card, deal, client = 0, form, chosen = { line: 1 }, asksDone = 0, writing = 0, drawn = [];
/** Amounts are BigInts, in millionths of a millionth of a dollar, so the page adds nothing up inexactly. */
const amount = (x) => money(Number((x + 5000000000n) / 10000000000n) / 100);
const spotFor = () => { const rows = 1 + card.items.length + card.terms.length + card.tiers.length; return { rows, line: (i) => rows + 4 + i * 7 }; };
const of = (token, key) => form.state[token][key] ?? 0, whole = (token, key) => BigInt(of(token, key));
const readsOf = (token, head) => form.reads.filter(([t, h]) => t === token && card.heads[h] === head).map((r) => r[2]);

/** One line's monthly charge in year 1, 2 or 3, put together from the three numbers the model holds for it. */
const monthlyIn = (i, year) => { const t = form.answers[i].token; return whole(t, "line monthly") * 10000n + BigInt(year - 1) * whole(t, "line increase") * 100n + (year === 3 ? whole(t, "line increase on increase") : 0n); };
/** What each summary amount takes from one line: its monthly charge times some months, its one-time charge, and its increases. */
const share = (sum, i) => {
  const s = form.answers[MOST_LINES + sum].token, l = form.answers[i].token;
  return (whole(l, "line monthly") * whole(s, "months counted") + whole(l, "line one-time") * whole(s, "one-time counted")) * 10000n
    + 12n * (whole(l, "line increase") * whole(s, "increases counted") * 100n + whole(l, "line increase on increase") * whole(s, "increases on increases counted"));
};
const rises = (i) => card.items[deal.lines[i][0]].recurring && deal.term > 0 && deal.lines[i][2] > 0;

/** A new deal opens on its largest line, because one path is easier to follow than all of them. */
const largest = () => ({ line: deal.lines.reduce((best, _, i) => (form.answers[i].output > form.answers[best].output ? i : best), 0) });

function runDeal() {
  form = desk(`deal ${deal.term} ${deal.discount} ${deal.billing} ${deal.lines.map((l) => l.join(":")).join(" ")}`.trimEnd());
  for (const a of form.answers) a.output = BigInt(a.output);
}
/** The deal lives in the address, so a link opens the same one. Nothing is sent anywhere. Older links have no client and no increases. */
function toLink() {
  const prices = card.items.flatMap((x, i) => x.cents === card.items[i].first ? [] : [`${i}x${x.cents}`]);
  return `#deal=${[deal.term, deal.discount, deal.billing, client].join(".")}-${deal.lines.map(([i, q, up]) => up ? `${i}x${q}x${up}` : `${i}x${q}`).join(".")}${prices.length ? `-${prices.join(".")}` : ""}`;
}
function fromLink(hash) {
  const found = /^#deal=(\d)\.(\d\d?)\.(\d)(?:\.(\d))?-((?:\d+x\d+(?:x\d+)?(?:\.|(?=-|$)))*)(?:-([\dx.]+))?$/.exec(hash);
  if (!found) return null;
  const pairs = (text) => (text ?? "").split(".").filter(Boolean).map((p) => p.split("x").map(Number));
  return { deal: { term: +found[1], discount: +found[2], billing: +found[3], lines: pairs(found[5]).map(([i, q, up = 0]) => [i, q, up]) }, client: CLIENTS[found[4]] ? +found[4] : 0, prices: pairs(found[6]) };
}
const remembered = () => { try { history.replaceState(null, "", toLink()); } catch { /* Some viewers don't allow this. The deal still works. */ } };

const option = (text, value) => Object.assign(el("option", "", text), { value });
function buildDesk() {
  desk("load\n" + SAMPLE);
  card = desk("deal-card");
  card.items.forEach((x) => { x.first = x.cents; });
  const linked = fromLink(location.hash);
  deal = structuredClone(CLIENTS[0].deal);
  if (linked) {
    const before = deal;
    try { for (const [i, cents] of linked.prices) { desk(`deal-price ${i} ${cents}`); card.items[i].cents = cents; } deal = linked.deal; runDeal(); client = linked.client; }
    catch { deal = before; }
  }
  runDeal();
  chosen = deal.lines.length ? largest() : { sum: 3 };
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
    el("h3", "", "Contract length discount"), el("p", "", "Monthly charges only"), ...card.terms.map((t, i) => { const row = el("div", "rate"); row.id = `term-${i}`; row.append(el("span", "", t.name), el("b", "", `${t.off}% off`)); return row; }),
    el("h3", "", "Volume discount"), el("p", "", "Seats, usage, credits and hardware"), ...card.tiers.map((t, i) => { const row = el("div", "rate"); row.id = `tier-${i}`; row.append(el("span", "", `${plain(t.from)} or more`), el("b", "", `${t.off}% off`)); return row; }),
  );
  $("deal-term").replaceChildren(...card.terms.map((t, i) => option(t.name, i)));
  $("deal-billing").replaceChildren(...card.billing.map((b, i) => option(b.name, i)));
  $("deal-term").onchange = (e) => change({ term: +e.target.value });
  $("deal-billing").onchange = (e) => change({ billing: +e.target.value });
  $("deal-discount").oninput = (e) => change({ discount: +e.target.value });
  $("seller").textContent = SELLER.name; $("seller-about").textContent = SELLER.about;
  $("starts").replaceChildren(...CLIENTS.map((c, n) => { const b = el("button", "", c.kind); b.onclick = () => { restorePrices(); client = n; deal = structuredClone(c.deal); drawLines(); runDeal(); chosen = largest(); refresh(true); }; return b; }));
  // The rate card can be folded away on narrow pages and is always open on wide ones.
  const narrow = matchMedia("(max-width: 1080px)"), fold = () => { $("rate-card").open = !narrow.matches; };
  narrow.addEventListener("change", fold); fold();
  $("add-line").onclick = () => {
    const unused = card.items.findIndex((_, i) => !deal.lines.some(([item]) => item === i));
    deal.lines.push([Math.max(unused, 0), 1, 0]); drawLines(); refresh();
    $("lines").lastElementChild.querySelector("select").focus();
  };
  const order = [3, 2, 1, 0, 4, 5, 6, 7];
  $("sums").replaceChildren(...order.map((k) => {
    const b = el("button", k === 3 ? "sum big" : k > 4 ? "sum year" : "sum"), names = ["One-time charges", "Monthly, year 1", "Annual, year 1", "Total contract value", "Due at signing", "Invoiced in year 1", "Invoiced in year 2", "Invoiced in year 3"];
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
    const row = el("div", "line"), pick = el("select"), count = el("input"), raise = el("select"), total = el("button", "amount"), remove = el("button", "remove", "×");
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
    raise.append(...Array.from({ length: card.increase + 1 }, (_, n) => option(n ? `+${n}%` : "None", n)));
    raise.setAttribute("aria-label", `Line ${i + 1}: yearly price increase`);
    raise.onchange = () => { const before = deal.lines[i][2]; deal.lines[i][2] = +raise.value; chosen = { line: i }; refresh(false, null, () => { deal.lines[i][2] = before; }); };
    total.onclick = () => choose({ line: i });
    remove.setAttribute("aria-label", `Remove line ${i + 1}`);
    remove.onclick = () => { deal.lines.splice(i, 1); if (chosen.line !== undefined) chosen = { sum: 3 }; drawLines(); refresh(); ($("lines").querySelectorAll(".remove")[Math.min(i, deal.lines.length - 1)] ?? $("add-line")).focus(); };
    const cell = (name, label, ...inside) => { const box = el("div", `cell ${name}`), small = el("small", "", label); small.setAttribute("aria-hidden", true); box.append(small, ...inside); return box; };
    row.append(cell("what", "Item", pick), cell("many", "Quantity", count), cell("up", "Yearly increase", raise, el("span", "never", "–")), cell("month", "Monthly, year 1", el("span", "charge")), cell("value", "Line total", total), remove, el("span", "detail"));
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
/** Says who is selling, who is buying and what, from the deal as it stands. */
function introduce() {
  const c = CLIENTS[client], totals = new Map();
  for (const [item, quantity] of deal.lines) totals.set(item, (totals.get(item) ?? 0) + quantity);
  const things = [...totals].sort((a, b) => a[0] - b[0]).map(([item, n]) => BUYING[item](n)), last = things.pop();
  const all = things.length ? `${things.join(", ")} and ${last}` : last;
  $("client-title").textContent = $("client").textContent = c.name; $("client-about").textContent = c.about;
  $("buying").textContent = last ? `A ${card.terms[deal.term].name.replace(" years", "-year").replace(" year", "-year")} contract, billed ${card.billing[deal.billing].name.toLowerCase()}` : "Nothing yet";
  $("buying-about").textContent = last ? `${all[0].toUpperCase()}${all.slice(1)}.` : "Add a line to the order form to start.";
  [...$("starts").children].forEach((b, n) => b.setAttribute("aria-pressed", n === client));
}
/** Puts the model's answers on the form. A new deal is filled in from the top, in the order the model reads it. */
function show(fresh) {
  clearTimeout(writing);
  $("deal-term").value = deal.term; $("deal-billing").value = deal.billing; $("deal-discount").value = deal.discount;
  $("discount-value").textContent = `${deal.discount}%`;
  introduce();
  $("no-raise").hidden = deal.term > 0;
  const fills = [];
  const put = (node, text, line) => { if (node.textContent !== text && !fresh && !still && node.textContent) node.animate?.([{ color: "#fff", textShadow: "0 0 14px #a5f2d0" }, {}], 900); node.textContent = text; fills.push([node, line]); };
  deal.lines.forEach(([item], i) => {
    const row = $(`line-${i}`), x = card.items[item], token = form.answers[i].token;
    const each = { "fixed fee": "fixed fee", platform: "platform", "1,000 API calls": "thousand API calls" }[x.unit] ?? x.unit, off = x.tiered ? 100 - of(token, "found tier keep %") : 0;
    row.querySelector(".detail").textContent = `${dollars(x.cents)} per ${each}`.replace("per fixed fee", "fixed fee") + (off ? `, ${off}% volume discount` : "");
    const raise = row.querySelector(".up select"); raise.value = deal.lines[i][2]; raise.hidden = !x.recurring; raise.disabled = deal.term === 0;
    row.querySelector(".month small").textContent = x.recurring ? "Monthly, year 1" : "Charged";
    row.querySelector(".never").hidden = x.recurring;
    put(row.querySelector(".charge"), x.recurring ? amount(monthlyIn(i, 1)) : "One-time", i);
    put(row.querySelector(".amount"), amount(form.answers[i].output), i);
  });
  const top = Math.max(1, ...[5, 6, 7].map((k) => Number(form.answers[MOST_LINES + k].output)));
  for (let k = 0; k < 8; k++) {
    const b = $(`sum-${k}`), x = form.answers[MOST_LINES + k].output;
    put(b.querySelector("b"), amount(x), deal.lines.length + k * 0.4);
    if (k > 4) b.querySelector("i").style.transform = `scaleX(${Number(x) / top})`;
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
const parts = (list) => { $("path").scrollLeft = 0; $("path").replaceChildren(...list.flatMap((entry) => { if (entry === "next") return [el("span", "next")]; const [join, text, label] = entry; const part = el("span", "part"); part.append(el("b", "", text), el("small", "", label)); return join ? [el("span", "join", join), part] : [part]; })); };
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
  const [item, , increase] = deal.lines[i], x = card.items[item], end = form.answers[i].token, term = card.terms[deal.term];
  const list = [["", dollars(x.cents), x.name], ["×", plain(of(end, "quantity")), "quantity"]];
  if (of(end, "line tiered") && of(end, "found tier keep %") < 100) list.push(["×", `${of(end, "found tier keep %")}%`, "volume"]);
  if (x.recurring) {
    if (term.off) list.push(["×", `${of(end, "deal term keep %")}%`, term.name]);
    if (deal.discount) list.push(["×", `${of(end, "deal extra keep %")}%`, "extra discount"]);
    if (rises(i)) {
      list.push(["=", amount(monthlyIn(i, 1)), "a month in year 1"], "next");
      for (let year = 1; year <= deal.term + 1; year++) list.push([year > 1 ? "+" : "", amount(monthlyIn(i, year) * 12n), year > 1 ? `year ${year}, up ${increase}%` : "year 1"]);
    } else list.push(["×", plain(of(end, "months counted")), "months"]);
  }
  list.push(["=", amount(form.answers[i].output), "this line"]);
  parts(list);
  report(`Line ${i + 1}: ${amount(form.answers[i].output)}`, `The model read the ${x.name} row of the rate card, then multiplied. ${rises(i) ? `The price goes up ${increase}% at the start of each later year.` : x.recurring ? "It charges this line every month." : "It charges this line once, at signing."}`);
  return [...lineSources(i).map((l) => [...l, 0, 1]), ...(x.recurring ? termSource().map((l) => [...l, 0.5, 1]) : []), [`line-${i}`, "sum-3", 0.6, 1]];
}
function traceSum(k) {
  const answer = form.answers[MOST_LINES + k], used = deal.lines.map((_, i) => [i, share(k, i)]).filter(([, x]) => x > 0n), top = Math.max(1, ...used.map((u) => Number(u[1]))), count = of(answer.token, "months counted");
  const monthly = used.some(([i]) => of(form.answers[i].token, "line monthly") > 0);
  const raised = used.some(([i]) => rises(i));
  parts(used.length ? [...used.map(([i, x], n) => [n ? "+" : "", amount(x), card.items[deal.lines[i][0]].name]), ...(used.length > 1 ? [["=", amount(answer.output), "total"]] : [])] : [["", "$0.00", "nothing to add"]]);
  const label = $(`sum-${k}`).firstChild.textContent;
  const how = {
    0: "One attention head reads every line at once and adds up the one-time charges.",
    1: "One attention head reads every line at once and adds up the monthly charges, before any yearly increase.",
    2: "The recurring monthly charges in year 1, times 12.",
    3: `Every monthly charge for ${months(count)}${raised ? ", with the yearly increases" : ""}, plus the one-time charges.`,
    4: `Billed ${card.billing[deal.billing].name.toLowerCase()}, so the first invoice covers ${months(count)}, plus the one-time charges.`,
  }[k] ?? (count ? `${months(count)} of this contract fall in year ${k - 4}${k > 5 && raised ? ", at the increased prices" : ""}${k === 5 && form.answers[MOST_LINES].output > 0n ? ", and the one-time charges are due then too" : ""}.` : `This contract ends before year ${k - 4}.`);
  report(`${label}: ${amount(answer.output)}`, used.length ? how : deal.lines.length ? how : "Add a line to start.");
  const links = used.map(([i, x]) => [`line-${i}`, `sum-${k}`, 0, 0.35 + 0.65 * Number(x) / top]);
  if (k === 4 && monthly) links.push(["field-billing", `sum-${k}`, 0, 0.6]);
  for (const [i] of used) links.push(...lineSources(i).map((l) => [...l, 0.45, 0.6]));
  if (monthly) links.push(...termSource().map((l) => [...l, 0.9, 0.6]));
  return links;
}
/** The other direction: every amount that uses one price. */
function traceItem(item) {
  const x = card.items[item], lines = deal.lines.flatMap(([n], i) => n === item ? [i] : []), sums = [0, 1, 2, 3, 4, 5, 6, 7].filter((k) => lines.some((i) => share(k, i) > 0n));
  parts([["", dollars(x.cents), `for each ${x.unit}${x.recurring ? " a month" : ""}`]]);
  report(`${x.name} price`, lines.length ? `This price is one of the model's weights, and it affects ${lines.length + sums.length} amounts. Change it in the rate card and watch them move.` : "This deal doesn't use it. Add it as a line, or choose another price.");
  return [...lines.map((i) => [`item-${item}`, `line-${i}`, 0, 1]), ...lines.flatMap((i) => sums.filter((k) => share(k, i) > 0n).map((k) => [`line-${i}`, `sum-${k}`, 0.45, 0.8]))];
}
/** Draws a curve for each link, behind the text. Links are [from, to, delay, strength]. */
function wires(links, quiet) {
  drawn = links;
  const svg = $("wires"), frame = $("board").getBoundingClientRect(), seen = new Set();
  svg.setAttribute("viewBox", `0 0 ${frame.width} ${frame.height}`); svg.setAttribute("width", frame.width); svg.setAttribute("height", frame.height);
  svg.replaceChildren(...links.flatMap(([from, to, delay = 0, strength = 1]) => {
    const key = `${from} ${to}`, a = $(from)?.getBoundingClientRect(), b = $(to)?.getBoundingClientRect();
    if (!a?.width || !b?.width || seen.has(key)) return [];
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
// The page opens on the film. A link to a deal opens the order form.
if (fromLink(location.hash)) { setMode("deal"); show(true); } else setMode("learn");
