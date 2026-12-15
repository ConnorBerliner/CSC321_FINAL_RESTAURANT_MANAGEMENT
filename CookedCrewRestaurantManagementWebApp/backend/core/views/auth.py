from django.contrib.auth import authenticate, login, logout
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from ..models import User
from ..permissions import roles
from ..serializers import UserSerializer
from .base import BaseViewSet


def me(user):
    return {"id": user.id, "username": user.username,
            "name": user.get_full_name() or user.username, "role": user.role}


@method_decorator(ensure_csrf_cookie, name="dispatch")
class SessionView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        user = request.user
        return Response({"user": me(user) if user.is_authenticated else None})


@method_decorator(csrf_protect, name="dispatch")
class LoginView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"

    def post(self, request):
        username = str(request.data.get("username", ""))[:150]
        password = str(request.data.get("password", ""))[:128]
        user = authenticate(request, username=username, password=password)
        if user is None:
            return Response({"detail": "Wrong username or password."}, status=400)
        login(request, user)  # rotates the session key
        return Response({"user": me(user)})


class LogoutView(APIView):
    def post(self, request):
        logout(request)
        return Response(status=204)


class StaffViewSet(BaseViewSet):
    """Manager only. Accounts are deactivated rather than deleted, to keep history."""

    queryset = User.objects.order_by("username")
    serializer_class = UserSerializer
    permission_classes = [roles()]
    http_method_names = ["get", "post", "patch", "head", "options"]
