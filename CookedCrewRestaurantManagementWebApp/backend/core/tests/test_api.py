import threading
from datetime import timedelta
from decimal import Decimal

from django.core.cache import cache
from django.db import connection
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase, APITransactionTestCase

from core import models as m
from core import services

PASSWORD = "Str0ng-test-pass!"


class Fixtures:
    def build(self):
        cache.clear()  # reset the login rate limit between tests
        self.users = {
            role: m.User.objects.create_user(username=role, role=role, password=PASSWORD)
            for role in m.Role.values
        }
        category = m.Category.objects.create(name="Mains")
        self.cheese = m.Ingredient.objects.create(
            name="Cheese", unit="g", reorder_level=100, par_level=500, cost_per_unit="0.0100")
        self.batch = m.StockBatch.objects.create(ingredient=self.cheese, quantity=200)
        self.dish = m.MenuItem.objects.create(name="Toastie", category=category, price="10.00")
        m.RecipeLine.objects.create(menu_item=self.dish, ingredient=self.cheese, quantity=100)
        self.table = m.Table.objects.create(number=1, seats=4)

    def as_role(self, role):
        client = APIClient()
        client.force_authenticate(self.users[role])
        return client

    def open_order(self, client, table=None, quantity=1):
        order = client.post("/api/orders/", {"table": (table or self.table).pk}).data
        client.post(f"/api/orders/{order['id']}/add_item/",
                    {"menu_item": self.dish.pk, "quantity": quantity}, format="json")
        return order["id"]


class ApiTests(Fixtures, APITestCase):
    def setUp(self):
        self.build()

    def test_passwords_are_hashed(self):
        self.assertTrue(self.users["server"].password.startswith("pbkdf2_"))

    def test_login_needs_csrf_token(self):
        client = APIClient(enforce_csrf_checks=True)
        body = {"username": "server", "password": PASSWORD}
        self.assertEqual(client.post("/api/auth/login/", body).status_code, 403)
        client.get("/api/auth/session/")
        token = client.cookies["csrftoken"].value
        self.assertEqual(
            client.post("/api/auth/login/", body, HTTP_X_CSRFTOKEN=token).status_code, 200)

    def test_login_is_rate_limited(self):
        codes = [self.client.post("/api/auth/login/", {"username": "x", "password": "y"}).status_code
                 for _ in range(12)]
        self.assertEqual(codes[-1], 429)

    def test_anonymous_and_wrong_role_are_blocked(self):
        for url in ["menu", "orders", "ingredients", "staff", "dashboard", "kitchen"]:
            self.assertEqual(APIClient().get(f"/api/{url}/").status_code, 403, url)
        for role, url in [("server", "staff"), ("server", "dashboard"), ("host", "orders"),
                          ("kitchen", "orders"), ("server", "kitchen"), ("host", "ingredients")]:
            self.assertEqual(self.as_role(role).get(f"/api/{url}/").status_code, 403, (role, url))
        response = self.as_role("server").post("/api/menu/", {})
        self.assertEqual(response.status_code, 403)

    def test_bad_input_returns_400_not_500(self):
        manager = self.as_role("manager")
        for url in ["reservations/?date=2026-02-31", "shifts/?from=abc", "dashboard/?from=nope"]:
            self.assertEqual(manager.get(f"/api/{url}").status_code, 400, url)
        self.assertEqual(manager.post("/api/orders/", {"table": "1 OR 1=1"}).status_code, 400)

    def test_weak_staff_password_rejected(self):
        response = self.as_role("manager").post(
            "/api/staff/", {"username": "new", "password": "123", "role": "host"})
        self.assertEqual(response.status_code, 400)

    def test_send_deducts_stock_and_void_restores_it(self):
        server = self.as_role("server")
        order = self.open_order(server)
        data = server.post(f"/api/orders/{order}/send/").data
        self.assertEqual(services.stock_on_hand(self.cheese), 100)
        server.post(f"/api/orders/{order}/void_item/",
                    {"item": data["items"][0]["id"], "reason": "Changed mind"})
        self.assertEqual(services.stock_on_hand(self.cheese), 200)

    def test_void_after_cooking_starts_is_logged_as_waste(self):
        server, kitchen = self.as_role("server"), self.as_role("kitchen")
        order = self.open_order(server)
        item = server.post(f"/api/orders/{order}/send/").data["items"][0]["id"]
        kitchen.post("/api/kitchen/", {"item": item, "from": "new"})
        server.post(f"/api/orders/{order}/void_item/", {"item": item, "reason": "Left"})
        self.assertEqual(services.stock_on_hand(self.cheese), 100)
        self.assertEqual(m.WasteEntry.objects.get().cost, Decimal("1.00"))

    def test_send_is_all_or_nothing(self):
        server = self.as_role("server")
        order = self.open_order(server, quantity=3)
        self.assertEqual(server.post(f"/api/orders/{order}/send/").status_code, 400)
        self.assertEqual(services.stock_on_hand(self.cheese), 200)

    def test_expired_stock_is_not_used(self):
        self.batch.expires_on = timezone.localdate() - timedelta(days=1)
        self.batch.save()
        data = self.as_role("server").get("/api/menu/").data
        self.assertTrue(data[0]["sold_out"])

    def test_split_bill_adds_up_to_the_cent(self):
        server = self.as_role("server")
        self.dish.price = Decimal("3.33")
        self.dish.save()
        order = self.open_order(server)
        server.post(f"/api/orders/{order}/add_item/", {"menu_item": self.dish.pk}, format="json")
        items = server.post(f"/api/orders/{order}/send/").data["items"]
        first = server.post(f"/api/orders/{order}/pay/",
                            {"item_ids": [items[0]["id"]], "method": "card"}, format="json").data
        self.assertEqual(first["status"], "open")
        last = server.post(f"/api/orders/{order}/pay/",
                           {"item_ids": [items[1]["id"]], "method": "cash"}, format="json").data
        self.assertEqual(last["status"], "paid")
        self.assertEqual(last["bill"]["balance"], "0.00")
        self.table.refresh_from_db()
        self.assertEqual(self.table.status, "cleaning")

    def test_cannot_overpay_or_discount_as_server(self):
        server = self.as_role("server")
        order = self.open_order(server)
        server.post(f"/api/orders/{order}/send/")
        over = server.post(f"/api/orders/{order}/pay/", {"amount": "999", "method": "card"})
        self.assertEqual(over.status_code, 400)
        discount = server.post(f"/api/orders/{order}/discount/", {"percent": 50, "reason": "x"})
        self.assertEqual(discount.status_code, 403)

    def test_double_booking_is_rejected(self):
        host = self.as_role("host")
        start = timezone.now() + timedelta(days=1)
        body = {"name": "Ana", "party_size": 2, "table": self.table.pk, "starts_at": start.isoformat()}
        self.assertEqual(host.post("/api/reservations/", body).status_code, 201)
        body.update(name="Ben", starts_at=(start + timedelta(minutes=60)).isoformat())
        self.assertEqual(host.post("/api/reservations/", body).status_code, 400)
        body.update(starts_at=(start + timedelta(minutes=90)).isoformat())
        self.assertEqual(host.post("/api/reservations/", body).status_code, 201)

    def test_overlapping_shift_rejected(self):
        manager = self.as_role("manager")
        body = {"staff": self.users["server"].pk, "date": "2030-01-01", "start": "09:00", "end": "17:00"}
        self.assertEqual(manager.post("/api/shifts/", body).status_code, 201)
        body.update(start="16:00", end="20:00")
        self.assertEqual(manager.post("/api/shifts/", body).status_code, 400)

    def test_purchase_order_receiving_adds_stock_once(self):
        manager = self.as_role("manager")
        supplier = m.Supplier.objects.create(name="Dairy")
        po = manager.post("/api/purchase-orders/", {
            "supplier": supplier.pk, "lines": [{"ingredient": self.cheese.pk, "quantity": "300"}],
        }, format="json").data
        url = f"/api/purchase-orders/{po['id']}/status/"
        manager.post(url, {"status": "ordered"}, format="json")
        manager.post(url, {"status": "received"}, format="json")
        self.assertEqual(manager.post(url, {"status": "received"}, format="json").status_code, 400)
        self.assertEqual(services.stock_on_hand(self.cheese), 500)


