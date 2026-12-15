from rest_framework.permissions import SAFE_METHODS, BasePermission

from .models import Role


def roles(read=(), write=()):
    """Permission class: managers may do anything; others only what is listed."""

    class RolePermission(BasePermission):
        message = "Your role does not have access to this."

        def has_permission(self, request, view):
            user = request.user
            if not user or not user.is_authenticated:
                return False
            if user.role == Role.MANAGER:
                return True
            return user.role in (read if request.method in SAFE_METHODS else write)

    return RolePermission
