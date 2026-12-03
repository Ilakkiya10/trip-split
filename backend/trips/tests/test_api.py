"""API tests: auth, permissions, validation and the full demo-mode flow."""

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from trips.models import Activity, Expense, ExpenseSplit, Member

pytestmark = pytest.mark.django_db


def create_trip(api, name="Goa 2026"):
    res = api.post("/api/trips/", {"name": name}, format="json")
    assert res.status_code == 201, res.data
    return res.data


def add_guest(api, trip_id, name):
    res = api.post(f"/api/trips/{trip_id}/members/", {"name": name}, format="json")
    assert res.status_code == 201, res.data
    return res.data["id"]


class TestAuth:
    def test_register_login_refresh_and_me(self):
        client = APIClient()
        res = client.post(
            "/api/auth/register/", {"email": "Ilakkiya@Example.com", "name": "Ilakkiya", "password": "long-pass-123"}
        )
        assert res.status_code == 201
        assert res.data["user"]["email"] == "ilakkiya@example.com"

        res = client.post("/api/auth/token/", {"email": "ilakkiya@example.com", "password": "long-pass-123"})
        assert res.status_code == 200
        access, refresh = res.data["access"], res.data["refresh"]

        assert client.post("/api/auth/token/refresh/", {"refresh": refresh}).status_code == 200
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
        assert client.get("/api/auth/me/").data["name"] == "Ilakkiya"

    def test_duplicate_email_and_weak_password(self, make_user):
        make_user(email="a@example.com")
        res = APIClient().post("/api/auth/register/", {"email": "A@example.com", "name": "A", "password": "12345678"})
        assert res.status_code == 400
        assert "email" in res.data

    def test_anonymous_cannot_list_trips(self):
        assert APIClient().get("/api/trips/").status_code == 401

    def test_config_exposes_demo_mode(self):
        res = APIClient().get("/api/config/")
        assert res.data["demo_mode"] is True
        assert res.data["receipt_parser"] == "fake"


class TestPermissions:
    def test_creator_becomes_member_and_activity_logged(self, api):
        trip = create_trip(api)
        assert [m["display_name"] for m in trip["members"]] == ["Asha"]
        assert trip["my_member_id"] == trip["members"][0]["id"]
        assert Activity.objects.filter(trip_id=trip["id"], verb="trip_created").exists()

    def test_non_members_get_404_everywhere(self, api, make_user):
        trip = create_trip(api)
        outsider = APIClient()
        outsider.force_authenticate(make_user(email="eve@example.com", name="Eve"))
        tid = trip["id"]
        assert outsider.get("/api/trips/").data["results"] == []
        for url in [f"/api/trips/{tid}/", f"/api/trips/{tid}/expenses/", f"/api/trips/{tid}/settlement/",
                    f"/api/trips/{tid}/activity/", f"/api/trips/{tid}/balances/"]:
            assert outsider.get(url).status_code == 404, url
        res = outsider.post(f"/api/trips/{tid}/members/", {"name": "Sneaky"}, format="json")
        assert res.status_code == 404

    def test_added_registered_user_gains_access(self, api, make_user):
        trip = create_trip(api)
        ravi = make_user(email="ravi@example.com", name="Ravi")
        res = api.post(f"/api/trips/{trip['id']}/members/", {"email": "RAVI@example.com"}, format="json")
        assert res.status_code == 201 and res.data["is_guest"] is False
        client = APIClient()
        client.force_authenticate(ravi)
        assert client.get(f"/api/trips/{trip['id']}/").status_code == 200

    def test_only_creator_can_delete_trip(self, api, make_user):
        trip = create_trip(api)
        ravi = make_user(email="ravi@example.com", name="Ravi")
        api.post(f"/api/trips/{trip['id']}/members/", {"email": "ravi@example.com"}, format="json")
        client = APIClient()
        client.force_authenticate(ravi)
        assert client.delete(f"/api/trips/{trip['id']}/").status_code == 403
        assert api.delete(f"/api/trips/{trip['id']}/").status_code == 204

    def test_member_validation(self, api):
        trip = create_trip(api)
        add_guest(api, trip["id"], "Kavya")
        url = f"/api/trips/{trip['id']}/members/"
        assert api.post(url, {"name": "kavya"}, format="json").status_code == 400  # case-insensitive dupe
        assert api.post(url, {"email": "nobody@example.com"}, format="json").status_code == 400
        assert api.post(url, {}, format="json").status_code == 400

    def test_cannot_reference_members_of_another_trip(self, api):
        trip_a, trip_b = create_trip(api, "A"), create_trip(api, "B")
        foreign = add_guest(api, trip_b["id"], "Foreigner")
        me = trip_a["my_member_id"]
        res = api.post(f"/api/trips/{trip_a['id']}/expenses/", {
            "description": "Lunch", "date": "2026-01-01", "paid_by": me, "split_mode": "equal",
            "amount_paise": 1000, "split_inputs": [{"member": me}, {"member": foreign}],
        }, format="json")
        assert res.status_code == 400


