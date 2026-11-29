// Staff Analytics page: charts built from every reported case.
// Uses the same API as the triage dashboard (SCRUM-25), so it needs an employee login:
//   GET /api/employee/cases  ->  { cases: [...], summary: { medianTriageMinutes, ... } }
// Every number here is worked out in this file from that list. Nothing new is stored.

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

// Each scam type keeps the same colour everywhere (colour follows the type, not its rank).
// Types not listed here share the grey "other" colour.
const TYPE_COLORS = {
  Investment: "c1",
  Impersonation: "c2",
  "E-commerce": "c3",
  Phishing: "c4",
  "Job scam": "c5",
  "Login code": "c6",
  "QR payment": "c7",
};
const typeColor = (name) => TYPE_COLORS[name] || "c-other";

// How long open cases have waited: older = darker
const AGE_BUCKETS = [
  { label: "Under 1 hour", max: HOUR, cls: "age-1" },
  { label: "1 to 4 hours", max: 4 * HOUR, cls: "age-2" },
  { label: "4 to 24 hours", max: DAY, cls: "age-3" },
  { label: "Over 1 day", max: Infinity, cls: "age-4" },
];

const sgd = (n) => `S$${Math.round(n).toLocaleString("en-SG")}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const isOpen = (c) => c.status !== "closed";
const TREND_DAYS = 30; // the trend chart covers the last month
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

function ageText(ms) {
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / 60000))} min`;
  if (ms < DAY) return `${Math.round(ms / HOUR)} h`;
  return plural(Math.round(ms / DAY), "day");
}

// ---------- API ----------
async function loadCases() {
  const response = await fetch(`${apiBaseUrl}/api/employee/cases`, { credentials: "include" });
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    // no JSON body
  }
  if (!response.ok) {
    const err = new Error((data && data.error) || `Something went wrong (${response.status}).`);
    err.status = response.status;
    throw err;
  }
  return data;
}

// ---------- Headline numbers ----------
function renderKpis(cases, summary, now) {
  const thisWeek = cases.filter((c) => now - new Date(c.createdAt) < 7 * DAY).length;
  const lastWeek = cases.filter((c) => {
    const age = now - new Date(c.createdAt);
    return age >= 7 * DAY && age < 14 * DAY;
  }).length;
  const open = cases.filter(isOpen);
  const closed = cases.filter((c) => !isOpen(c));
  const scams = closed.filter((c) => c.resolution === "scam");
  const atRisk = open.reduce((sum, c) => sum + (c.amount || 0), 0);

  document.getElementById("kpiWeek").textContent = thisWeek;
  const diff = thisWeek - lastWeek;
  document.getElementById("kpiWeekSub").innerHTML = lastWeek || thisWeek
    ? `<span class="${diff > 0 ? "up" : diff < 0 ? "down" : ""}">${diff > 0 ? "▲" : diff < 0 ? "▼" : "="} ${Math.abs(diff)}</span> compared with the week before`
    : "No reports in the last two weeks";

  document.getElementById("kpiRisk").textContent = sgd(atRisk);
  document.getElementById("kpiRiskSub").textContent = `Across ${plural(open.length, "open case")}`;

  document.getElementById("kpiScams").textContent = scams.length;
  document.getElementById("kpiScamsSub").textContent = closed.length
    ? `${Math.round((scams.length / closed.length) * 100)}% of ${plural(closed.length, "closed case")}`
    : "No cases closed yet";

  const m = summary && summary.medianTriageMinutes;
  document.getElementById("kpiTriage").textContent = m === null || m === undefined ? "-" : m < 60 ? `${m} min` : `${(m / 60).toFixed(1)} h`;
}

// ---------- Trend: a column per day (last 30 days) or per month ----------
// Each period: { label, tipLabel, axisLabel, total, amount }
function dailyPeriods(cases, now) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const days = [];
  for (let i = TREND_DAYS - 1; i >= 0; i -= 1) {
    const d = new Date(today.getTime() - i * DAY);
    const last = i === 0;
    days.push({
      key: dayKey(d),
      tipLabel: d.toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short" }),
      tableLabel: d.toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short" }),
      axisLabel: i % 7 === 0 ? (last ? "Today" : d.toLocaleDateString("en-SG", { day: "numeric", month: "short" })) : "", // a label every week
      total: 0,
      amount: 0,
    });
  }
  const byKey = Object.fromEntries(days.map((d) => [d.key, d]));
  cases.forEach((c) => {
    const d = byKey[dayKey(new Date(c.createdAt))];
    if (!d) return;
    d.total += 1;
    d.amount += c.amount || 0;
  });
  return days;
}

