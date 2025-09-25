// Helper
const $ = (s) => document.querySelector(s);
const toISO = (d) => {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
};
const fmt = (d) => new Date(d).toLocaleDateString();
const fmtTime = (ts) => {
  if (!ts) return "";
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
};
const currency = (n) => `£${Number(n || 0).toFixed(2)}`;
const todayISO = () => toISO(new Date());

// --- Default Pay Rate helpers (sticky) ---
const getDefaultRate = () => {
  const raw = localStorage.getItem("DEFAULT_PAY_RATE");
  const n = raw == null || raw === "" ? NaN : parseFloat(raw);
  return Number.isNaN(n) ? NaN : n;
};
const setDefaultRate = (val) => {
  if (typeof val === "number" && !Number.isNaN(val) && val >= 0) {
    localStorage.setItem("DEFAULT_PAY_RATE", String(val));
  }
};

// Local state
let editingId = null;

// 🔹 Pagination state for Recent
const ENTRIES_STEP = 5;
let entriesLimit = ENTRIES_STEP;

// Password handling
function getAuthHeaders() {
  const pass = localStorage.getItem("APP_PASSWORD") || "";
  return pass ? { "x-app-password": pass } : {};
}
$("#savePass")?.addEventListener("click", () => {
  const v = $("#appPass")?.value.trim();
  if (!v) return alert("Enter a password first.");
  localStorage.setItem("APP_PASSWORD", v);
  alert("Saved!");
});

// Default pay rate controls in Settings
$("#saveDefaultRate")?.addEventListener("click", () => {
  const v = parseFloat($("#defaultRate")?.value || "");
  if (Number.isNaN(v) || v < 0) return alert("Enter a valid default pay rate.");
  setDefaultRate(v);
  if ($("#pay_rate") && !$("#pay_rate").value) $("#pay_rate").value = String(v);
  alert("Default pay rate saved.");
});

// Init dates + saved values
(function init() {
  const t = new Date();
  $("#worked_date") && ($("#worked_date").value = toISO(t));
  $("#from") && ($("#from").value = toISO(new Date(t.getFullYear(), t.getMonth(), 1)));
  $("#to")   && ($("#to").value   = toISO(new Date(t.getFullYear(), t.getMonth()+1, 0)));

  const savedPass = localStorage.getItem("APP_PASSWORD");
  if (savedPass && $("#appPass")) $("#appPass").value = savedPass;

  const savedRate = getDefaultRate();
  if (!Number.isNaN(savedRate)) {
    if ($("#defaultRate")) $("#defaultRate").value = savedRate;
    if ($("#pay_rate") && !$("#pay_rate").value) $("#pay_rate").value = savedRate;
  }

  if ($("#lastPaidUpTo")) $("#lastPaidUpTo").value = toISO(new Date(t.getFullYear(), t.getMonth(), t.getDate()-1));
})();

// Submit form: create or update
$("#logForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();

  const worked_date = $("#worked_date")?.value;
  const notes = $("#notes")?.value || null;
  const clock_in = ($("#clock_in")?.value || "").trim();
  const clock_out = ($("#clock_out")?.value || "").trim();
  const hoursVal = $("#hours")?.value;
  const hoursNum = hoursVal === "" || hoursVal == null ? NaN : parseFloat(hoursVal);

  // Pay rate: prefer input, fallback to saved default
  const prVal = $("#pay_rate")?.value;
  let pay_rate = prVal === "" || prVal == null ? NaN : parseFloat(prVal);
  if (Number.isNaN(pay_rate)) {
    const def = getDefaultRate();
    if (!Number.isNaN(def)) pay_rate = def;
  }
  if (!Number.isNaN(pay_rate) && pay_rate >= 0) setDefaultRate(pay_rate);

  if (!worked_date) return alert("Please pick a date.");

  const payload = { worked_date, notes };
  if (clock_in && clock_out) {
    payload.clock_in = clock_in;
    payload.clock_out = clock_out;
  } else if (!Number.isNaN(hoursNum) && hoursNum >= 0) {
    payload.hours = hoursNum;
  } else {
    alert("Provide BOTH clock in & out times (HH:MM) OR a valid Hours number.");
    return;
  }
  if (!Number.isNaN(pay_rate) && pay_rate >= 0) payload.pay_rate = pay_rate;

  const isEdit = !!editingId;
  const url = isEdit ? `/api/entries/${editingId}` : "/api/log";
  const method = isEdit ? "PUT" : "POST";

  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const err = await res.json().catch(()=>({}));
    alert((isEdit ? "Update" : "Save") + " failed: " + (err.error || res.status));
    return;
  }

  const keepDate = worked_date;
  editingId = null;
  $("#submitBtn") && ($("#submitBtn").textContent = "Save");
  $("#cancelEdit") && ($("#cancelEdit").style.display = "none");
  $("#logForm").reset();
  $("#worked_date").value = keepDate;

  const savedRate = getDefaultRate();
  if (!Number.isNaN(savedRate) && $("#pay_rate")) $("#pay_rate").value = savedRate;
  if ($("#defaultRate")) $("#defaultRate").value = !Number.isNaN(savedRate) ? savedRate : "";

  // After save, reset to showing the latest 5
  await Promise.all([loadEntries({ reset: true }), loadReceivable?.()]);
});

