// Navigation
document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("view-" + btn.dataset.view).classList.add("active");
  });
});

// Mode sombre
document.getElementById("btn-theme").addEventListener("click", (e) => {
  document.body.classList.toggle("dark");
  e.target.textContent = document.body.classList.contains("dark") ? "Mode Clair" : "Mode Sombre";
});

// Impression / PDF
document.getElementById("btn-print-pdf").addEventListener("click", () => window.print());

const store = {
  year: 2026,
  base: 365,
  irpp: 20,
  valDays: 7,
  minBalanceRule: true,
  noOverdraftRule: true,
  loyaltyRule: false,
  rates: [
    { start: "01-01", end: "06-30", rate: 3.5 },
    { start: "07-01", end: "12-31", rate: 4.0 }
  ],
  holidays: ["01/01", "20/03", "01/05", "25/07", "13/08", "15/10"],
  ops: [
    { date: "2026-01-15", type: "depot", amount: 2500, label: "Versement initial" },
    { date: "2026-04-10", type: "depot", amount: 800, label: "Versement épargne" },
    { date: "2026-06-22", type: "retrait", amount: 400, label: "Retrait ponctuel" },
    { date: "2026-09-05", type: "depot", amount: 1200, label: "Versement complémentaire" }
  ],
  rows: []
};

let mainChart = null;
let cmpChart = null;

