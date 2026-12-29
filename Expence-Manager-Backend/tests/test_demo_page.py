"""The demo page repeats the API's balance rules in JavaScript. These tests compare it with the API's own code."""
import asyncio
import json
import random
import re
import shutil
import subprocess
from datetime import date, datetime
from pathlib import Path
from types import SimpleNamespace

import pytest
from mongomock_motor import AsyncMongoMockClient

import main

SITE = Path(__file__).resolve().parents[2] / "site"
TYPES = ["credit", "debit", "debt_incurred", "transferred", "self_transferred"]


def api_result(entries):
    """Totals and per-entry balances as the API calculates them. `entries` are in the order they were added."""
    async def run():
        db = AsyncMongoMockClient()["demo"]
        accounts = {e["account"] for e in entries} | {e["toAccount"] for e in entries if e.get("toAccount")}
        await db["accounts"].insert_many([{"user_id": "u", "name": name} for name in accounts])
        await db["transactions"].insert_many([{
            "user_id": "u", "label": e["id"], "date": datetime.fromisoformat(e["date"]), "amount": e["amount"], "type": e["type"],
            "category": e["category"], "account": e["account"], "to_account": e.get("toAccount") or "None",
            "created_at": datetime(2026, 1, 1, 0, i // 60, i % 60),
        } for i, e in enumerate(entries)])
        tracker = main.ExpenseTracker(SimpleNamespace(mongodb=db), "u")
        rows = await tracker.add_running_balances(await tracker.get_transactions())
        return {"totals": await tracker.get_all_account_balances(), "after": {t["label"]: t["transaction_balance"] for t in rows}}
    return asyncio.run(run())


def random_entries(rng):
    entries = []
    for i in range(rng.randint(1, 30)):
        kind = rng.choice(TYPES)
        entry = {"id": str(i), "date": str(date(2026, rng.randint(1, 3), rng.randint(1, 5))), "type": kind,
                 "amount": rng.randint(1, 500000) / 100, "account": rng.choice(["Bank", "Cash", "Asha"]),
                 "category": rng.choice(["Food", "Food", "Initial Balance"])}
        if kind in main.TRANSFER_TYPES:
            entry["toAccount"] = rng.choice(["Bank", "Cash", "Asha"])
        entries.append(entry)
    return entries


def test_balances_printed_in_the_page_are_the_api_result():
    html = (SITE / "index.html").read_text(encoding="utf-8")

    def number(text):
        return float(text.replace("\u2212", "-").replace("₹", "").replace(",", ""))

    entries, printed = [], {}
    for attributes, cells in re.findall(r"<tr (data-[^>]*)>(.*?)</tr>", html, re.S):
        entry = {name: value for name, value in re.findall(r'data-([\w-]+)="([^"]*)"', attributes)}
        entry["toAccount"] = entry.pop("to-account", None)
        entry["amount"] = float(entry["amount"])
        shown = re.findall(r"<td[^>]*>(.*?)</td>", cells)
        assert number(shown[4]) == entry["amount"] and shown[0] == entry["date"] and shown[2] == entry["type"]
        printed[entry["id"]] = number(shown[5])
        entries.append(entry)
    entries.sort(key=lambda e: int(e["added"]))
    totals = {name: number(value) for name, value in re.findall(r'data-total="(\w+)">([^<]+)<', html)}
    assert len(entries) == 10
    assert api_result(entries) == {"totals": totals, "after": printed}


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js to run the page's script")
def test_page_script_matches_the_api_for_random_entries():
    rng = random.Random(7)
    cases = [random_entries(rng) for _ in range(200)]
    script = (f'import {{ balances }} from "{(SITE / "balances.mjs").as_uri()}"; import {{ readFileSync }} from "node:fs";'
              "console.log(JSON.stringify(JSON.parse(readFileSync(0, 'utf8')).map(balances)));")
    done = subprocess.run(["node", "--input-type=module", "-e", script], input=json.dumps(cases),
                          capture_output=True, text=True, timeout=60, check=True)
    for entries, page in zip(cases, json.loads(done.stdout), strict=True):
        api = api_result(entries)
        assert page["after"] == pytest.approx(api["after"], abs=1e-6)
        # the page lists only accounts whose total was touched
        assert {name: page["totals"].get(name, 0) for name in api["totals"]} == pytest.approx(api["totals"], abs=1e-6)