// Cancel edit
$("#cancelEdit")?.addEventListener("click", () => {
  editingId = null;
  $("#submitBtn") && ($("#submitBtn").textContent = "Save");
  $("#cancelEdit").style.display = "none";
  $("#logForm").reset();
  $("#worked_date").value = todayISO();
  const savedRate = getDefaultRate();
  if (!Number.isNaN(savedRate) && $("#pay_rate")) $("#pay_rate").value = savedRate;
});

// Load recent entries (with pagination)
async function loadEntries(opts = {}) {
  if (opts.reset) entriesLimit = ENTRIES_STEP;

  const res = await fetch(`/api/entries?limit=${entriesLimit}`, { headers: getAuthHeaders() });
  const tbody = $("#entriesTbody");
  const showMoreBtn = $("#showMoreEntries");

  if (!tbody) return;
  if (!res.ok) {
    tbody.innerHTML = `<tr><td colspan="9">Failed to load entries (${res.status})</td></tr>`;
    if (showMoreBtn) showMoreBtn.style.display = "none";
    return;
  }

  const rows = await res.json();
  tbody.innerHTML = "";
  rows.forEach(r => {
    const amount = Number(r.hours || 0) * Number(r.pay_rate || 0);
    const status = r.is_paid
      ? `<span class="badge badge-paid">Paid${r.paid_at ? " ("+new Date(r.paid_at).toLocaleDateString()+")" : ""}</span>`
      : `<span class="badge badge-unpaid">Unpaid</span>`;
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${new Date(r.worked_date).toLocaleDateString()}</td>
      <td>${fmtTime(r.clock_in)}</td>
      <td>${fmtTime(r.clock_out)}</td>
      <td>${Number(r.hours).toFixed(2)}</td>
      <td>${currency(r.pay_rate)}</td>
      <td>${currency(amount)}</td>
      <td>${r.notes || ""}</td>
      <td>${status}</td>
      <td>
        <button class="btn-edit" data-id="${r.id}">Edit</button>
        <button class="btn-delete" data-id="${r.id}">Delete</button>
      </td>
    `;
    tbody.appendChild(tr);
  });

  // If the API returned fewer rows than we asked for, there’s nothing more to show
  if (showMoreBtn) {
    if (rows.length < entriesLimit) {
      showMoreBtn.style.display = "none";
    } else {
      showMoreBtn.style.display = "inline-block";
    }
  }
}

// Show more button (+5 each time)
$("#showMoreEntries")?.addEventListener("click", async () => {
  entriesLimit += ENTRIES_STEP;
  await loadEntries(); // keep appending view (re-renders with a larger list)
});

// Row actions
$("#entriesTbody")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const id = btn.getAttribute("data-id");
  if (!id) return;

  if (btn.classList.contains("btn-edit")) {
    // Fetch enough to include the clicked item (using current limit)
    const listRes = await fetch(`/api/entries?limit=${entriesLimit}`, { headers: getAuthHeaders() });
    const list = await listRes.json();
    const item = list.find(x => String(x.id) === String(id));
    if (!item) return alert("Entry not found.");

    $("#worked_date").value = item.worked_date;
    $("#clock_in").value = item.clock_in ? fmtTime(item.clock_in) : "";
    $("#clock_out").value = item.clock_out ? fmtTime(item.clock_out) : "";
    $("#hours").value = (!item.clock_in && !item.clock_out && item.hours != null) ? Number(item.hours).toFixed(2) : "";
    $("#pay_rate").value = item.pay_rate != null ? Number(item.pay_rate) : (getDefaultRate() || "");
    $("#notes").value = item.notes || "";

    editingId = id;
    $("#submitBtn") && ($("#submitBtn").textContent = "Update");
    $("#cancelEdit").style.display = "inline-block";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  if (btn.classList.contains("btn-delete")) {
    if (!confirm("Delete this entry?")) return;
    const res = await fetch(`/api/entries/${id}`, { method: "DELETE", headers: getAuthHeaders() });
    if (!res.ok) {
      const err = await res.json().catch(()=>({}));
      alert("Delete failed: " + (err.error || res.status));
      return;
    }
    // Keep current limit after delete
    await Promise.all([loadEntries(), loadReceivable?.()]);
  }
});

// Totals (hours + money)
$("#btnCalc")?.addEventListener("click", async () => {
  const from = $("#from")?.value;
  const to   = $("#to")?.value;
  const url  = new URL("/api/totals", location.origin);
  if (from) url.searchParams.set("from", from);
  if (to)   url.searchParams.set("to", to);
  const res = await fetch(url, { headers: getAuthHeaders() });
  const tbody = $("#totalsTbody");
  const grandEl = $("#grandTotal");
  if (!tbody) return;
  if (!res.ok) {
    tbody.innerHTML = `<tr><td colspan="3">Failed to load totals (${res.status})</td></tr>`;
    if (grandEl) grandEl.textContent = "";
    return;
  }
  const rows = await res.json();
  tbody.innerHTML = "";
  let grandHours = 0, grandMoney = 0;
  rows.forEach(r => {
    const hours = Number(r.total_hours || 0);
    const money = Number(r.total_money || 0);
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${fmt(r.day)}</td>
      <td>${hours.toFixed(2)}</td>
      <td>${currency(money)}</td>
    `;
    tbody.appendChild(tr);
    grandHours += hours;
    grandMoney += money;
  });
  if (grandEl) {
    grandEl.textContent = rows.length
      ? `Grand: ${grandHours.toFixed(2)} h — ${currency(grandMoney)}`
      : "";
  }
});