function parseUTC(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toISO(dt) {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function toFR(iso) {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function daysBetween(a, b) {
  return Math.round((parseUTC(b) - parseUTC(a)) / 86400000);
}

function isHoliday(dt) {
  const dm = `${String(dt.getUTCDate()).padStart(2, "0")}/${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
  return store.holidays.includes(dm);
}

function shiftWorking(iso, days, dir) {
  const dt = parseUTC(iso);
  let left = days;
  while (left > 0) {
    dt.setUTCDate(dt.getUTCDate() + dir);
    if (dt.getUTCDay() !== 0 && !isHoliday(dt)) left--;
  }
  return toISO(dt);
}

function rateAt(iso, stabilityDays) {
  const mmdd = iso.slice(5);
  let baseRate = store.rates.length ? Number(store.rates[store.rates.length - 1].rate) : 3.0;
  for (const r of store.rates) {
    if (mmdd >= r.start && mmdd <= r.end) {
      baseRate = Number(r.rate);
      break;
    }
  }
  if (store.loyaltyRule) {
    if (stabilityDays >= 730) baseRate += 1.0;
    else if (stabilityDays >= 365) baseRate += 0.5;
  }
  return baseRate;
}

function setAlert(msg) {
  const el = document.getElementById("alert-banner");
  if (!msg) {
    el.style.display = "none";
    el.textContent = "";
  } else {
    el.style.display = "block";
    el.textContent = msg;
  }
}

function simulate() {
  store.year = Number(document.getElementById("cse-year").value) || 2026;
  store.base = Number(document.getElementById("cse-base").value) || 365;
  store.irpp = Number(document.getElementById("cse-irpp").value) || 0;
  store.valDays = Number(document.getElementById("cse-val-days").value) || 0;
  store.minBalanceRule = document.getElementById("rule-min-balance").checked;
  store.noOverdraftRule = document.getElementById("rule-no-overdraft").checked;
  store.loyaltyRule = document.getElementById("rule-loyalty").checked;

  let alertMsg = "";
  let runningCheck = 0;
  const sortedOps = [...store.ops].sort((a, b) => a.date.localeCompare(b.date));
  for (const op of sortedOps) {
    runningCheck += op.type === "depot" ? Number(op.amount) : -Number(op.amount);
    if (store.noOverdraftRule && runningCheck < 0) {
      alertMsg = `Alerte : retrait du ${toFR(op.date)} entraîne un solde négatif (${runningCheck.toFixed(3)} TND).`;
    } else if (store.minBalanceRule && runningCheck > 0 && runningCheck < 5) {
      alertMsg = `Attention : solde de ${runningCheck.toFixed(3)} TND inférieur au minimum réglementaire de 5 TND.`;
    }
  }
  setAlert(alertMsg);

  const quarters = [`${store.year}-03-31`, `${store.year}-06-30`, `${store.year}-09-30`, `${store.year}-12-31`];
  const valuedOps = store.ops.map((op) => ({
    date: op.type === "depot" ? shiftWorking(op.date, store.valDays, 1) : shiftWorking(op.date, store.valDays, -1),
    kind: "op",
    label: `${op.label || (op.type === "depot" ? "Versement" : "Retrait")} (${toFR(op.date)})`,
    delta: op.type === "depot" ? Number(op.amount) : -Number(op.amount)
  }));

  const qEvents = quarters.map((q, idx) => ({
    date: q,
    kind: "q",
    label: `Arrêté trimestriel T${idx + 1} (${toFR(q)})`,
    delta: 0
  }));

  const events = [...valuedOps, ...qEvents].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.kind === "op" ? -1 : 1;
  });

  let balance = 0;
  let lastChangeDate = events.length ? events[0].date : `${store.year}-01-01`;
  let qGross = 0;
  let totGross = 0;
  let totTax = 0;
  let totNet = 0;
  const rows = [];

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const nextDate = i < events.length - 1 ? events[i + 1].date : `${store.year}-12-31`;
    const days = Math.max(0, daysBetween(ev.date, nextDate));

    if (ev.kind === "op") {
      balance += ev.delta;
      lastChangeDate = ev.date;
    }

    const stability = Math.max(0, daysBetween(lastChangeDate, ev.date));
    const eligible = !(store.minBalanceRule && balance < 5) && !(store.noOverdraftRule && balance < 0);
    const rate = rateAt(ev.date, stability);
    const gross = eligible && balance > 0 && days > 0 ? (balance * (rate / 100) * days) / store.base : 0;

    qGross += gross;
    totGross += gross;

    let net = 0;
    if (ev.kind === "q") {
      const tax = qGross * (store.irpp / 100);
      net = qGross - tax;
      balance += net;
      totTax += tax;
      totNet += net;
      qGross = 0;
    }

    rows.push({
      date: ev.date,
      kind: ev.kind,
      label: ev.label,
      delta: ev.kind === "q" ? net : ev.delta,
      balance,
      days,
      rate,
      gross,
      net
    });
  }

  store.rows = rows;
  renderAll(balance, totGross, totTax, totNet, rows);
}

function renderAll(finalBal, gross, tax, net, rows) {
  document.getElementById("kpi-final").textContent = `${finalBal.toFixed(3)} TND`;
  document.getElementById("kpi-gross").textContent = `${gross.toFixed(3)} TND`;
  document.getElementById("kpi-tax").textContent = `${tax.toFixed(3)} TND`;
  document.getElementById("kpi-net").textContent = `${net.toFixed(3)} TND`;

  const client = document.getElementById("client-name").value;
  const rib = document.getElementById("account-rib").value;
  document.getElementById("statement-meta").textContent =
    `Titulaire : ${client} | Livret : ${rib} | Exercice : ${store.year} | Base : ${store.base}j | IRPP : ${store.irpp}%`;

  const tbody = document.getElementById("scale-tbody");
  tbody.innerHTML = "";
  rows.forEach((r) => {
    const tr = document.createElement("tr");
    if (r.kind === "q") tr.classList.add("q-row");
    tr.innerHTML = `
      <td>${toFR(r.date)}</td>
      <td>${r.label}</td>
      <td class="num">${r.delta >= 0 ? "+" : ""}${r.delta.toFixed(3)}</td>
      <td class="num">${r.balance.toFixed(3)}</td>
      <td class="num">${r.days}</td>
      <td class="num">${r.rate.toFixed(2)}%</td>
      <td class="num">${r.gross.toFixed(3)}</td>
      <td class="num">${r.kind === "q" ? r.net.toFixed(3) : "—"}</td>
    `;
    tbody.appendChild(tr);
  });

  renderMainChart(rows);
}

function renderMainChart(rows) {
  const ctx = document.getElementById("main-chart").getContext("2d");
  if (mainChart) mainChart.destroy();
  mainChart = new Chart(ctx, {
    type: "bar",
    data: {
      labels: rows.map((r) => toFR(r.date)),
      datasets: [
        {
          type: "line",
          label: "Solde (TND)",
          data: rows.map((r) => Number(r.balance.toFixed(3))),
          borderColor: "#2563eb",
          backgroundColor: "rgba(37,99,235,0.12)",
          yAxisID: "y",
          tension: 0.25
        },
        {
          type: "bar",
          label: "Intérêts nets capitalisés (TND)",
          data: rows.map((r) => (r.kind === "q" ? Number(r.net.toFixed(3)) : 0)),
          backgroundColor: "#0d9488",
          yAxisID: "y1"
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: { position: "left" },
        y1: { position: "right", grid: { drawOnChartArea: false } }
      }
    }
  });
}

function renderOps() {
  const tb = document.getElementById("ops-tbody");
  tb.innerHTML = "";
  store.ops.forEach((op, idx) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${toFR(op.date)}</td>
      <td>${op.type === "depot" ? "Crédit" : "Débit"}</td>
      <td>${op.label || "—"}</td>
      <td class="num">${Number(op.amount).toFixed(3)}</td>
      <td><button class="icon-del" data-del="${idx}">✕</button></td>
    `;
    tb.appendChild(tr);
  });
  tb.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.ops.splice(Number(btn.dataset.del), 1);
      renderOps();
      simulate();
    });
  });
}