// From the month of the oldest case to this month (at least 3 months, at most 12)
function monthlyPeriods(cases, now) {
  const end = new Date(now);
  const oldest = cases.reduce((min, c) => Math.min(min, new Date(c.createdAt).getTime()), now);
  const start = new Date(oldest);
  let count = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth()) + 1;
  count = Math.min(12, Math.max(3, count));

  // If records start part-way through the first month, say so, so it doesn't look like a quiet month
  const partStart = start.getDate() > 1 && count === (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth()) + 1;

  const months = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const m = new Date(end.getFullYear(), end.getMonth() - i, 1);
    const current = i === 0;
    const first = i === count - 1 && partStart;
    const name = m.toLocaleDateString("en-SG", { month: "short", year: "numeric" });
    const short = m.toLocaleDateString("en-SG", { month: "short" });
    const from = start.toLocaleDateString("en-SG", { day: "numeric", month: "short" });
    months.push({
      key: `${m.getFullYear()}-${m.getMonth()}`,
      tipLabel: current ? `${name} (so far)` : first ? `${name} (records start ${from})` : name,
      tableLabel: current ? `${name} (so far)` : first ? `${name} (from ${from})` : name,
      axisLabel: current ? `${short} (so far)` : first ? `${short} (from ${start.getDate()})` : short,
      total: 0,
      amount: 0,
    });
  }
  const byKey = Object.fromEntries(months.map((m) => [m.key, m]));
  cases.forEach((c) => {
    const d = new Date(c.createdAt);
    const m = byKey[`${d.getFullYear()}-${d.getMonth()}`];
    if (!m) return;
    m.total += 1;
    m.amount += c.amount || 0;
  });
  return months;
}

function renderTrend(cases, now, mode) {
  const monthly = mode === "months";
  const periods = monthly ? monthlyPeriods(cases, now) : dailyPeriods(cases, now);

  document.getElementById("trendTitle").textContent = monthly ? "Reports by month" : `Reports over the last ${TREND_DAYS} days`;
  document.getElementById("trendSub").textContent = monthly
    ? "New cases each month. Hover a bar for the number and money involved."
    : "New cases each day. Hover a bar for the number and money involved.";

  const peak = Math.max(...periods.map((p) => p.total), 1);
  const step = peak > 50 ? 20 : peak > 20 ? 10 : 2;
  const top = Math.max(step, Math.ceil(peak / step) * step); // a round number for the top gridline

  const cols = periods
    .map((p) => {
      const tip = `<strong>${escapeHtml(p.tipLabel)}</strong>${plural(p.total, "report")}${p.amount ? `<span>${sgd(p.amount)} involved</span>` : ""}`;
      return `<div class="trend-col" tabindex="0" data-tip="${escapeHtml(tip)}" aria-label="${escapeHtml(p.tipLabel)}: ${plural(p.total, "report")}">
        <div class="trend-stack">${p.total ? `<i class="c-trend" style="height:${(p.total / top) * 100}%"></i>` : ""}</div>
        <span class="trend-x">${escapeHtml(p.axisLabel)}</span>
      </div>`;
    })
    .join("");

  const grid = [top, top / 2, 0].map((v) => `<div class="trend-grid" style="bottom:${(v / top) * 100}%"><span>${v}</span></div>`).join("");
  document.getElementById("trend").innerHTML = `<div class="trend-plot${monthly ? " monthly" : ""}">${grid}<div class="trend-cols">${cols}</div></div>`;

  document.getElementById("trendTable").innerHTML = `<table class="cases"><thead><tr><th>${monthly ? "Month" : "Day"}</th><th class="right">Reports</th><th class="right">Money involved</th></tr></thead><tbody>${periods
    .map((p) => `<tr><td>${escapeHtml(p.tableLabel)}</td><td class="right num">${p.total}</td><td class="right num">${sgd(p.amount)}</td></tr>`)
    .join("")}</tbody></table>`;
}

