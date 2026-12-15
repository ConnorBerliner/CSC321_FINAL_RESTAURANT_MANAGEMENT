"""Business rules for stock and billing. Views call these inside transactions."""
from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings
from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from .models import Ingredient, OrderItem, StockBatch, StockUse, Table, WasteEntry

CENT = Decimal("0.01")
ZERO = Decimal("0")


def cents(value):
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


def usable_batches(ingredient):
    """Unexpired stock, soonest expiry first (undated stock last)."""
    today = timezone.localdate()
    return (
        StockBatch.objects.filter(ingredient=ingredient, quantity__gt=0)
        .filter(Q(expires_on__isnull=True) | Q(expires_on__gte=today))
        .order_by(F("expires_on").asc(nulls_last=True), "id")
    )


def stock_on_hand(ingredient):
    return sum((b.quantity for b in usable_batches(ingredient)), ZERO)


def portions_left(menu_item, stock=None):
    """How many of a dish can be made. None means it has no recipe to track."""
    lines = list(menu_item.recipe.all())
    if not lines:
        return None
    counts = []
    for line in lines:
        have = stock[line.ingredient_id] if stock is not None else stock_on_hand(line.ingredient_id)
        counts.append(int(have // line.quantity))
    return min(counts)


def stock_levels():
    levels = {pk: ZERO for pk in Ingredient.objects.values_list("pk", flat=True)}
    today = timezone.localdate()
    batches = StockBatch.objects.filter(Q(expires_on__isnull=True) | Q(expires_on__gte=today))
    for pk, qty in batches.values_list("ingredient_id", "quantity"):
        levels[pk] += qty
    return levels


@transaction.atomic
def send_order(order):
    """Deduct stock for every draft item and send it to the kitchen, all or nothing."""
    drafts = list(order.items.filter(status=OrderItem.Status.DRAFT).select_related("menu_item"))
    if not drafts:
        raise ValidationError("There are no new items to send.")
    for item in drafts:
        dish = item.menu_item
        if not dish.is_available or dish.is_archived:
            raise ValidationError(f"{dish.name} is not available right now. Remove it to continue.")
        for line in dish.recipe.select_related("ingredient"):
            needed = line.quantity * item.quantity
            for batch in usable_batches(line.ingredient):
                take = min(batch.quantity, needed)
                batch.quantity -= take
                batch.save(update_fields=["quantity"])
                StockUse.objects.create(
                    order_item=item,
                    batch=batch,
                    quantity=take,
                    cost=cents(take * line.ingredient.cost_per_unit),
                )
                needed -= take
                if needed <= 0:
                    break
            if needed > 0:
                # Raising rolls back every deduction made in this transaction.
                raise ValidationError(
                    f"Not enough {line.ingredient.name} for {item.quantity} x {dish.name}."
                )
        item.status = OrderItem.Status.NEW
        item.sent_at = timezone.now()
        item.save(update_fields=["status", "sent_at"])


@transaction.atomic
def void_item(item, reason, user):
    """Unstarted food goes back to stock; started food is logged as waste."""
    if item.status == OrderItem.Status.VOID:
        raise ValidationError("This item is already voided.")
    if item.status == OrderItem.Status.NEW:
        for use in item.uses.select_related("batch"):
            StockBatch.objects.filter(pk=use.batch_id).update(quantity=F("quantity") + use.quantity)
        item.uses.all().delete()
    elif item.status != OrderItem.Status.DRAFT:
        for use in item.uses.select_related("batch"):
            WasteEntry.objects.create(
                ingredient_id=use.batch.ingredient_id,
                quantity=use.quantity,
                cost=use.cost,
                reason=WasteEntry.Reason.RETURNED,
                note=f"Voided {item.menu_item.name}: {reason}"[:200],
                logged_by=user,
            )
        item.uses.all().delete()
    item.status = OrderItem.Status.VOID
    item.void_reason = reason
    item.save(update_fields=["status", "void_reason"])


@transaction.atomic
def remove_for_waste(ingredient, amount):
    """Take wasted stock from the oldest batches, expired ones included."""
    batches = StockBatch.objects.filter(ingredient=ingredient, quantity__gt=0).order_by(
        F("expires_on").asc(nulls_last=True), "id"
    )
    if sum((b.quantity for b in batches), ZERO) < amount:
        raise ValidationError({"quantity": "That is more than you have in stock."})
    for batch in batches:
        take = min(batch.quantity, amount)
        batch.quantity -= take
        batch.save(update_fields=["quantity"])
        amount -= take
        if amount <= 0:
            break


def bill_for(order):
    items = [i for i in order.items.all() if i.status != OrderItem.Status.VOID]
    subtotal = cents(sum((i.unit_price * i.quantity for i in items), ZERO))
    discount = cents(subtotal * order.discount_percent / 100)
    tax = cents((subtotal - discount) * settings.TAX_RATE)
    total = subtotal - discount + tax
    paid = sum((p.amount for p in order.payments.all()), ZERO)
    return {
        "subtotal": subtotal,
        "discount": discount,
        "tax": tax,
        "total": total,
        "paid": paid,
        "balance": total - paid,
    }


def close_if_paid(order):
    order = type(order).objects.get(pk=order.pk)  # reload: prefetched payments may be stale
    if bill_for(order)["balance"] <= 0:
        order.status = order.Status.PAID
        order.closed_at = timezone.now()
        order.save(update_fields=["status", "closed_at"])
        Table.objects.filter(pk=order.table_id).update(status=Table.Status.CLEANING)