class TestExpenses:
    @pytest.fixture
    def trip(self, api):
        trip = create_trip(api)
        trip["kavya"] = add_guest(api, trip["id"], "Kavya")
        trip["ravi"] = add_guest(api, trip["id"], "Ravi")
        trip["me"] = trip["my_member_id"]
        return trip

    def post(self, api, trip, **payload):
        base = {"description": "Dinner", "date": "2026-01-10", "paid_by": trip["me"]}
        return api.post(f"/api/trips/{trip['id']}/expenses/", {**base, **payload}, format="json")

    def test_equal_split_with_rounding(self, api, trip):
        res = self.post(api, trip, split_mode="equal", amount_paise=10000,
                        split_inputs=[{"member": trip["me"]}, {"member": trip["kavya"]}, {"member": trip["ravi"]}])
        assert res.status_code == 201, res.data
        assert [s["owed_paise"] for s in res.data["splits"]] == [3334, 3333, 3333]

    def test_exact_split_must_sum_to_amount(self, api, trip):
        res = self.post(api, trip, split_mode="exact", amount_paise=10000,
                        split_inputs=[{"member": trip["me"], "value": 6000}, {"member": trip["kavya"], "value": 3000}])
        assert res.status_code == 400
        assert "add up" in str(res.data)
        assert not Expense.objects.exists()

    def test_shares_split(self, api, trip):
        res = self.post(api, trip, split_mode="shares", amount_paise=9000,
                        split_inputs=[{"member": trip["me"], "value": 2}, {"member": trip["kavya"], "value": 1}])
        assert res.status_code == 201
        assert {s["member_name"]: s["owed_paise"] for s in res.data["splits"]} == {"Asha": 6000, "Kavya": 3000}

    def test_missing_participants_and_duplicates(self, api, trip):
        assert self.post(api, trip, split_mode="equal", amount_paise=100, split_inputs=[]).status_code == 400
        dup = [{"member": trip["me"]}, {"member": trip["me"]}]
        assert self.post(api, trip, split_mode="equal", amount_paise=100, split_inputs=dup).status_code == 400

    def test_update_replaces_splits_and_delete_logs_activity(self, api, trip):
        res = self.post(api, trip, split_mode="equal", amount_paise=1000,
                        split_inputs=[{"member": trip["me"]}, {"member": trip["kavya"]}])
        url = f"/api/trips/{trip['id']}/expenses/{res.data['id']}/"
        res = api.put(url, {"description": "Dinner (fixed)", "date": "2026-01-10", "paid_by": trip["kavya"],
                            "split_mode": "equal", "amount_paise": 1500,
                            "split_inputs": [{"member": trip["ravi"]}]}, format="json")
        assert res.status_code == 200, res.data
        assert ExpenseSplit.objects.count() == 1
        assert api.delete(url).status_code == 204
        verbs = set(Activity.objects.values_list("verb", flat=True))
        assert {"expense_added", "expense_updated", "expense_deleted"} <= verbs

    def test_member_with_expenses_cannot_be_removed(self, api, trip):
        self.post(api, trip, split_mode="equal", amount_paise=1000, split_inputs=[{"member": trip["kavya"]}])
        res = api.delete(f"/api/trips/{trip['id']}/members/{trip['kavya']}/")
        assert res.status_code == 400
        assert Member.objects.filter(id=trip["kavya"]).exists()

    def test_expenses_are_paginated(self, api, trip):
        for i in range(25):
            self.post(api, trip, split_mode="equal", amount_paise=100 + i, split_inputs=[{"member": trip["me"]}])
        res = api.get(f"/api/trips/{trip['id']}/expenses/")
        assert res.data["count"] == 25 and len(res.data["results"]) == 20 and res.data["next"]


