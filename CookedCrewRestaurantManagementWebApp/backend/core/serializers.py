from datetime import timedelta

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework import serializers

from . import models as m
from . import services


class UserSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False, trim_whitespace=False)

    class Meta:
        model = m.User
        fields = ["id", "username", "first_name", "last_name", "role", "is_active", "password"]

    def validate(self, data):
        password = data.get("password")
        if not self.instance and not password:
            raise serializers.ValidationError({"password": "A password is required."})
        if password:
            candidate = m.User(username=data.get("username", getattr(self.instance, "username", "")))
            try:
                validate_password(password, candidate)
            except DjangoValidationError as error:
                raise serializers.ValidationError({"password": error.messages})
        me = self.context["request"].user
        if self.instance == me and (
            data.get("is_active") is False or data.get("role", me.role) != me.role
        ):
            raise serializers.ValidationError("You cannot deactivate yourself or change your own role.")
        return data

    def save(self, **kwargs):
        password = self.validated_data.pop("password", None)
        user = super().save(**kwargs)
        if password:
            user.set_password(password)  # hashed, never stored as plain text
            user.save(update_fields=["password"])
        return user


class CategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = m.Category
        fields = ["id", "name"]


class ModifierSerializer(serializers.ModelSerializer):
    class Meta:
        model = m.Modifier
        fields = ["id", "name", "price_delta"]


class MenuItemSerializer(serializers.ModelSerializer):
    modifiers = ModifierSerializer(many=True, required=False)
    category_name = serializers.CharField(source="category.name", read_only=True)
    portions_left = serializers.SerializerMethodField()
    sold_out = serializers.SerializerMethodField()

    class Meta:
        model = m.MenuItem
        fields = ["id", "name", "description", "category", "category_name", "price",
                  "is_available", "modifiers", "portions_left", "sold_out"]

    def get_portions_left(self, item):
        return services.portions_left(item, self.context.get("stock"))

    def get_sold_out(self, item):
        return not item.is_available or self.get_portions_left(item) == 0

    @transaction.atomic
    def save(self, **kwargs):
        modifiers = self.validated_data.pop("modifiers", None)
        item = super().save(**kwargs)
        if modifiers is not None:
            item.modifiers.all().delete()
            for data in modifiers:
                m.Modifier.objects.create(menu_item=item, **data)
        return item


class RecipeLineSerializer(serializers.ModelSerializer):
    ingredient_name = serializers.CharField(source="ingredient.name", read_only=True)
    unit = serializers.CharField(source="ingredient.unit", read_only=True)

    class Meta:
        model = m.RecipeLine
        fields = ["ingredient", "ingredient_name", "unit", "quantity"]


class SupplierSerializer(serializers.ModelSerializer):
    class Meta:
        model = m.Supplier
        fields = "__all__"


class BatchSerializer(serializers.ModelSerializer):
    class Meta:
        model = m.StockBatch
        fields = ["id", "quantity", "expires_on"]


class IngredientSerializer(serializers.ModelSerializer):
    on_hand = serializers.SerializerMethodField()
    low = serializers.SerializerMethodField()
    expiry = serializers.SerializerMethodField()
    batches = serializers.SerializerMethodField()
    supplier_name = serializers.CharField(source="supplier.name", read_only=True, default="")

    class Meta:
        model = m.Ingredient
        fields = ["id", "name", "unit", "reorder_level", "par_level", "cost_per_unit",
                  "supplier", "supplier_name", "on_hand", "low", "expiry", "batches"]

    def validate(self, data):
        def current(field):
            return data.get(field, getattr(self.instance, field, 0))

        if current("par_level") < current("reorder_level"):
            raise serializers.ValidationError({"par_level": "Par level must be at least the reorder level."})
        if self.instance and data.get("unit", self.instance.unit) != self.instance.unit:
            if self.instance.batches.exists() or self.instance.recipeline_set.exists():
                raise serializers.ValidationError(
                    {"unit": "The unit cannot change once stock or recipes use this ingredient."}
                )
        return data

    def get_on_hand(self, obj):
        return str(services.stock_on_hand(obj))

    def get_low(self, obj):
        return services.stock_on_hand(obj) < obj.reorder_level

    def get_expiry(self, obj):
        today = timezone.localdate()
        dates = [b.expires_on for b in obj.batches.all() if b.quantity > 0 and b.expires_on]
        if any(d < today for d in dates):
            return "expired"
        if any(d <= today + timedelta(days=3) for d in dates):
            return "soon"
        return "ok"

    def get_batches(self, obj):
        live = sorted(
            (b for b in obj.batches.all() if b.quantity > 0),
            key=lambda b: (b.expires_on is None, b.expires_on or timezone.localdate()),
        )
        return BatchSerializer(live, many=True).data


