export type Role = "manager" | "server" | "kitchen" | "host";
export interface User { id: number; username: string; name: string; role: Role }
export interface Staff {
  id: number; username: string; first_name: string; last_name: string; role: Role; is_active: boolean;
}
export interface Category { id: number; name: string }
export interface Modifier { id?: number; name: string; price_delta: string }
export interface MenuItem {
  id: number; name: string; description: string; category: number; category_name: string;
  price: string; is_available: boolean; modifiers: Modifier[];
  portions_left: number | null; sold_out: boolean;
}
export interface RecipeLine { ingredient: number; ingredient_name?: string; unit?: string; quantity: string }
export interface Recipe {
  lines: RecipeLine[]; cost: string; price: string; food_cost_percent: string | null;
}
export interface Table {
  id: number; number: number; seats: number; status: string;
  display_status: "open" | "occupied" | "cleaning" | "reserved";
  open_order: number | null;
  next_reservation: { name: string; starts_at: string; party_size: number } | null;
}
export interface Reservation {
  id: number; name: string; phone: string; party_size: number; table: number; table_number: number;
  starts_at: string; duration_minutes: number; notes: string;
  status: "booked" | "seated" | "completed" | "cancelled" | "no_show";
}
export interface Waiting {
  id: number; name: string; phone: string; party_size: number; quoted_minutes: number; created_at: string;
}
export interface OrderItem {
  id: number; menu_item: number; name: string; quantity: number; unit_price: string;
  modifiers: string; note: string; allergy: string; sent_at: string | null; paid_by: number | null;
  status: "draft" | "new" | "preparing" | "ready" | "served" | "void"; void_reason: string;
}
export interface Ticket extends OrderItem { table_number: number; order_id: number }
export interface Order {
  id: number; table: number; table_number: number; server_name: string;
  status: "open" | "paid" | "cancelled"; discount_percent: string; discount_reason: string;
  created_at: string; closed_at: string | null; items: OrderItem[];
  bill: Record<"subtotal" | "discount" | "tax" | "total" | "paid" | "balance", string>;
  payments: { id: number; amount: string; tip: string; method: string }[];
}
export interface Ingredient {
  id: number; name: string; unit: "g" | "ml" | "each"; reorder_level: string; par_level: string;
  cost_per_unit: string; supplier: number | null; supplier_name: string; on_hand: string;
  low: boolean; expiry: "ok" | "soon" | "expired";
  batches: { id: number; quantity: string; expires_on: string | null }[];
}
export interface Supplier { id: number; name: string; contact_name: string; email: string; phone: string }
export interface Suggestion {
  ingredient: number; name: string; unit: string; on_hand: string; suggested: string;
  supplier: number | null; supplier_name: string;
}
export interface PurchaseOrder {
  id: number; supplier: number; supplier_name: string; created_at: string;
  status: "draft" | "ordered" | "received" | "cancelled";
  lines: { id: number; ingredient_name: string; unit: string; quantity: string }[];
}
export interface Waste {
  id: number; ingredient_name: string; unit: string; quantity: string; reason: string; note: string;
  cost: string; logged_by_name: string; created_at: string;
}
export interface Shift {
  id: number; staff: number; staff_name: string; staff_role: Role; date: string; start: string; end: string;
}
export interface Dashboard {
  orders: number; revenue: string; tips: string; average_check: string; food_cost: string;
  food_cost_percent: string | null; waste_cost: string;
  daily: { date: string; revenue: string }[]; best_sellers: { name: string; count: number }[];
}