// ---------- Horizontal bars (scam types, red flags) ----------
function hbarsHtml(rows, { colorOf, valueText, tipText }) {
  if (!rows.length) return `<li class="an-empty">Nothing to show yet.</li>`;
  const top = Math.max(...rows.map((r) => r.value), 1);
  return rows
    .map((r) => {
      const width = r.value ? Math.max(1.5, (r.value / top) * 100) : 0;
      return `<li class="hbar" tabindex="0" data-tip="${escapeHtml(tipText(r))}">
        <span class="hbar-label">${escapeHtml(r.name)}</span>
        <span class="hbar-track"><i class="${colorOf(r)}" style="width:${width}%"></i></span>
        <span class="hbar-value num">${escapeHtml(valueText(r))}</span>
      </li>`;
    })
    .join("");
}

function renderTypes(cases) {
  const groups = {};
  cases.forEach((c) => {
    const name = c.type || "Other";
    const g = (groups[name] = groups[name] || { name, value: 0, count: 0, open: 0 });
    g.value += c.amount || 0;
    g.count += 1;
    if (isOpen(c)) g.open += 1;
  });
  const rows = Object.values(groups).sort((a, b) => b.value - a.value || b.count - a.count);
  document.getElementById("typeBars").innerHTML = hbarsHtml(rows, {
    colorOf: (r) => typeColor(r.name),
    valueText: (r) => (r.value ? sgd(r.value) : "No transfer"),
    tipText: (r) => `<strong>${escapeHtml(r.name)}</strong>${r.value ? `${sgd(r.value)} at stake` : "No money transfer (e.g. account access)"}<span>${plural(r.count, "case")}, ${r.open} still open</span>`,
  });
}

function renderFlags(cases) {
  const counts = {};
  cases.forEach((c) => (Array.isArray(c.signals) ? c.signals : []).forEach((s) => {
    const name = String(s).trim();
    if (name) counts[name] = (counts[name] || 0) + 1;
  }));
  const rows = Object.entries(counts)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name))
    .slice(0, 6);
  document.getElementById("flagBars").innerHTML = hbarsHtml(rows, {
    colorOf: () => "c-flag",
    valueText: (r) => String(r.value),
    tipText: (r) => `<strong>${escapeHtml(r.name)}</strong>Found in ${plural(r.value, "case")} (${Math.round((r.value / cases.length) * 100)}% of all cases)`,
  });
}

// ---------- Backlog age: columns, older = darker ----------
function renderAge(cases, now) {
  const open = cases.filter(isOpen);
  const buckets = AGE_BUCKETS.map((b) => ({ ...b, count: 0, amount: 0 }));
  open.forEach((c) => {
    const age = now - new Date(c.createdAt);
    const b = buckets.find((x) => age < x.max);
    b.count += 1;
    b.amount += c.amount || 0;
  });
  const top = Math.max(...buckets.map((b) => b.count), 1);
  document.getElementById("ageCols").innerHTML = open.length
    ? buckets
        .map((b) => `<div class="age-col" tabindex="0" data-tip="${escapeHtml(`<strong>${b.label}</strong>${plural(b.count, "open case")}${b.amount ? `<span>${sgd(b.amount)} at stake</span>` : ""}`)}">
          <span class="age-count num">${b.count}</span>
          <div class="age-bar"><i class="${b.cls}" style="height:${b.count ? Math.max(4, (b.count / top) * 100) : 0}%"></i></div>
          <span class="age-label">${b.label}</span>
        </div>`)
        .join("")
    : `<p class="an-empty">No open cases right now.</p>`;
}