class TableSerializer(serializers.ModelSerializer):
    display_status = serializers.SerializerMethodField()
    open_order = serializers.SerializerMethodField()
    next_reservation = serializers.SerializerMethodField()

    class Meta:
        model = m.Table
        fields = ["id", "number", "seats", "status", "display_status", "open_order", "next_reservation"]
        read_only_fields = ["status"]

    def _upcoming(self, table):
        now = timezone.now()
        return (
            table.reservations.filter(
                status="booked",
                starts_at__gte=now - timedelta(minutes=30),
                starts_at__lte=now + timedelta(hours=2),
            ).order_by("starts_at").first()
        )

    def get_display_status(self, table):
        if table.status == "open" and self._upcoming(table):
            return "reserved"
        return table.status

    def get_open_order(self, table):
        order = table.orders.filter(status="open").first()
        return order.id if order else None

    def get_next_reservation(self, table):
        r = self._upcoming(table)
        return {"name": r.name, "starts_at": r.starts_at, "party_size": r.party_size} if r else None


class ReservationSerializer(serializers.ModelSerializer):
    table_number = serializers.IntegerField(source="table.number", read_only=True)

    class Meta:
        model = m.Reservation
        fields = ["id", "name", "phone", "party_size", "table", "table_number", "starts_at",
                  "duration_minutes", "status", "notes"]
        read_only_fields = ["status"]

    def validate(self, data):
        def current(field, default=None):
            return data.get(field, getattr(self.instance, field, default))

        table, start = current("table"), current("starts_at")
        length = timedelta(minutes=current("duration_minutes", 90))
        if self.instance and self.instance.status != "booked":
            raise serializers.ValidationError("Only booked reservations can be edited.")
        if current("party_size") > table.seats:
            raise serializers.ValidationError(
                {"party_size": f"Table {table.number} only seats {table.seats}."}
            )
        moved = not self.instance or start.replace(second=0, microsecond=0) != \
            self.instance.starts_at.replace(second=0, microsecond=0)
        if moved and start < timezone.now() - timedelta(minutes=5):
            raise serializers.ValidationError({"starts_at": "Pick a time in the future."})
        nearby = m.Reservation.objects.filter(
            table=table,
            status__in=["booked", "seated"],
            starts_at__lt=start + length,
            starts_at__gt=start - timedelta(hours=6),
        ).exclude(pk=getattr(self.instance, "pk", None))
        for other in nearby:
            if other.starts_at + timedelta(minutes=other.duration_minutes) > start:
                at = timezone.localtime(other.starts_at).strftime("%I:%M %p").lstrip("0")
                raise serializers.ValidationError(
                    {"table": f"Table {table.number} is already booked at {at} ({other.name})."}
                )
        return data


class WaitlistSerializer(serializers.ModelSerializer):
    class Meta:
        model = m.WaitlistEntry
        fields = ["id", "name", "phone", "party_size", "quoted_minutes", "status", "created_at"]
        read_only_fields = ["status"]


class OrderItemSerializer(serializers.ModelSerializer):
    name = serializers.CharField(source="menu_item.name", read_only=True)

    class Meta:
        model = m.OrderItem
        fields = ["id", "menu_item", "name", "quantity", "unit_price", "modifiers", "note",
                  "allergy", "status", "void_reason", "sent_at", "paid_by"]


