import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useUser } from "../auth";
import type { Category, Ingredient, MenuItem, Recipe } from "../types";
import { Badge, Empty, FormModal, Loading, Modal, money, Page, qty, useAction, useData, useToast } from "../ui";

export default function Menu() {
  const { role } = useUser();
  const manager = role === "manager";
  const menu = useData<MenuItem[]>("menu/", 20000);
  const categories = useData<Category[]>("categories/");
  const { run, busy } = useAction(menu.reload);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [editing, setEditing] = useState<MenuItem | "new" | null>(null);
  const [recipe, setRecipe] = useState<MenuItem | null>(null);
  const [addingCategory, setAddingCategory] = useState(false);

  const shown = (menu.data ?? []).filter((d) =>
    d.name.toLowerCase().includes(search.toLowerCase()) && (!category || String(d.category) === category));

  return (
    <Page title="Menu" actions={manager && <>
      <button onClick={() => setAddingCategory(true)}>Add category</button>
      <button className="primary" onClick={() => setEditing("new")}>Add dish</button>
    </>}>
      <div className="row filters">
        <input type="search" aria-label="Search dishes" placeholder="Search dishes" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {!menu.data ? <Loading error={menu.error} retry={menu.reload} /> : shown.length === 0 ? (
        <Empty>{menu.data.length ? "No dishes match your search." : "The menu is empty."}</Empty>
      ) : (
        <ul className="grid">
          {shown.map((d) => (
            <li key={d.id} className="card">
              <div className="split"><h2>{d.name}</h2><strong>{money(d.price)}</strong></div>
              <p className="muted">{d.category_name}{d.description && ` · ${d.description}`}</p>
              <div className="row">
                <Badge tone={d.sold_out ? "void" : "ready"}>{d.sold_out ? "sold out" : "available"}</Badge>
                {d.portions_left !== null && <span className="muted">{d.portions_left} portions in stock</span>}
              </div>
              {d.modifiers.length > 0 && <p className="muted">Options: {d.modifiers.map((m) => m.name).join(", ")}</p>}
              <div className="row">
                {(manager || role === "kitchen") && <>
                  <button disabled={busy} onClick={() => run(
                    () => api(`menu/${d.id}/availability/`, "POST", { is_available: !d.is_available }), "Availability updated.")}>
                    {d.is_available ? "Mark unavailable" : "Mark available"}
                  </button>
                  <button onClick={() => setRecipe(d)}>Recipe</button>
                </>}
                {manager && <>
                  <button className="ghost" onClick={() => setEditing(d)}>Edit</button>
                  <button className="ghost danger" disabled={busy} onClick={() =>
                    confirm(`Remove ${d.name} from the menu? Past bills are kept.`) &&
                    run(() => api(`menu/${d.id}/`, "DELETE"), "Dish removed.")
                  }>Remove</button>
                </>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {addingCategory && (
        <FormModal title="Add category" fields={[{ name: "name", label: "Name", required: true }]}
          submit={(v) => api("categories/", "POST", v)} onSaved={categories.reload} onClose={() => setAddingCategory(false)} />
      )}
      {editing && (
        <FormModal
          title={editing === "new" ? "Add dish" : `Edit ${editing.name}`}
          fields={[
            { name: "name", label: "Name", required: true, value: editing === "new" ? "" : editing.name },
            { name: "category", label: "Category", required: true, value: editing === "new" ? "" : editing.category,
              options: (categories.data ?? []).map((c) => ({ value: c.id, label: c.name })) },
            { name: "price", label: "Price", type: "number", min: 0, step: "0.01", required: true, value: editing === "new" ? "" : editing.price },
            { name: "description", label: "Description", value: editing === "new" ? "" : editing.description },
            { name: "modifiers", label: "Modifiers", hint: "Comma-separated, with an optional extra price. Example: Extra cheese:2, No onion",
              value: editing === "new" ? "" : editing.modifiers.map((m) => Number(m.price_delta) ? `${m.name}:${m.price_delta}` : m.name).join(", ") },
          ]}
          submit={(v) => {
            const modifiers = v.modifiers.split(",").map((s) => s.trim()).filter(Boolean).map((s) => {
              const [name, price] = s.split(":");
              return { name: name.trim(), price_delta: price?.trim() || "0" };
            });
            const body = { ...v, modifiers };
            return editing === "new" ? api("menu/", "POST", body) : api(`menu/${editing.id}/`, "PATCH", body);
          }}
          onSaved={menu.reload} onClose={() => setEditing(null)}
        />
      )}
      {recipe && <RecipeDialog dish={recipe} readOnly={!manager} onSaved={menu.reload} onClose={() => setRecipe(null)} />}
    </Page>
  );
}

function RecipeDialog({ dish, readOnly, onSaved, onClose }: {
  dish: MenuItem; readOnly: boolean; onSaved: () => unknown; onClose: () => void;
}) {
  const recipe = useData<Recipe>(`menu/${dish.id}/recipe/`);
  const ingredients = useData<Ingredient[]>("ingredients/");
  return (
    <Modal title={`Recipe: ${dish.name}`} onClose={onClose}>
      {!recipe.data || !ingredients.data ? <Loading error={recipe.error ?? ingredients.error} /> :
        <RecipeForm key={dish.id} dish={dish} recipe={recipe.data} ingredients={ingredients.data}
          readOnly={readOnly} done={async () => { await onSaved(); onClose(); }} />}
    </Modal>
  );
}

function RecipeForm({ dish, recipe, ingredients, readOnly, done }: {
  dish: MenuItem; recipe: Recipe; ingredients: Ingredient[]; readOnly: boolean; done: () => void;
}) {
  const [lines, setLines] = useState(recipe.lines.map((l) => ({ ingredient: String(l.ingredient), quantity: l.quantity })));
  const [error, setError] = useState("");
  const toast = useToast();
  const find = (id: string) => ingredients.find((i) => String(i.id) === id);
  const cost = lines.reduce((sum, l) => sum + Number(l.quantity || 0) * Number(find(l.ingredient)?.cost_per_unit ?? 0), 0);

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      await api(`menu/${dish.id}/recipe/`, "PUT", { lines });
      toast("Recipe saved.");
      done();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const change = (n: number, patch: object) => setLines(lines.map((l, i) => (i === n ? { ...l, ...patch } : l)));

  return (
    <form className="stack" onSubmit={save}>
      {lines.length === 0 && <Empty>No ingredients yet, so stock is not tracked for this dish.</Empty>}
      {lines.map((l, n) => readOnly ? (
        <div key={n}>{qty(l.quantity)} {find(l.ingredient)?.unit} {find(l.ingredient)?.name}</div>
      ) : (
        <div className="row line" key={n}>
          <select aria-label="Ingredient" required value={l.ingredient} onChange={(e) => change(n, { ingredient: e.target.value })}>
            <option value="">Ingredient…</option>
            {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
          </select>
          <input aria-label="Quantity" type="number" min="0.01" step="0.01" required value={l.quantity}
            onChange={(e) => change(n, { quantity: e.target.value })} />
          <span className="muted">{find(l.ingredient)?.unit}</span>
          <button type="button" aria-label="Remove ingredient" onClick={() => setLines(lines.filter((_, i) => i !== n))}>✕</button>
        </div>
      ))}
      <p><strong>Cost per portion: {money(cost)}</strong>
        {Number(dish.price) > 0 && ` · food cost ${((cost / Number(dish.price)) * 100).toFixed(1)}% of ${money(dish.price)}`}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!readOnly && (
        <div className="row end">
          <button type="button" onClick={() => setLines([...lines, { ingredient: "", quantity: "" }])}>Add ingredient</button>
          <button className="primary">Save recipe</button>
        </div>
      )}
    </form>
  );
}
