from datetime import timedelta

from django.db.models import Sum
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import models as m
from .. import serializers as s
from .. import services
from ..permissions import roles
from .base import BaseViewSet
from .floor import date_param


class ShiftViewSet(BaseViewSet):
    serializer_class = s.ShiftSerializer
    permission_classes = [roles(read=("server", "kitchen", "host"))]

    def get_queryset(self):
        queryset = m.Shift.objects.select_related("staff")
        start, end = date_param(self.request, "from"), date_param(self.request, "to")
        if start:
            queryset = queryset.filter(date__gte=start)
        if end:
            queryset = queryset.filter(date__lte=end)
        return queryset


class DashboardView(APIView):
    permission_classes = [roles()]

    def get(self, request):
        today = timezone.localdate()
        end = date_param(request, "to") or today
        start = date_param(request, "from") or end - timedelta(days=6)
        if start > end or (end - start).days > 366:
            raise ValidationError("Choose a date range of one year or less, start before end.")

        orders = m.Order.objects.filter(
            status="paid", closed_at__date__gte=start, closed_at__date__lte=end
        ).prefetch_related("items", "payments")
        days = {start + timedelta(n): services.ZERO for n in range((end - start).days + 1)}
        sales = tips = services.ZERO
        for order in orders:
            bill = services.bill_for(order)
            net = bill["subtotal"] - bill["discount"]  # tax is not revenue
            sales += net
            tips += sum((p.tip for p in order.payments.all()), services.ZERO)
            days[timezone.localtime(order.closed_at).date()] += net

        sold = m.OrderItem.objects.filter(order__in=orders).exclude(status="void")
        best = sold.values("menu_item__name").annotate(count=Sum("quantity")).order_by("-count")[:5]
        food_cost = m.StockUse.objects.filter(order_item__in=sold).aggregate(t=Sum("cost"))["t"] or 0
        waste = m.WasteEntry.objects.filter(
            created_at__date__gte=start, created_at__date__lte=end
        ).aggregate(t=Sum("cost"))["t"] or 0
        count = len(orders)
        return Response({
            "from": start, "to": end, "orders": count,
            "revenue": str(services.cents(sales)),
            "tips": str(services.cents(tips)),
            "average_check": str(services.cents(sales / count) if count else services.cents(0)),
            "food_cost": str(services.cents(food_cost)),
            "food_cost_percent": str(round(food_cost / sales * 100, 1)) if sales else None,
            "waste_cost": str(services.cents(waste)),
            "daily": [{"date": d, "revenue": str(services.cents(v))} for d, v in days.items()],
            "best_sellers": [{"name": b["menu_item__name"], "count": b["count"]} for b in best],
        })
