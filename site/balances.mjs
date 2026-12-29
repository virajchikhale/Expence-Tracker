// The API's balance rules (balance_changes and add_running_balances in main.py), repeated for this page.
// tests/test_demo_page.py compares the two.
const OPENING = "Initial Balance";

function changes({ type, amount, account, toAccount }) {
  if (type === "credit") return [[account, amount]];
  if (type === "debit" || type === "debt_incurred") return [[account, -amount]];
  if (account === toAccount) return [];
  return [[account, -amount], [toAccount, amount]];
}

// Drop what float sums leave behind; + 0 turns -0 into 0
const toCents = (total) => Number(total.toFixed(2)) + 0;

// Opening balances first, then by date; entries on the same date keep the order they were added
export function inOrder(entries) {
  const key = (e) => (e.category === OPENING ? "0" : "1") + e.date;
  return [...entries].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

// entries: in the order they were added. Returns each account's total, and its total after each entry (by id).
export function balances(entries) {
  const totals = {};
  const after = {};
  for (const entry of inOrder(entries)) {
    for (const [account, change] of changes(entry)) totals[account] = (totals[account] ?? 0) + change;
    after[entry.id] = toCents(totals[entry.account] ?? 0);
  }
  return { totals: Object.fromEntries(Object.entries(totals).map(([name, total]) => [name, toCents(total)])), after };
}
