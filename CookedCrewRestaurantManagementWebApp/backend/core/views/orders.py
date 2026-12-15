from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import models as m
from .. import serializers as s
from .. import services
from ..requests import record_id
from ..permissions import roles

ORDERS = m.Order.objects.select_related("table", "server") \
    .prefetch_related("items__menu_item", "payments")


class OrderViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    serializer_class = s.OrderSerializer
    permission_classes = [roles(read=("server",), write=("server",))]

    def get_queryset(self):
        status = self.request.query_params.get("status")
        queryset = ORDERS.all()
        if status in m.Order.Status.values:
            queryset = queryset.filter(status=status)
        return queryset.order_by("-created_at")[:100] if self.action == "list" else queryset

    def respond(self, pk):
        return Response(self.get_serializer(ORDERS.get(pk=pk)).data)

    def open_order(self):
        order = self.get_object()
        if order.status != "open":
            raise ValidationError("This order is already closed.")
        return order

    def unpaid_order(self):
        order = self.open_order()
        if order.payments.exists():
            raise ValidationError("A payment was already taken, so this order can no longer change.")
        return order

    def create(self, request):
        """Open the order for a table, or return the one already open."""
        table_id = record_id(request.data.get("table"))
        if not table_id:
            raise ValidationError({"table": "Choose a table."})
        with transaction.atomic():
            table = get_object_or_404(m.Table, pk=table_id)
            order = table.orders.filter(status="open").first()
            if order is None:
                if table.status == "cleaning":
                    raise ValidationError("Mark the table clean before starting an order.")
                order = m.Order.objects.create(table=table, server=request.user)
                table.status = "occupied"
                table.save(update_fields=["status"])
        return self.respond(order.pk)

    @action(detail=True, methods=["post"])
    def add_item(self, request, pk=None):
        form = s.AddItemSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        data = form.validated_data
        dish = data["menu_item"]
        with transaction.atomic():
            order = self.unpaid_order()
            if not dish.is_available or services.portions_left(dish) == 0:
                raise ValidationError(f"{dish.name} is sold out.")
            chosen = list(dish.modifiers.filter(pk__in=data["modifier_ids"]))
            if len(chosen) != len(set(data["modifier_ids"])):
                raise ValidationError("That modifier does not belong to this dish.")
            m.OrderItem.objects.create(
                order=order,
                menu_item=dish,
                quantity=data["quantity"],
                unit_price=dish.price + sum((x.price_delta for x in chosen), services.ZERO),
                modifiers=", ".join(x.name for x in chosen)[:300],
                note=data["note"],
                allergy=data["allergy"],
            )
        return self.respond(order.pk)

    @action(detail=True, methods=["post"])
    def send(self, request, pk=None):
        with transaction.atomic():
            order = self.open_order()
            services.send_order(order)
        return self.respond(order.pk)

    @action(detail=True, methods=["post"])
    def void_item(self, request, pk=None):
        reason = str(request.data.get("reason", "")).strip()[:100]
        item_id = record_id(request.data.get("item"))
        with transaction.atomic():
            order = self.unpaid_order()
            item = get_object_or_404(order.items, pk=item_id)
            if item.status == "draft":
                item.delete()
            else:
                if not reason:
                    raise ValidationError({"reason": "Give a reason for voiding a sent item."})
                if item.status in ("ready", "served") and request.user.role != "manager":
                    raise PermissionDenied("Only a manager can void food that is already made.")
                services.void_item(item, reason, request.user)
        return self.respond(order.pk)

    @action(detail=True, methods=["post"])
    def serve_item(self, request, pk=None):
        item_id = record_id(request.data.get("item"))
        with transaction.atomic():
            order = self.get_object()
            item = get_object_or_404(order.items, pk=item_id)
            if item.status != "ready":
                raise ValidationError("Only ready items can be marked served.")
            item.status = "served"
            item.save(update_fields=["status"])
        return self.respond(order.pk)

    @action(detail=True, methods=["post"])
    def discount(self, request, pk=None):
        if request.user.role != "manager":
            raise PermissionDenied("Only a manager can apply discounts.")
        with transaction.atomic():
            order = self.unpaid_order()
            field = m.Order._meta.get_field("discount_percent")
            try:
                value = field.clean(request.data.get("percent"), order)
            except Exception:
                raise ValidationError({"percent": "Enter a discount from 0 to 100."})
            reason = str(request.data.get("reason", "")).strip()[:100]
            if value > 0 and not reason:
                raise ValidationError({"reason": "Give a reason for the discount."})
            order.discount_percent = value
            order.discount_reason = reason if value > 0 else ""
            order.save(update_fields=["discount_percent", "discount_reason"])
            sent = order.items.exclude(status="void")
            if value == 100 and sent.exists() and not sent.filter(status="draft").exists():
                services.close_if_paid(order)  # fully comped, nothing left to pay
        return self.respond(order.pk)

    @action(detail=True, methods=["post"])
    def pay(self, request, pk=None):
        form = s.PaymentSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        data = form.validated_data
        with transaction.atomic():
            order = self.open_order()
            if order.items.filter(status="draft").exists():
                raise ValidationError("Send or remove the unsent items before taking payment.")
            bill = services.bill_for(order)
            items = []
            if data.get("item_ids"):
                billable = order.items.exclude(status="void")
                items = list(billable.filter(pk__in=data["item_ids"], paid_by__isnull=True))
                if len(items) != len(set(data["item_ids"])):
                    raise ValidationError("Some of those items are already paid or not on this order.")
                share = sum((i.unit_price * i.quantity for i in items), services.ZERO)
                last = billable.filter(paid_by__isnull=True).count() == len(items)
                amount = bill["balance"] if last else min(
                    services.cents(share * bill["total"] / bill["subtotal"]), bill["balance"])
            else:
                amount = data.get("amount", bill["balance"])
            if amount <= 0 or amount > bill["balance"]:
                raise ValidationError({"amount": f"Enter an amount up to ${bill['balance']}."})
            payment = m.Payment.objects.create(
                order=order, amount=amount, tip=data["tip"], method=data["method"])
            for item in items:
                item.paid_by = payment
                item.save(update_fields=["paid_by"])
            services.close_if_paid(order)
        return self.respond(order.pk)

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        with transaction.atomic():
            order = self.unpaid_order()
            if order.items.exclude(status__in=["draft", "void"]).exists():
                raise ValidationError("Void the sent items before cancelling the order.")
            order.status = "cancelled"
            order.save(update_fields=["status"])
            order.table.status = "open"
            order.table.save(update_fields=["status"])
        return self.respond(order.pk)


class KitchenView(APIView):
    permission_classes = [roles(read=("kitchen",), write=("kitchen",))]

    def get(self, request):
        items = m.OrderItem.objects.filter(status__in=["new", "preparing", "ready"]) \
            .select_related("menu_item", "order__table").order_by("sent_at", "id")
        return Response([
            {**s.OrderItemSerializer(i).data, "table_number": i.order.table.number,
             "order_id": i.order_id}
            for i in items
        ])

    def post(self, request):
        """Move an item one step: new -> preparing -> ready."""
        item_id = record_id(request.data.get("item"))
        expected = str(request.data.get("from"))
        steps = {"new": "preparing", "preparing": "ready"}
        with transaction.atomic():
            item = get_object_or_404(m.OrderItem, pk=item_id)
            if expected not in steps or item.status != expected:
                raise ValidationError("This ticket changed. The board has been refreshed.")
            item.status = steps[expected]
            item.save(update_fields=["status"])
        return Response({"status": item.status})