function renderRates() {
  const box = document.getElementById("rates-list");
  box.innerHTML = "";
  store.rates.forEach((r, i) => {
    const div = document.createElement("div");
    div.className = "rate-row";
    div.innerHTML = `
      <input type="text" value="${r.start}" data-i="${i}" data-f="start" />
      <input type="text" value="${r.end}" data-i="${i}" data-f="end" />
      <input type="number" step="0.05" value="${r.rate}" data-i="${i}" data-f="rate" />
      <button class="icon-del" data-dr="${i}">✕</button>
    `;
    box.appendChild(div);
  });
  box.querySelectorAll("input").forEach((inp) => {
    inp.addEventListener("change", (e) => {
      const i = Number(e.target.dataset.i);
      const f = e.target.dataset.f;
      store.rates[i][f] = f === "rate" ? Number(e.target.value) : e.target.value.trim();
      simulate();
    });
  });
  box.querySelectorAll("[data-dr]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.rates.splice(Number(btn.dataset.dr), 1);
      renderRates();
      simulate();
    });
  });

  const hbox = document.getElementById("holidays-list");
  hbox.innerHTML = "";
  store.holidays.forEach((h, i) => {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.innerHTML = `${h} <button data-dh="${i}">×</button>`;
    hbox.appendChild(chip);
  });
  hbox.querySelectorAll("[data-dh]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.holidays.splice(Number(btn.dataset.dh), 1);
      renderRates();
      simulate();
    });
  });
}

document.getElementById("op-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const date = document.getElementById("op-date").value;
  const type = document.getElementById("op-type").value;
  const amount = Number(document.getElementById("op-amount").value);
  const label = document.getElementById("op-label").value.trim();
  if (!date || amount <= 0) return;
  store.ops.push({ date, type, amount, label });
  renderOps();
  simulate();
});

