"""Balances, validation and filters through the API, against an in-memory MongoDB."""
from datetime import date

import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient
from passlib.context import CryptContext

import main

PASSWORD = "invented-password"


@pytest.fixture
def client(monkeypatch):
    main._rl_hits.clear()
    monkeypatch.setattr(main, "AsyncIOMotorClient", AsyncMongoMockClient)
    monkeypatch.setattr(main, "pwd_context", CryptContext(schemes=["bcrypt"], bcrypt__rounds=4))      # fast hashes
    with TestClient(main.app) as c:
        yield c
    main._rl_hits.clear()


def sign_in(client, email="one@example.com"):
    r = client.post("/token", data={"username": email, "password": PASSWORD})
    return {"Authorization": f"Bearer {r.json()['access_token']}"} if r.status_code == 200 else None


def register(client, email="one@example.com"):
    return client.post("/api/users", json={"email": email, "username": "invented", "password": PASSWORD})


@pytest.fixture
def user(client):
    """A signed-in user with accounts Bank (1000), Cash (0) and Asha, a friend (0)."""
    register(client)
    headers = sign_in(client)
    for name, kind, opening in (("Bank", "personal", 1000), ("Cash", "personal", 0), ("Asha", "friend", 0)):
        r = client.post("/api/accounts", headers=headers, json={"name": name, "type": kind, "initial_balance": opening})
        assert r.status_code == 201
    return headers


def add(client, headers, **fields):
    body = {"date": "2026-03-10", "description": "Lunch", "place": "Cafe", "amount": 100, "type": "debit",
            "category": "Food", "account": "Bank", **fields}
    return client.post("/api/transactions", headers=headers, json=body)


def search(client, headers, **filters):
    r = client.post("/api/transactions/filter", headers=headers, json=filters)
    assert r.status_code == 200, r.text
    return r.json()["transactions"]


def balances(client, headers):
    return client.get("/api/balances", headers=headers).json()["balances"]


def stored(client, collection):
    return client.portal.call(main.app.mongodb[collection].find({}).to_list, None)


def insert(client, collection, doc):
    client.portal.call(main.app.mongodb[collection].insert_one, doc)


# ── balances ──────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("fields,expected", [
    ({"type": "debit"}, {"Bank": 900, "Cash": 0, "Asha": 0}),
    ({"type": "credit"}, {"Bank": 1100, "Cash": 0, "Asha": 0}),
    ({"type": "self_transferred", "to_account": "Cash"}, {"Bank": 900, "Cash": 100, "Asha": 0}),
    ({"type": "transferred", "to_account": "Asha"}, {"Bank": 900, "Cash": 0, "Asha": 100}),
    ({"type": "debt_incurred", "account": "Asha"}, {"Bank": 1000, "Cash": 0, "Asha": -100}),
])
def test_each_type_moves_the_right_accounts(client, user, fields, expected):
    assert add(client, user, **fields).status_code == 200
    assert balances(client, user) == expected


def test_running_balance_follows_dates_after_back_dating_and_deleting(client, user):
    add(client, user, description="march", date="2026-03-10", amount=100)
    add(client, user, description="january", date="2026-01-05", amount=30)
    add(client, user, description="february", date="2026-02-01", amount=200, type="transferred", to_account="Cash")

    def running():
        return {t["description"]: t["transaction_balance"] for t in search(client, user)}

    # the opening balance is dated today, yet everything else is counted on top of it
    assert running() == {"Opening Balance": 1000, "january": 970, "february": 770, "march": 670}

    january = next(t["id"] for t in search(client, user) if t["description"] == "january")
    assert client.delete(f"/api/transactions/{january}", headers=user).status_code == 200
    assert running() == {"Opening Balance": 1000, "february": 800, "march": 700}


def test_same_day_entries_count_in_the_order_added_on_every_page(client, user):
    for i in range(25):
        add(client, user, description=f"n{i}", amount=10)
    pages = [search(client, user, page=p, limit=10) for p in (1, 2, 3, 4)]
    assert [len(p) for p in pages] == [10, 10, 6, 0]
    rows = [t for p in pages for t in p]
    assert [t["description"] for t in rows] == [f"n{i}" for i in reversed(range(25))] + ["Opening Balance"]
    assert [t["transaction_balance"] for t in rows] == [750 + 10 * i for i in range(26)]