// --- Payroll features (if present) ---
async function loadReceivable() {
  const el = $("#receivableTotal");
  if (!el) return;
  const res = await fetch("/api/receivable", { headers: getAuthHeaders() });
  if (!res.ok) { el.textContent = "£0.00"; return; }
  const data = await res.json();
  el.textContent = currency(data.total);
}

$("#btnMarkPaidUpTo")?.addEventListener("click", async () => {
  const up_to = $("#paidUpTo")?.value;
  if (!up_to) return alert("Pick a date.");
  const res = await fetch("/api/mark-paid", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ up_to })
  });
  if (!res.ok) {
    const err = await res.json().catch(()=>({}));
    alert("Mark paid failed: " + (err.error || res.status));
    return;
  }
  const data = await res.json();
  alert(`Marked ${data.updated_count} entries paid — ${currency(data.updated_total)}.`);
  $("#paidUpTo").value = "";
  await Promise.all([loadEntries(), loadReceivable()]);
});

$("#btnPreviewWindows")?.addEventListener("click", async () => {
  const last = $("#lastPaidUpTo")?.value;
  const weeks = parseInt($("#weeksPerPeriod")?.value || "4", 10);
  const count = parseInt($("#periodCount")?.value || "4", 10);
  if (!last) return alert("Enter the last paid up-to date.");
  const url = new URL("/api/pay-windows", location.origin);
  url.searchParams.set("last_paid_up_to", last);
  url.searchParams.set("weeks", String(weeks));
  url.searchParams.set("count", String(count));
  const res = await fetch(url, { headers: getAuthHeaders() });
  const tbody = $("#windowsTbody");
  if (!tbody) return;
  if (!res.ok) {
    tbody.innerHTML = `<tr><td colspan="3">Failed to load windows (${res.status})</td></tr>`;
    return;
  }
  const data = await res.json();
  tbody.innerHTML = "";
  data.windows.forEach(w => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${w.start} → ${w.end}</td>
      <td>${currency(w.unpaid_total)}</td>
      <td>
        <button class="btn-mark-window" data-start="${w.start}" data-end="${w.end}">Mark this window paid</button>
      </td>
    `;
    tbody.appendChild(tr);
  });
});

$("#windowsTbody")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("button.btn-mark-window");
  if (!btn) return;
  const from = btn.getAttribute("data-start");
  const to   = btn.getAttribute("data-end");
  if (!from || !to) return;
  if (!confirm(`Mark all entries from ${from} to ${to} as paid?`)) return;

  const res = await fetch("/api/mark-paid", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ from, to })
  });
  if (!res.ok) {
    const err = await res.json().catch(()=>({}));
    alert("Mark paid failed: " + (err.error || res.status));
    return;
  }
  const data = await res.json();
  alert(`Marked ${data.updated_count} entries paid — ${currency(data.updated_total)}.`);
  await Promise.all([loadEntries(), loadReceivable()]);
});

// Initial loads
loadEntries({ reset: true });
loadReceivable?.();
