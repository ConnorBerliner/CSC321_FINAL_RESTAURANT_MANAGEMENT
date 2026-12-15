from django.db import transaction
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .. import models as m
from .. import serializers as s
from .. import services
from ..permissions import roles
from .base import BaseViewSet

EVERYONE = ("server", "kitchen", "host")


class CategoryViewSet(BaseViewSet):
    queryset = m.Category.objects.all()
    serializer_class = s.CategorySerializer
    permission_classes = [roles(read=EVERYONE)]


class MenuViewSet(BaseViewSet):
    queryset = m.MenuItem.objects.filter(is_archived=False).select_related("category") \
        .prefetch_related("modifiers", "recipe")
    serializer_class = s.MenuItemSerializer
    permission_classes = [roles(read=EVERYONE)]

    def get_permissions(self):
        if self.action == "availability":
            return [roles(write=("kitchen",))()]
        if self.action == "recipe":
            return [roles(read=("kitchen",))()]
        return super().get_permissions()

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "stock": services.stock_levels()}

    def perform_destroy(self, item):
        # Archive instead of deleting so past bills keep their history.
        item.is_archived = True
        item.is_available = False
        item.name = f"{item.name[:60]} (removed {item.pk})"
        item.save()

    @action(detail=True, methods=["post"])
    def availability(self, request, pk=None):
        value = request.data.get("is_available")
        if not isinstance(value, bool):
            raise ValidationError({"is_available": "Send true or false."})
        item = self.get_object()
        item.is_available = value
        item.save(update_fields=["is_available"])
        return Response(self.get_serializer(item).data)

    @action(detail=True, methods=["get", "put"])
    def recipe(self, request, pk=None):
        item = self.get_object()
        if request.method == "PUT":
            if request.user.role != "manager":
                raise PermissionDenied("Only managers can change recipes.")
            serializer = s.RecipeLineSerializer(data=request.data.get("lines"), many=True)
            serializer.is_valid(raise_exception=True)
            ids = [line["ingredient"].pk for line in serializer.validated_data]
            if len(ids) != len(set(ids)):
                raise ValidationError("Each ingredient can only appear once.")
            with transaction.atomic():
                m.RecipeLine.objects.filter(menu_item=item).delete()
                for line in serializer.validated_data:
                    m.RecipeLine.objects.create(menu_item=item, **line)
        lines = m.RecipeLine.objects.filter(menu_item=item).select_related("ingredient")
        cost = services.cents(sum((l.quantity * l.ingredient.cost_per_unit for l in lines), services.ZERO))
        percent = round(cost / item.price * 100, 1) if item.price else None
        return Response({
            "lines": s.RecipeLineSerializer(lines, many=True).data,
            "cost": str(cost),
            "price": str(item.price),
            "food_cost_percent": None if percent is None else str(percent),
        })
