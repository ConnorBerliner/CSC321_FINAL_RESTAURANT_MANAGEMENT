from decimal import Decimal

from django.contrib.auth.models import AbstractUser
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.utils import timezone


def money(**kw):
    kw.setdefault("validators", [MinValueValidator(Decimal("0"))])
    return models.DecimalField(max_digits=10, decimal_places=2, **kw)


def quantity(**kw):
    kw.setdefault("validators", [MinValueValidator(Decimal("0"))])
    return models.DecimalField(max_digits=12, decimal_places=2, **kw)


class Role(models.TextChoices):
    MANAGER = "manager"
    SERVER = "server"
    KITCHEN = "kitchen"
    HOST = "host"


class User(AbstractUser):
    role = models.CharField(max_length=10, choices=Role.choices, default=Role.SERVER)


class Supplier(models.Model):
    name = models.CharField(max_length=80, unique=True)
    contact_name = models.CharField(max_length=80, blank=True)
    email = models.EmailField(blank=True)
    phone = models.CharField(max_length=30, blank=True)

    class Meta:
        ordering = ["name"]


class Ingredient(models.Model):
    class Unit(models.TextChoices):
        GRAM = "g"
        MILLILITER = "ml"
        EACH = "each"

    name = models.CharField(max_length=80, unique=True)
    unit = models.CharField(max_length=4, choices=Unit.choices)
    reorder_level = quantity(default=0)
    par_level = quantity(default=0)
    cost_per_unit = models.DecimalField(
        max_digits=10, decimal_places=4, default=0, validators=[MinValueValidator(Decimal("0"))]
    )
    supplier = models.ForeignKey(Supplier, null=True, blank=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["name"]


class StockBatch(models.Model):
    """One delivery of an ingredient, so each can expire on its own date."""

    ingredient = models.ForeignKey(Ingredient, on_delete=models.CASCADE, related_name="batches")
    quantity = quantity()
    expires_on = models.DateField(null=True, blank=True)
    received_at = models.DateTimeField(auto_now_add=True)


class Category(models.Model):
    name = models.CharField(max_length=50, unique=True)

    class Meta:
        ordering = ["name"]


class MenuItem(models.Model):
    name = models.CharField(max_length=80, unique=True)
    description = models.CharField(max_length=300, blank=True)
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="items")
    price = money()
    is_available = models.BooleanField(default=True)
    is_archived = models.BooleanField(default=False)

    class Meta:
        ordering = ["category__name", "name"]


class Modifier(models.Model):
    menu_item = models.ForeignKey(MenuItem, on_delete=models.CASCADE, related_name="modifiers")
    name = models.CharField(max_length=50)
    price_delta = money(default=0)


class RecipeLine(models.Model):
    menu_item = models.ForeignKey(MenuItem, on_delete=models.CASCADE, related_name="recipe")
    ingredient = models.ForeignKey(Ingredient, on_delete=models.PROTECT)
    quantity = quantity(validators=[MinValueValidator(Decimal("0.01"))])

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["menu_item", "ingredient"], name="one_line_per_ingredient")
        ]


class Table(models.Model):
    class Status(models.TextChoices):
        OPEN = "open"
        OCCUPIED = "occupied"
        CLEANING = "cleaning"

    number = models.PositiveIntegerField(unique=True, validators=[MinValueValidator(1)])
    seats = models.PositiveIntegerField(validators=[MinValueValidator(1), MaxValueValidator(30)])
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)

    class Meta:
        ordering = ["number"]


class Reservation(models.Model):
    class Status(models.TextChoices):
        BOOKED = "booked"
        SEATED = "seated"
        COMPLETED = "completed"
        CANCELLED = "cancelled"
        NO_SHOW = "no_show"

    name = models.CharField(max_length=80)
    phone = models.CharField(max_length=30, blank=True)
    party_size = models.PositiveIntegerField(validators=[MinValueValidator(1)])
    table = models.ForeignKey(Table, on_delete=models.PROTECT, related_name="reservations")
    starts_at = models.DateTimeField()
    duration_minutes = models.PositiveIntegerField(
        default=90, validators=[MinValueValidator(15), MaxValueValidator(360)]
    )
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.BOOKED)
    notes = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["starts_at"]


