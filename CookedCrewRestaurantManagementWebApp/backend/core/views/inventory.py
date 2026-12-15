from decimal import Decimal

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .. import models as m
from .. import serializers as s
from .. import services
from ..permissions import roles
from .base import BaseViewSet


class SupplierViewSet(BaseViewSet):
    queryset = m.Supplier.objects.all()
    serializer_class = s.SupplierSerializer
    permission_classes = [roles()]


class ReceiveSerializer(serializers.Serializer):
    quantity = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0.01"))
    expires_on = serializers.DateField(required=False, allow_null=True, default=None)

    def validate_expires_on(self, value):
        if value and value < timezone.localdate():
            raise serializers.ValidationError("This stock has already expired.")
        return value


class IngredientViewSet(BaseViewSet):
    queryset = m.Ingredient.objects.select_related("supplier").prefetch_related("batches")
    serializer_class = s.IngredientSerializer
    permission_classes = [roles(read=("kitchen",))]

    def perform_destroy(self, ingredient):
        if services.stock_on_hand(ingredient) > 0:
            raise ValidationError("Use up or waste the remaining stock before deleting this.")
        super().perform_destroy(ingredient)

    @action(detail=True, methods=["post"])
    def receive(self, request, pk=None):
        form = ReceiveSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        ingredient = self.get_object()
        m.StockBatch.objects.create(ingredient=ingredient, **form.validated_data)
        return Response(self.get_serializer(self.get_object()).data)


class PurchaseOrderViewSet(BaseViewSet):
    queryset = m.PurchaseOrder.objects.select_related("supplier").prefetch_related("lines__ingredient")
    serializer_class = s.PurchaseOrderSerializer
    permission_classes = [roles()]
    http_method_names = ["get", "post", "head", "options"]

    @action(detail=False)
    def suggestions(self, request):
        """Ingredients below their reorder level, minus what is already on order."""
        on_order = {}
        for line in m.PurchaseLine.objects.filter(purchase_order__status__in=["draft", "ordered"]):
            on_order[line.ingredient_id] = on_order.get(line.ingredient_id, 0) + line.quantity
        result = []
        for item in m.Ingredient.objects.select_related("supplier"):
            have = services.stock_on_hand(item)
            coming = on_order.get(item.pk, 0)
            if have + coming < item.reorder_level:
                result.append({
                    "ingredient": item.pk, "name": item.name, "unit": item.unit,
                    "on_hand": str(have), "suggested": str(item.par_level - have - coming),
                    "supplier": item.supplier_id,
                    "supplier_name": item.supplier.name if item.supplier else "",
                })
        return Response(result)

    @action(detail=True, methods=["post"], url_path="status")
    def set_status(self, request, pk=None):
        value = str(request.data.get("status"))
        allowed = {"draft": ["ordered", "cancelled"], "ordered": ["received", "cancelled"]}
        with transaction.atomic():
            po = self.get_object()
            if value not in allowed.get(po.status, []):
                raise ValidationError("That status change is not allowed.")
            if value == "received":
                dates = request.data.get("expiry") or {}
                if not isinstance(dates, dict):
                    raise ValidationError({"expiry": "Invalid expiry dates."})
                for line in po.lines.all():
                    raw = dates.get(str(line.pk)) or None
                    try:
                        expires = parse_date(str(raw)) if raw else None
                    except ValueError:
                        expires = None
                    if raw and (expires is None or expires < timezone.localdate()):
                        raise ValidationError({"expiry": "Use expiry dates that are today or later."})
                    m.StockBatch.objects.create(
                        ingredient_id=line.ingredient_id, quantity=line.quantity, expires_on=expires)
                po.received_at = timezone.now()
            po.status = value
            po.save(update_fields=["status", "received_at"])
        return Response(self.get_serializer(po).data)


class WasteViewSet(BaseViewSet):
    queryset = m.WasteEntry.objects.select_related("ingredient", "logged_by")
    serializer_class = s.WasteSerializer
    permission_classes = [roles(read=("kitchen",), write=("kitchen",))]
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset[:200] if self.action == "list" else queryset

    def perform_create(self, serializer):
        ingredient = serializer.validated_data["ingredient"]
        amount = serializer.validated_data["quantity"]
        services.remove_for_waste(ingredient, amount)
        serializer.save(logged_by=self.request.user,
                        cost=services.cents(amount * ingredient.cost_per_unit))
