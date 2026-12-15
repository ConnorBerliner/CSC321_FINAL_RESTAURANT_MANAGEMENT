import os
from datetime import timedelta

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from core import models as m
from core import services


class Command(BaseCommand):
    help = "Load demo staff, menu, stock and a week of sales into an empty database."

    @transaction.atomic
    def handle(self, *args, **options):
        if m.User.objects.exists():
            self.stdout.write("Database already has data; nothing to do.")
            return
        password = os.environ.get("DEMO_PASSWORD")
        if not password:
            raise CommandError("DEMO_PASSWORD is missing from .env")
        staff = {}
        for username, first, role in [("manager", "Maria", "manager"), ("server", "Sam", "server"),
                                      ("kitchen", "Kim", "kitchen"), ("host", "Harper", "host")]:
            staff[role] = m.User.objects.create_user(
                username=username, first_name=first, role=role, password=password)

        produce = m.Supplier.objects.create(name="Green Valley Produce", email="orders@greenvalley.example")
        dry = m.Supplier.objects.create(name="Metro Wholesale", email="sales@metro.example")
        today = timezone.localdate()
        ing = {}
        for name, unit, stock, reorder, par, cost, supplier, days in [
            ("Flour", "g", 20000, 5000, 20000, "0.0020", dry, 180),
            ("Mozzarella", "g", 6000, 2000, 8000, "0.0110", dry, 12),
            ("Tomato sauce", "ml", 8000, 2000, 10000, "0.0040", dry, 30),
            ("Basil", "g", 150, 200, 500, "0.0300", produce, 2),
            ("Romaine lettuce", "g", 4000, 1500, 5000, "0.0060", produce, 3),
            ("Parmesan", "g", 1500, 500, 2000, "0.0220", dry, 40),
            ("Chicken breast", "g", 5000, 2000, 8000, "0.0090", produce, 4),
            ("Pasta", "g", 9000, 3000, 10000, "0.0030", dry, 200),
            ("Cream", "ml", 3000, 1000, 4000, "0.0060", produce, 6),
            ("Lemons", "each", 40, 15, 60, "0.3500", produce, 10),
            ("Chocolate cake slice", "each", 2, 6, 16, "1.8000", dry, 3),
        ]:
            ing[name] = m.Ingredient.objects.create(
                name=name, unit=unit, reorder_level=reorder, par_level=par,
                cost_per_unit=cost, supplier=supplier)
            m.StockBatch.objects.create(
                ingredient=ing[name], quantity=stock, expires_on=today + timedelta(days=days))

        cats = {n: m.Category.objects.create(name=n) for n in ["Starters", "Mains", "Desserts", "Drinks"]}
        dishes = {}
        for name, cat, price, text, recipe, mods in [
            ("Caesar salad", "Starters", "9.50", "Romaine, parmesan and lemon",
             [("Romaine lettuce", 150), ("Parmesan", 20), ("Lemons", 0.5)], [("Add chicken", 4)]),
            ("Margherita pizza", "Mains", "14.00", "Tomato, mozzarella and basil",
             [("Flour", 250), ("Tomato sauce", 120), ("Mozzarella", 150), ("Basil", 5)],
             [("Extra cheese", 2), ("No basil", 0)]),
            ("Chicken alfredo", "Mains", "17.50", "Cream sauce and grilled chicken",
             [("Pasta", 180), ("Cream", 120), ("Chicken breast", 160), ("Parmesan", 25)],
             [("Gluten-free pasta", 3)]),
            ("Chocolate cake", "Desserts", "7.00", "Rich and dense",
             [("Chocolate cake slice", 1)], []),
            ("Lemonade", "Drinks", "4.00", "Fresh squeezed", [("Lemons", 2)], [("No ice", 0)]),
        ]:
            dish = dishes[name] = m.MenuItem.objects.create(
                name=name, category=cats[cat], price=price, description=text)
            for ingredient, qty in recipe:
                m.RecipeLine.objects.create(menu_item=dish, ingredient=ing[ingredient], quantity=str(qty))
            for mod, delta in mods:
                m.Modifier.objects.create(menu_item=dish, name=mod, price_delta=delta)

        tables = [m.Table.objects.create(number=n, seats=s)
                  for n, s in enumerate([2, 2, 4, 4, 4, 6, 6, 8], start=1)]

        # Past sales so the dashboard has something to show.
        now = timezone.now()
        names = list(dishes)
        for day in range(1, 7):
            for n in range(2 + day % 3):
                when = now - timedelta(days=day, hours=n)
                order = m.Order.objects.create(
                    table=tables[n], server=staff["server"], status="paid",
                    created_at=when, closed_at=when)
                for k in range(2):
                    dish = dishes[names[(day + n + k) % len(names)]]
                    item = m.OrderItem.objects.create(
                        order=order, menu_item=dish, quantity=1 + (n + k) % 2,
                        unit_price=dish.price, status="served", sent_at=when)
                    for line in dish.recipe.all():
                        batch = line.ingredient.batches.first()
                        used = services.cents(line.quantity * item.quantity)
                        m.StockUse.objects.create(
                            order_item=item, batch=batch, quantity=used,
                            cost=services.cents(used * services.Decimal(line.ingredient.cost_per_unit)))
                m.Payment.objects.create(
                    order=order, amount=services.bill_for(order)["total"], tip=3,
                    method="card", created_at=when)

        for role, user in staff.items():
            for n in range(5):
                m.Shift.objects.create(staff=user, date=today + timedelta(days=n), start="11:00", end="19:00")
        self.stdout.write(self.style.SUCCESS(
            "Demo data loaded. Users: manager, server, kitchen, host (password is DEMO_PASSWORD in .env)."))