class TestFullReceiptFlow:
    def test_scan_assign_save_settle_and_pay(self, api, png_bytes):
        trip = create_trip(api, "Chennai food walk")
        tid, me = trip["id"], trip["my_member_id"]
        kavya, ravi = add_guest(api, tid, "Kavya"), add_guest(api, tid, "Ravi")

        # 1. Scan a receipt (demo mode -> FakeReceiptParser).
        upload = SimpleUploadedFile("bill.png", png_bytes, content_type="image/png")
        res = api.post(f"/api/trips/{tid}/receipts/", {"image": upload}, format="multipart")
        assert res.status_code == 201, res.data
        receipt = res.data
        parsed = receipt["parsed_data"]
        assert parsed["reconciliation"]["ok"] is True
        assert len(parsed["items"]) == 4
        assert receipt["image_url"].startswith("http://testserver/media/")

        # 2. Assign items: dosas shared by Asha+Kavya, coffee by everyone, etc.
        assignment = [[me, kavya], [me, kavya, ravi], [ravi], [kavya]]
        items = [
            {**item, "assigned_to": who}
            for item, who in zip(parsed["items"], assignment)
        ]
        res = api.post(f"/api/trips/{tid}/expenses/", {
            "description": parsed["merchant"], "date": parsed["date"], "paid_by": me, "split_mode": "itemised",
            "item_inputs": items, "tax_paise": parsed["tax_paise"],
            "service_charge_paise": parsed["service_charge_paise"], "receipt": receipt["id"],
            "amount_paise": parsed["total_paise"],
        }, format="json")
        assert res.status_code == 201, res.data
        expense = res.data
        assert expense["amount_paise"] == 91425
        assert sum(s["owed_paise"] for s in expense["splits"]) == 91425
        assert expense["receipt_image"]

        # Receipt cannot be reused for a second expense.
        res = api.post(f"/api/trips/{tid}/expenses/", {
            "description": "dupe", "date": "2026-01-14", "paid_by": me, "split_mode": "itemised",
            "item_inputs": items, "receipt": receipt["id"]}, format="json")
        assert res.status_code == 400

        # 3. Ravi pays for a cab split equally.
        api.post(f"/api/trips/{tid}/expenses/", {
            "description": "Cab", "date": "2026-01-14", "paid_by": ravi, "split_mode": "equal",
            "amount_paise": 60000, "split_inputs": [{"member": me}, {"member": kavya}, {"member": ravi}]},
            format="json")

        # 4. Settlement plan.
        plan = api.get(f"/api/trips/{tid}/settlement/").data
        assert sum(b["net_paise"] for b in plan["balances"]) == 0
        assert plan["optimized_transfer_count"] == len(plan["transfers"]) >= 1
        assert plan["naive_transfer_count"] >= plan["optimized_transfer_count"]

        # 5. Mark every suggested transfer as paid -> everyone is settled.
        for t in plan["transfers"]:
            res = api.post(f"/api/trips/{tid}/payments/", {
                "from_member": t["from_member"], "to_member": t["to_member"], "amount_paise": t["amount_paise"]},
                format="json")
            assert res.status_code == 201, res.data
        plan = api.get(f"/api/trips/{tid}/settlement/").data
        assert plan["is_settled"] and all(b["net_paise"] == 0 for b in plan["balances"])

        feed = api.get(f"/api/trips/{tid}/activity/").data["results"]
        assert {"receipt_scanned", "expense_added", "payment_recorded"} <= {a["verb"] for a in feed}

    def test_invalid_upload_rejected(self, api):
        trip = create_trip(api)
        upload = SimpleUploadedFile("bill.png", b"not an image", content_type="image/png")
        res = api.post(f"/api/trips/{trip['id']}/receipts/", {"image": upload}, format="multipart")
        assert res.status_code == 400

    def test_payment_to_self_rejected(self, api):
        trip = create_trip(api)
        me = trip["my_member_id"]
        res = api.post(f"/api/trips/{trip['id']}/payments/",
                       {"from_member": me, "to_member": me, "amount_paise": 100}, format="json")
        assert res.status_code == 400