document.getElementById("btn-gen-auto").addEventListener("click", () => {
  const amt = Number(document.getElementById("auto-amount").value) || 0;
  const day = Math.min(28, Math.max(1, Number(document.getElementById("auto-day").value) || 1));
  const months = Math.min(12, Math.max(1, Number(document.getElementById("auto-months").value) || 1));
  for (let m = 1; m <= months; m++) {
    const iso = `${store.year}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    store.ops.push({ date: iso, type: "depot", amount: amt, label: "Versement programmé" });
  }
  renderOps();
  simulate();
});

document.getElementById("btn-clear-ops").addEventListener("click", () => {
  store.ops = [];
  renderOps();
  simulate();
});

document.getElementById("btn-add-rate").addEventListener("click", () => {
  store.rates.push({ start: "01-01", end: "12-31", rate: 3.5 });
  renderRates();
  simulate();
});

document.getElementById("btn-add-holiday").addEventListener("click", () => {
  const val = document.getElementById("new-holiday").value.trim();
  if (val && !store.holidays.includes(val)) {
    store.holidays.push(val);
    document.getElementById("new-holiday").value = "";
    renderRates();
    simulate();
  }
});

document.getElementById("btn-export-csv").addEventListener("click", () => {
  const lines = ["Date_Valeur;Libelle;Mouvement;Solde;Jours;Taux_pct;Interet_Brut;Interet_Net"];
  store.rows.forEach((r) => {
    lines.push([toFR(r.date), `"${r.label}"`, r.delta.toFixed(3), r.balance.toFixed(3), r.days, r.rate.toFixed(2), r.gross.toFixed(3), r.net.toFixed(3)].join(";"));
  });
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `releve_cse_${store.year}.csv`;
  a.click();
});

["cse-year", "cse-base", "cse-irpp", "cse-val-days", "rule-min-balance", "rule-no-overdraft", "rule-loyalty", "client-name", "account-rib"]
  .forEach((id) => document.getElementById(id).addEventListener("change", simulate));

// Vue 2 : Comparateur & Inflation
function runCompare() {
  const c0 = Number(document.getElementById("cmp-c0").value) || 0;
  const i = (Number(document.getElementById("cmp-rate").value) || 0) / 100;
  const years = Number(document.getElementById("cmp-years").value) || 1;
  const j = (Number(document.getElementById("cmp-infl").value) || 0) / 100;

  const labels = [];
  const simpleSeries = [];
  const compoundSeries = [];

  for (let t = 0; t <= years; t++) {
    labels.push(`An ${t}`);
    simpleSeries.push(Number((c0 * (1 + i * t)).toFixed(2)));
    compoundSeries.push(Number((c0 * Math.pow(1 + i, t)).toFixed(2)));
  }

  const realRate = ((i - j) / (1 + j)) * 100;
  const realPurchasingPower = compoundSeries[years] / Math.pow(1 + j, years);

  document.getElementById("cmp-summary").innerHTML = `
    <div><strong>Valeur finale (Intérêt simple) :</strong> ${simpleSeries[years].toFixed(2)} TND</div>
    <div><strong>Valeur finale (Intérêt composé) :</strong> ${compoundSeries[years].toFixed(2)} TND</div>
    <div><strong>Taux d'intérêt réel corrigé :</strong> ${realRate.toFixed(2)}%</div>
    <div><strong>Pouvoir d'achat équivalent (en TND d'aujourd'hui) :</strong> ${realPurchasingPower.toFixed(2)} TND</div>
  `;

  const ctx = document.getElementById("cmp-chart").getContext("2d");
  if (cmpChart) cmpChart.destroy();
  cmpChart = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [
        { label: "Intérêt simple", data: simpleSeries, borderColor: "#0d9488", tension: 0.2 },
        { label: "Intérêt composé", data: compoundSeries, borderColor: "#2563eb", tension: 0.2 }
      ]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });
}

document.getElementById("btn-run-compare").addEventListener("click", runCompare);

// Vue 3 : Objectif d'épargne
const goalModeEl = document.getElementById("goal-mode");
goalModeEl.addEventListener("change", () => {
  const m = goalModeEl.value;
  document.getElementById("g-c0").style.display = m === "C0" ? "none" : "flex";
  document.getElementById("g-t").style.display = m === "t" ? "none" : "flex";
  document.getElementById("g-n").style.display = m === "n" ? "none" : "flex";
});

document.getElementById("btn-calc-goal").addEventListener("click", () => {
  const m = goalModeEl.value;
  const V = Number(document.getElementById("goal-target").value) || 0;
  const c0 = Number(document.getElementById("goal-c0").value) || 0;
  const t = (Number(document.getElementById("goal-t").value) || 0) / 100;
  const n = Number(document.getElementById("goal-n").value) || 0;
  const box = document.getElementById("goal-result");

  if (m === "C0") {
    const reqC0 = V / (1 + t * n);
    box.innerHTML = `<strong>Capital initial nécessaire :</strong> ${reqC0.toFixed(2)} TND`;
  } else if (m === "n") {
    const reqN = t > 0 ? (V - c0) / (c0 * t) : 0;
    box.innerHTML = `<strong>Durée nécessaire :</strong> ${reqN.toFixed(2)} an(s) (${(reqN * 12).toFixed(1)} mois)`;
  } else if (m === "t") {
    const reqT = (c0 > 0 && n > 0) ? (((V - c0) / (c0 * n)) * 100) : 0;
    box.innerHTML = `<strong>Taux annuel requis :</strong> ${reqT.toFixed(2)}%`;
  }
});

renderOps();
renderRates();
simulate();
runCompare();
