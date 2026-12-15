from django.db import transaction
from django.utils.dateparse import parse_date
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .. import models as m
from .. import serializers as s
from ..permissions import roles
from ..requests import record_id
from .base import BaseViewSet


def date_param(request, name):
    raw = request.query_params.get(name)
    if not raw:
        return None
    try:
        value = parse_date(raw)
    except ValueError:
        value = None
    if value is None:
        raise ValidationError({name: "Use a real date in YYYY-MM-DD format."})
    return value


def require_free(table):
    if table.status != "open" or table.orders.filter(status="open").exists():
        raise ValidationError(f"Table {table.number} is not free.")


class TableViewSet(BaseViewSet):
    queryset = m.Table.objects.all()
    serializer_class = s.TableSerializer
    permission_classes = [roles(read=("server", "host", "kitchen"))]

    def get_permissions(self):
        if self.action == "set_status":
            return [roles(write=("server", "host"))()]
        return super().get_permissions()

    @action(detail=True, methods=["post"], url_path="status")
    def set_status(self, request, pk=None):
        value = str(request.data.get("status"))
        if value not in m.Table.Status.values:
            raise ValidationError({"status": "Unknown status."})
        with transaction.atomic():
            table = self.get_object()
            if value != "occupied" and table.orders.filter(status="open").exists():
                raise ValidationError("Close or cancel this table's order first.")
            table.status = value
            table.save(update_fields=["status"])
            if value != "occupied":
                table.reservations.filter(status="seated").update(status="completed")
        return Response(self.get_serializer(table).data)


class ReservationViewSet(BaseViewSet):
    serializer_class = s.ReservationSerializer
    permission_classes = [roles(read=("host", "server"), write=("host",))]

    def get_queryset(self):
        queryset = m.Reservation.objects.select_related("table")
        day = date_param(self.request, "date")
        return queryset.filter(starts_at__date=day) if day else queryset

    @action(detail=True, methods=["post"], url_path="status")
    def set_status(self, request, pk=None):
        value = str(request.data.get("status"))
        allowed = {"booked": ["seated", "cancelled", "no_show"], "seated": ["completed"]}
        with transaction.atomic():
            reservation = self.get_object()
            if value not in allowed.get(reservation.status, []):
                raise ValidationError("That status change is not allowed.")
            if value == "seated":
                require_free(reservation.table)
                reservation.table.status = "occupied"
                reservation.table.save(update_fields=["status"])
            reservation.status = value
            reservation.save(update_fields=["status"])
        return Response(self.get_serializer(reservation).data)


class WaitlistViewSet(BaseViewSet):
    queryset = m.WaitlistEntry.objects.filter(status="waiting")
    serializer_class = s.WaitlistSerializer
    permission_classes = [roles(read=("host", "server"), write=("host",))]

    @action(detail=True, methods=["post"])
    def seat(self, request, pk=None):
        with transaction.atomic():
            entry = self.get_object()
            table = m.Table.objects.filter(pk=record_id(request.data.get("table"))).first()
            if table is None:
                raise ValidationError({"table": "Choose a table."})
            require_free(table)
            if entry.party_size > table.seats:
                raise ValidationError({"table": f"Table {table.number} only seats {table.seats}."})
            table.status = "occupied"
            table.save(update_fields=["status"])
            entry.status = "seated"
            entry.save(update_fields=["status"])
        return Response(self.get_serializer(entry).data)

    @action(detail=True, methods=["post"])
    def leave(self, request, pk=None):
        entry = self.get_object()
        entry.status = "left"
        entry.save(update_fields=["status"])
        return Response(self.get_serializer(entry).data)
