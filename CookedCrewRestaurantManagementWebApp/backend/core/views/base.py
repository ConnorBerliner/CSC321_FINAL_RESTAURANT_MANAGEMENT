from django.db import transaction
from django.db.models import ProtectedError
from rest_framework import viewsets
from rest_framework.exceptions import ValidationError


class BaseViewSet(viewsets.ModelViewSet):
    """Makes every write atomic and turns blocked deletes into readable errors."""

    def create(self, request, *args, **kwargs):
        with transaction.atomic():
            return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        with transaction.atomic():
            return super().update(request, *args, **kwargs)

    def perform_destroy(self, instance):
        try:
            instance.delete()
        except ProtectedError:
            raise ValidationError("This is used by other records, so it cannot be deleted.")
