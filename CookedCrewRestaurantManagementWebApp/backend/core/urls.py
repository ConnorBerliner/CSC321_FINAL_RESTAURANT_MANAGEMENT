from django.urls import path
from rest_framework.routers import DefaultRouter

from .views import auth, floor, inventory, management, menu, orders

router = DefaultRouter()
router.register("staff", auth.StaffViewSet, basename="staff")
router.register("categories", menu.CategoryViewSet)
router.register("menu", menu.MenuViewSet)
router.register("tables", floor.TableViewSet)
router.register("reservations", floor.ReservationViewSet, basename="reservation")
router.register("waitlist", floor.WaitlistViewSet)
router.register("orders", orders.OrderViewSet, basename="order")
router.register("suppliers", inventory.SupplierViewSet)
router.register("ingredients", inventory.IngredientViewSet)
router.register("purchase-orders", inventory.PurchaseOrderViewSet)
router.register("waste", inventory.WasteViewSet)
router.register("shifts", management.ShiftViewSet, basename="shift")

urlpatterns = [
    path("auth/session/", auth.SessionView.as_view()),
    path("auth/login/", auth.LoginView.as_view()),
    path("auth/logout/", auth.LogoutView.as_view()),
    path("kitchen/", orders.KitchenView.as_view()),
    path("dashboard/", management.DashboardView.as_view()),
    *router.urls,
]