class WaitlistEntry(models.Model):
    class Status(models.TextChoices):
        WAITING = "waiting"
        SEATED = "seated"
        LEFT = "left"

    name = models.CharField(max_length=80)
    phone = models.CharField(max_length=30, blank=True)
    party_size = models.PositiveIntegerField(validators=[MinValueValidator(1), MaxValueValidator(30)])
    quoted_minutes = models.PositiveIntegerField(default=15, validators=[MaxValueValidator(600)])
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.WAITING)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at"]


class Order(models.Model):
    class Status(models.TextChoices):
        OPEN = "open"
        PAID = "paid"
        CANCELLED = "cancelled"

    table = models.ForeignKey(Table, on_delete=models.PROTECT, related_name="orders")
    server = models.ForeignKey(User, on_delete=models.PROTECT)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)
    discount_percent = models.DecimalField(
        max_digits=5,
        decimal_places=2,
        default=0,
        validators=[MinValueValidator(0), MaxValueValidator(100)],
    )
    discount_reason = models.CharField(max_length=100, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    closed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["table"], condition=models.Q(status="open"), name="one_open_order_per_table"
            )
        ]


class Payment(models.Model):
    class Method(models.TextChoices):
        CASH = "cash"
        CARD = "card"

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="payments")
    amount = money()
    tip = money(default=0)
    method = models.CharField(max_length=4, choices=Method.choices)
    created_at = models.DateTimeField(default=timezone.now)


class OrderItem(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft"
        NEW = "new"
        PREPARING = "preparing"
        READY = "ready"
        SERVED = "served"
        VOID = "void"

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="items")
    menu_item = models.ForeignKey(MenuItem, on_delete=models.PROTECT)
    quantity = models.PositiveIntegerField(validators=[MinValueValidator(1), MaxValueValidator(50)])
    unit_price = money()  # copied at order time so later menu edits do not change old bills
    modifiers = models.CharField(max_length=300, blank=True)
    note = models.CharField(max_length=200, blank=True)
    allergy = models.CharField(max_length=200, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    void_reason = models.CharField(max_length=100, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    paid_by = models.ForeignKey(Payment, null=True, blank=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["id"]


class StockUse(models.Model):
    """Which batches an order item consumed, so a void can put the stock back."""

    order_item = models.ForeignKey(OrderItem, on_delete=models.CASCADE, related_name="uses")
    batch = models.ForeignKey(StockBatch, on_delete=models.PROTECT)
    quantity = quantity()
    cost = money()


class PurchaseOrder(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft"
        ORDERED = "ordered"
        RECEIVED = "received"
        CANCELLED = "cancelled"

    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    created_at = models.DateTimeField(auto_now_add=True)
    received_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]


class PurchaseLine(models.Model):
    purchase_order = models.ForeignKey(PurchaseOrder, on_delete=models.CASCADE, related_name="lines")
    ingredient = models.ForeignKey(Ingredient, on_delete=models.PROTECT)
    quantity = quantity(validators=[MinValueValidator(Decimal("0.01"))])


class WasteEntry(models.Model):
    class Reason(models.TextChoices):
        SPOILED = "spoiled"
        EXPIRED = "expired"
        SPILLED = "spilled"
        RETURNED = "returned"
        OTHER = "other"

    ingredient = models.ForeignKey(Ingredient, on_delete=models.PROTECT)
    quantity = quantity(validators=[MinValueValidator(Decimal("0.01"))])
    reason = models.CharField(max_length=10, choices=Reason.choices)
    note = models.CharField(max_length=200, blank=True)
    cost = money(default=0)
    logged_by = models.ForeignKey(User, on_delete=models.PROTECT)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-created_at"]


class Shift(models.Model):
    staff = models.ForeignKey(User, on_delete=models.CASCADE, related_name="shifts")
    date = models.DateField()
    start = models.TimeField()
    end = models.TimeField()

    class Meta:
        ordering = ["date", "start"]