class OrderSerializer(serializers.ModelSerializer):
    items = OrderItemSerializer(many=True, read_only=True)
    table_number = serializers.IntegerField(source="table.number", read_only=True)
    server_name = serializers.CharField(source="server.username", read_only=True)
    bill = serializers.SerializerMethodField()
    payments = serializers.SerializerMethodField()

    class Meta:
        model = m.Order
        fields = ["id", "table", "table_number", "server_name", "status", "discount_percent",
                  "discount_reason", "created_at", "closed_at", "items", "bill", "payments"]

    def get_bill(self, order):
        return {k: str(v) for k, v in services.bill_for(order).items()}

    def get_payments(self, order):
        return [
            {"id": p.id, "amount": str(p.amount), "tip": str(p.tip), "method": p.method}
            for p in order.payments.all()
        ]


class AddItemSerializer(serializers.Serializer):
    menu_item = serializers.PrimaryKeyRelatedField(queryset=m.MenuItem.objects.filter(is_archived=False))
    quantity = serializers.IntegerField(min_value=1, max_value=50, default=1)
    modifier_ids = serializers.ListField(child=serializers.IntegerField(), required=False, default=list)
    note = serializers.CharField(max_length=200, required=False, allow_blank=True, default="")
    allergy = serializers.CharField(max_length=200, required=False, allow_blank=True, default="")


class PaymentSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0, required=False)
    item_ids = serializers.ListField(child=serializers.IntegerField(), required=False)
    tip = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0, default=0)
    method = serializers.ChoiceField(choices=m.Payment.Method.choices)


class PurchaseLineSerializer(serializers.ModelSerializer):
    ingredient_name = serializers.CharField(source="ingredient.name", read_only=True)
    unit = serializers.CharField(source="ingredient.unit", read_only=True)

    class Meta:
        model = m.PurchaseLine
        fields = ["id", "ingredient", "ingredient_name", "unit", "quantity"]


class PurchaseOrderSerializer(serializers.ModelSerializer):
    lines = PurchaseLineSerializer(many=True)
    supplier_name = serializers.CharField(source="supplier.name", read_only=True)

    class Meta:
        model = m.PurchaseOrder
        fields = ["id", "supplier", "supplier_name", "status", "created_at", "received_at", "lines"]
        read_only_fields = ["status", "received_at"]

    def validate_lines(self, lines):
        if not lines:
            raise serializers.ValidationError("Add at least one ingredient.")
        ids = [line["ingredient"].pk for line in lines]
        if len(ids) != len(set(ids)):
            raise serializers.ValidationError("Each ingredient can only appear once.")
        return lines

    @transaction.atomic
    def create(self, data):
        lines = data.pop("lines")
        po = m.PurchaseOrder.objects.create(**data)
        for line in lines:
            m.PurchaseLine.objects.create(purchase_order=po, **line)
        return po


class WasteSerializer(serializers.ModelSerializer):
    ingredient_name = serializers.CharField(source="ingredient.name", read_only=True)
    unit = serializers.CharField(source="ingredient.unit", read_only=True)
    logged_by_name = serializers.CharField(source="logged_by.username", read_only=True)

    class Meta:
        model = m.WasteEntry
        fields = ["id", "ingredient", "ingredient_name", "unit", "quantity", "reason", "note",
                  "cost", "logged_by_name", "created_at"]
        read_only_fields = ["cost", "created_at"]


class ShiftSerializer(serializers.ModelSerializer):
    staff_name = serializers.SerializerMethodField()
    staff_role = serializers.CharField(source="staff.role", read_only=True)

    class Meta:
        model = m.Shift
        fields = ["id", "staff", "staff_name", "staff_role", "date", "start", "end"]

    def get_staff_name(self, shift):
        return shift.staff.get_full_name() or shift.staff.username

    def validate(self, data):
        def current(field):
            return data.get(field, getattr(self.instance, field, None))

        if current("end") <= current("start"):
            raise serializers.ValidationError({"end": "The shift must end after it starts."})
        if not current("staff").is_active:
            raise serializers.ValidationError({"staff": "This account is deactivated."})
        clash = m.Shift.objects.filter(
            staff=current("staff"), date=current("date"),
            start__lt=current("end"), end__gt=current("start"),
        ).exclude(pk=getattr(self.instance, "pk", None))
        if clash.exists():
            raise serializers.ValidationError("This person already has a shift during that time.")
        return data