// ---------- Needs attention: open cases with the most money at stake, then the longest wait ----------
function renderAttention(cases, now) {
  const rows = cases
    .filter(isOpen)
    .sort((a, b) => (b.amount || 0) - (a.amount || 0) || new Date(a.createdAt) - new Date(b.createdAt))
    .slice(0, 5);
  document.getElementById("attnList").innerHTML = rows.length
    ? rows
        .map((c) => {
          const waited = now - new Date(c.createdAt);
          const tone = waited >= DAY ? "age-4" : waited >= 4 * HOUR ? "age-3" : "age-2";
          return `<li>
            <a href="employee-dashboard.html?case=${encodeURIComponent(c.id)}">
              <span class="attn-age ${tone}" title="Waiting ${ageText(waited)}">${ageText(waited).replace(" days", "d").replace(" day", "d")}</span>
              <span class="attn-main"><strong>${escapeHtml(c.looksLike || c.type)}</strong><span>${escapeHtml(c.ref)}, ${escapeHtml(c.type)}, ${escapeHtml((c.statusLabel || "").toLowerCase())}</span></span>
              <span class="attn-amount num">${c.amount === null || c.amount === undefined ? "Account access" : sgd(c.amount)}</span>
            </a>
          </li>`;
        })
        .join("")
    : `<li class="an-empty">No open cases right now.</li>`;
}

// ---------- Tooltip (mouse and keyboard) ----------
const tip = document.getElementById("tip");
function showTip(target) {
  tip.innerHTML = target.dataset.tip;
  tip.hidden = false;
  const box = target.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  let left = box.left + box.width / 2 - t.width / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - t.width - 8));
  let top = box.top - t.height - 8;
  if (top < 8) top = box.bottom + 8;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}
const hideTip = () => (tip.hidden = true);
["mouseover", "focusin"].forEach((evt) =>
  document.addEventListener(evt, (e) => {
    const t = e.target.closest && e.target.closest("[data-tip]");
    if (t) showTip(t);
  })
);
["mouseout", "focusout"].forEach((evt) =>
  document.addEventListener(evt, (e) => {
    if (e.target.closest && e.target.closest("[data-tip]")) hideTip();
  })
);
window.addEventListener("scroll", hideTip, { passive: true });

// ---------- Trend toggle ----------
let latest = null; // last loaded { cases, now }, so switching views doesn't reload
let trendMode = "days";
try {
  if (localStorage.getItem("sb-trend-mode") === "months") trendMode = "months";
} catch (error) {
  // storage blocked: keep the default
}

function syncTrendTabs() {
  document.querySelectorAll("#trendMode [data-mode]").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.mode === trendMode)));
}
document.querySelectorAll("#trendMode [data-mode]").forEach((tab) =>
  tab.addEventListener("click", () => {
    trendMode = tab.dataset.mode;
    syncTrendTabs();
    try {
      localStorage.setItem("sb-trend-mode", trendMode);
    } catch (error) {
      // storage blocked: the choice just isn't remembered
    }
    if (latest) renderTrend(latest.cases, latest.now, trendMode);
  })
);
syncTrendTabs();

// ---------- Start ----------
function showMessage(html) {
  const el = document.getElementById("message");
  el.innerHTML = html;
  el.hidden = !html;
}

async function init() {
  const btn = document.getElementById("refreshBtn");
  btn.disabled = true;
  try {
    const { cases, summary } = await loadCases();
    const now = Date.now();
    renderKpis(cases, summary, now);
    latest = { cases, now };
    renderTrend(cases, now, trendMode);
    renderTypes(cases);
    renderAge(cases, now);
    renderAttention(cases, now);
    renderFlags(cases);
    showMessage(cases.length ? "" : "No cases have been reported yet. The charts fill in as customers send reports.");
    document.getElementById("dashboard").hidden = !cases.length;
    document.getElementById("updatedAt").textContent = `Updated ${new Date(now).toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" })}`;
  } catch (error) {
    let message = `Couldn't load the cases. ${escapeHtml(error.message)}`;
    if (error.status === 401) message = 'Log in with an OCBC staff account to see analytics. <a href="login.html">Go to log in</a>';
    else if (error.status === 403) message = "This page is for OCBC staff accounts only.";
    else if (error.status === undefined) message = "Couldn't reach the server. Check that it is running, then reload this page.";
    showMessage(message);
    document.getElementById("dashboard").hidden = true;
  } finally {
    btn.disabled = false;
  }
}

document.getElementById("refreshBtn").addEventListener("click", init);
init();