class ConcurrencyTests(Fixtures, APITransactionTestCase):
    def test_two_servers_cannot_both_get_the_last_portion(self):
        self.build()
        self.batch.quantity = 100
        self.batch.save()
        other = m.Table.objects.create(number=2, seats=2)
        server = self.as_role("server")
        orders = [self.open_order(server), self.open_order(server, table=other)]
        codes = []

        def send(order):
            codes.append(self.as_role("server").post(f"/api/orders/{order}/send/").status_code)
            connection.close()

        threads = [threading.Thread(target=send, args=(o,)) for o in orders]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(sorted(codes), [200, 400])
        self.assertEqual(services.stock_on_hand(self.cheese), 0)


class EdgeCaseTests(Fixtures, APITestCase):
    def setUp(self):
        self.build()

    def test_malformed_bodies_are_rejected_cleanly(self):
        manager = self.as_role("manager")
        for url, body in [("orders/", [1, 2]), ("orders/", {"table": "9" * 40}),
                          ("kitchen/", {"item": 1, "from": {"a": 1}}),
                          (f"tables/{self.table.pk}/status/", {"status": ["open"]})]:
            code = manager.post(f"/api/{url}", body, format="json").status_code
            self.assertIn(code, (400, 404), (url, body))

    def test_ingredient_with_sales_history_cannot_be_deleted(self):
        manager = self.as_role("manager")
        order = self.open_order(manager, quantity=2)
        manager.post(f"/api/orders/{order}/send/")
        self.dish.recipe.all().delete()
        response = manager.delete(f"/api/ingredients/{self.cheese.pk}/")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(m.StockUse.objects.count(), 1)