def test_running_balance_counts_transfers_received_and_ignores_the_filter(client, user):
    add(client, user, type="self_transferred", to_account="Cash", amount=300, date="2026-03-01")
    add(client, user, account="Cash", amount=50, date="2026-03-02", description="Bus")
    [bus] = search(client, user, accounts=["Cash"])
    assert bus["transaction_balance"] == 250
    latest = client.get("/api/transactions?limit=1", headers=user).json()["transactions"]
    assert latest[0]["transaction_balance"] == 250


def test_float_leftovers_are_rounded_away(client, user):
    for amount, kind in ((0.1, "credit"), (0.2, "credit"), (0.3, "debit")):
        add(client, user, account="Asha", amount=amount, type=kind)
    add(client, user, account="Cash", amount=0.3, type="credit")
    add(client, user, account="Cash", amount=0.1)
    add(client, user, account="Cash", amount=0.2)
    totals = balances(client, user)
    running = [t["transaction_balance"] for t in search(client, user, accounts=["Asha", "Cash"])]
    assert [str(n) for n in (totals["Asha"], totals["Cash"], *running)] == ["0.0", "0.0", "0.0", "0.2", "0.3", "0.0", "0.3", "0.1"]


def test_older_stored_entries_still_load(client, user):
    """Rows saved before validation existed: odd type, NaN amount, text date, wrong saved balance."""
    user_id = str(stored(client, "users")[0]["_id"])
    base = {"user_id": user_id, "description": "old", "place": "x", "category": "Food", "account": "Bank",
            "to_account": "None", "date": "2026-01-01", "transaction_balance": 5}
    insert(client, "transactions", {**base, "amount": 10.0, "type": "banana"})
    insert(client, "transactions", {**base, "amount": float("nan"), "type": "debit"})
    insert(client, "transactions", {**base, "amount": 40.0, "type": "Debit"})
    assert balances(client, user)["Bank"] == 960
    old = [t["transaction_balance"] for t in search(client, user, searchTerm="old")]
    assert sorted(old) == [960, 1000, 1000]


# ── validation ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("fields", [
    {"amount": "NaN"}, {"amount": "Infinity"}, {"amount": -1000}, {"amount": 0}, {"type": "banana"},
    {"type": "transferred"}, {"type": "self_transferred", "to_account": "None"}, {"type": "transferred", "to_account": ""},
    {"type": "self_transferred", "to_account": "Bank"},
    {"amount": 1e308}, {"date": "1899-12-31"}, {"date": "0001-01-01"}, {"category": "Initial Balance"},
])
def test_bad_transactions_are_refused(client, user, fields):
    assert add(client, user, **fields).status_code == 422
    assert balances(client, user) == {"Bank": 1000, "Cash": 0, "Asha": 0}


def test_bare_nan_in_the_body_is_refused(client, user):
    body = '{"name": "Odd", "type": "personal", "initial_balance": NaN}'
    r = client.post("/api/accounts", headers={**user, "Content-Type": "application/json"}, content=body)
    assert r.status_code == 422
    assert "Odd" not in balances(client, user)


@pytest.mark.parametrize("opening", [1e308, -1e308])
def test_huge_opening_balances_are_refused(client, user, opening):
    r = client.post("/api/accounts", headers=user, json={"name": "Odd", "type": "personal", "initial_balance": opening})
    assert r.status_code == 422


def test_transfer_to_another_users_account_is_refused(client, user):
    register(client, "two@example.com")
    other = sign_in(client, "two@example.com")
    client.post("/api/accounts", headers=other, json={"name": "Theirs", "type": "personal"})
    r = add(client, user, type="transferred", to_account="Theirs")
    assert r.status_code == 400 and "does not exist" in r.json()["detail"]
    assert balances(client, user)["Bank"] == 1000 and balances(client, other) == {"Theirs": 0}


@pytest.mark.parametrize("filters", [
    {"page": 0}, {"page": 10**30}, {"limit": 0}, {"limit": 100000}, {"searchTerm": "a" * 201}, {"searchTerm": "a\0b"},
])
def test_filter_values_are_bounded(client, user, filters):
    assert client.post("/api/transactions/filter", headers=user, json=filters).status_code == 422
    if "limit" in filters:
        assert client.get("/api/transactions", headers=user, params=filters).status_code == 422


# ── filters ───────────────────────────────────────────────────────────────────

def test_search_text_is_taken_literally(client, user):
    add(client, user, description="Lunch (team)")
    add(client, user, description="Lunch")
    assert [t["description"] for t in search(client, user, searchTerm="(")] == ["Lunch (team)"]
    assert search(client, user, searchTerm=".*") == []


