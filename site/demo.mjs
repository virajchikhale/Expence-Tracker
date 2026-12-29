import { balances, inOrder } from "./balances.mjs";

const body = document.querySelector("#entries tbody");
const form = document.querySelector("#add");
const status = document.querySelector("#status");
const money = (n) => (n < 0 ? "\u2212" : "") + "₹" + Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });

// The table in the page is the only copy of the sample entries; data-added is the order they were added in
const sample = [...body.rows].map((row) => ({ ...row.dataset, amount: Number(row.dataset.amount), counted: true }))
  .sort((a, b) => a.added - b.added);
let entries;

function row(entry, balance) {
  const tr = document.createElement("tr");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = entry.counted;
  box.setAttribute("aria-label", `Count ${entry.name}, ${entry.date}`);
  box.addEventListener("change", () => {
    entry.counted = box.checked;
    render(`${entry.name} ${box.checked ? "counted again" : "left out"}.`);
    body.querySelector(`[data-id="${entry.id}"] input`).focus();
  });
  tr.dataset.id = entry.id;
  tr.classList.toggle("left-out", !entry.counted);
  const account = entry.toAccount ? `${entry.account} → ${entry.toAccount}` : entry.account;
  const cells = [box, entry.date, entry.name, entry.type, account, money(entry.amount), entry.counted ? money(balance) : "–"];
  cells.forEach((content, i) => {
    const td = tr.insertCell();
    td.append(content);
    if (i > 4) td.className = "number";
  });
  return tr;
}

function render(message) {
  const previous = Object.fromEntries([...body.rows].map((r) => [r.dataset.id, r.cells[6]?.textContent]));
  const { totals, after } = balances(entries.filter((e) => e.counted));
  body.replaceChildren(...inOrder(entries).map((e) => row(e, after[e.id])));
  let changed = 0;
  for (const r of body.rows) {
    const before = previous[r.dataset.id], now = r.cells[6].textContent;
    // the entry just added or ticked is not one whose balance "changed"
    if (message && before && before !== "–" && now !== "–" && before !== now) {
      r.cells[6].classList.add("changed");
      changed += 1;
    }
  }
  for (const total of document.querySelectorAll("[data-total]")) total.textContent = money(totals[total.dataset.total] ?? 0);
  status.textContent = message ? `${message} ${changed} ${changed === 1 ? "balance" : "balances"} changed, marked in the last column.` : "";
}

function reset() {
  entries = sample.map((e) => ({ ...e }));
  render();
}

function showTarget() {
  const transfer = form.type.value.includes("transferred");
  form.toAccount.disabled = !transfer;
  document.querySelector("#to-field").hidden = !transfer;
  form.toAccount.setCustomValidity(transfer && form.toAccount.value === form.account.value ? "Choose a different account." : "");
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const toAccount = form.toAccount.disabled ? undefined : form.toAccount.value;
  entries.push({
    id: String(entries.length + 1), date: form.date.value, name: "Your entry", type: form.type.value,
    account: form.account.value, toAccount, amount: Number(form.amount.value), category: "Other", counted: true,
  });
  render("Entry added.");
});
form.addEventListener("change", showTarget);
document.querySelector("#reset").addEventListener("click", () => { reset(); status.textContent = "Sample entries restored."; });

const heading = document.createElement("th");
heading.scope = "col";
heading.textContent = "Count";
document.querySelector("#entries thead tr").prepend(heading);
for (const el of document.querySelectorAll("[data-needs-js]")) el.hidden = false;
showTarget();
reset();