def test_filter_errors_are_not_leaked(client, user, monkeypatch):
    async def boom(self, filters):
        raise Exception("secret connection string")
    monkeypatch.setattr(main.ExpenseTracker, "get_transactions_by_filter", boom)
    r = client.post("/api/transactions/filter", headers=user, json={})
    assert r.status_code == 500 and r.json()["detail"] == "Internal server error"


def test_to_account_filter(client, user):
    add(client, user, type="transferred", to_account="Asha", description="to Asha")
    add(client, user, type="self_transferred", to_account="Cash", description="to Cash")
    assert [t["description"] for t in search(client, user, to_account=["Asha"])] == ["to Asha"]
    assert search(client, user, to_account=["Nobody"]) == []


# ── spending ──────────────────────────────────────────────────────────────────

def test_spending_leaves_out_opening_balances_and_applies_each_date_alone(client, user):
    client.post("/api/accounts", headers=user, json={"name": "Card", "type": "personal", "initial_balance": -500})
    add(client, user, date="2026-01-31", amount=10)
    add(client, user, date="2026-02-01", amount=20)

    def spending(**dates):
        return client.get("/api/spending/category", headers=user, params=dates).json()["spending"]

    assert balances(client, user)["Card"] == -500
    assert spending() == {"Food": 30}
    assert spending(start_date="2026-02-01") == {"Food": 20}
    assert spending(end_date="2026-01-31") == {"Food": 10}
    assert spending(start_date="2026-01-31", end_date="2026-02-01") == {"Food": 30}


def test_a_negative_opening_balance_is_not_charted_as_spending(client, user):
    client.post("/api/accounts", headers=user, json={"name": "Card", "type": "personal", "initial_balance": -500})
    assert client.get("/api/charts/monthly", headers=user).status_code == 404
    add(client, user, date=str(date.today()))
    assert client.get("/api/charts/monthly", headers=user).status_code == 200


# ── users ─────────────────────────────────────────────────────────────────────

def test_email_capitals_do_not_make_a_second_user(client):
    assert register(client, "One@Example.com").json()["email"] == "one@example.com"
    assert register(client, "ONE@example.com").status_code == 400
    assert sign_in(client, "oNe@example.com")


def test_simultaneous_sign_ups_with_one_email(client, monkeypatch):
    async def not_stored_yet(app, email):
        return []
    monkeypatch.setattr(main, "find_users_ignoring_case", not_stored_yet)
    assert register(client).status_code == 201
    r = register(client)
    assert r.status_code == 400 and r.json()["detail"] == "Email already registered"


def old_user(client, email, username):
    insert(client, "users", {"email": email, "username": username, "full_name": None,
                             "hashed_password": main.get_password_hash(PASSWORD)})


def username(client, email):
    headers = sign_in(client, email)
    return headers and client.get("/api/users/me", headers=headers).json()["username"]


def test_users_stored_with_capitals_can_still_sign_in(client):
    old_user(client, "Old@example.com", "old")
    assert username(client, "Old@example.com") == "old"
    assert username(client, "old@example.com") == "old"
    assert register(client, "old@example.com").status_code == 400


def test_two_stored_users_differing_in_capitals_stay_separate(client):
    old_user(client, "TWO@example.com", "upper")
    old_user(client, "Two@example.com", "mixed")
    assert username(client, "TWO@example.com") == "upper"
    assert username(client, "Two@example.com") == "mixed"
    assert username(client, "two@example.com") is None      # ambiguous: never guess between two people
    old_user(client, "two@example.com", "lower")
    assert username(client, "two@example.com") == "lower"
    assert username(client, "tWO@example.com") == "lower"


def test_sign_in_name_is_not_read_as_a_field_path(client):
    register(client)
    assert sign_in(client, "$email") is None


def test_setting_the_same_status_again_succeeds(client, user):
    add(client, user)
    transaction = search(client, user)[0]
    url = f"/api/transactions/{transaction['id']}/status"
    for _ in range(2):
        assert client.put(url, headers=user, json={"status": "Completed"}).status_code == 200
    assert client.put("/api/transactions/" + "0" * 24 + "/status", headers=user, json={"status": "x"}).status_code == 404


def test_another_users_data_is_out_of_reach(client, user):
    add(client, user)
    transaction = search(client, user)[0]["id"]
    register(client, "two@example.com")
    other = sign_in(client, "two@example.com")
    assert search(client, other) == [] and balances(client, other) == {}
    assert client.delete(f"/api/transactions/{transaction}", headers=other).status_code == 404
    assert client.put(f"/api/transactions/{transaction}/status", headers=other, json={"status": "x"}).status_code == 404
