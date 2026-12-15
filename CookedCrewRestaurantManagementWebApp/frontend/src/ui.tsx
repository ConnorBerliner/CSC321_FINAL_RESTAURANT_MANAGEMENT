import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type FormEvent, type ReactNode,
} from "react";
import { api } from "./api";

export const money = (v: string | number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(v));
export const qty = (v: string | number) => Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 });
export const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export const day = (ymd: string) => {
  const date = new Date(`${ymd}T00:00`);
  return date.toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
};
export const ymd = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/* ---------- toasts ---------- */
type Toast = { id: number; text: string; bad: boolean };
const ToastContext = createContext<(text: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const push = useCallback((text: string, bad = false) => {
    const id = ++next.current;
    setToasts((all) => [...all.slice(-2), { id, text, bad }]);
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), bad ? 7000 : 3500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.bad ? "bad" : ""}`}>{t.text}</div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useAction(after?: () => unknown) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = async (work: () => Promise<unknown>, success?: string) => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    try {
      await work();
      if (success) toast(success);
      return true;
    } catch (error) {
      toast((error as Error).message, true);
      return false;
    } finally {
      await after?.();
      lock.current = false;
      setBusy(false);
    }
  };
  return { run, busy };
}

/* ---------- data loading ---------- */
export function useData<T>(path: string | null, pollMs = 0) {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: string }>({ path });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (path === null) return;
    const request = ++latest.current; 
    try {
      const data = await api<T>(path);
      if (request === latest.current) setState({ path, data });
    } catch (error) {
      if (request === latest.current) {
        setState((s) => ({ path, data: s.path === path ? s.data : undefined, error: (error as Error).message }));
      }
    }
  }, [path]);
  useEffect(() => {
    reload();
    if (!pollMs) return;
    const timer = setInterval(reload, pollMs);
    return () => clearInterval(timer);
  }, [reload, pollMs]);
  const current = state.path === path ? state : { data: undefined, error: undefined };
  return { data: current.data, error: current.error, reload };
}

export function Loading({ error, retry }: { error?: string; retry?: () => void }) {
  if (error) {
    return (
      <div className="empty" role="alert">
        <p>{error}</p>
        {retry && <button onClick={retry}>Try again</button>}
      </div>
    );
  }
  return (
    <div className="empty" role="status">
      <span className="spinner" aria-hidden="true" /> Loading…
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  useEffect(() => { document.title = `${title} — Cooked Crew`; }, [title]);
  return (
    <>
      <header className="page-head">
        <h1>{title}</h1>
        <div className="row">{actions}</div>
      </header>
      {children}
    </>
  );
}

export const Badge = ({ tone, children }: { tone: string; children: ReactNode }) => (
  <span className={`badge ${tone}`}>{children}</span>
);

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={(e) => e.target === ref.current && onClose()}>
      <header className="page-head">
        <h2 id={id}>{title}</h2>
        <button type="button" className="ghost" onClick={onClose} aria-label="Close dialog">✕</button>
      </header>
      {children}
    </dialog>
  );
}

export interface Field {
  name: string; label: string; type?: string; value?: string | number; required?: boolean;
  min?: string | number; max?: string | number; step?: string; hint?: string;
  options?: { value: string | number; label: string }[];
}

export function FormModal({ title, fields, submit, onClose, onSaved, label = "Save", success = "Saved." }: {
  title: string; fields: Field[]; onClose: () => void; onSaved?: () => unknown;
  submit: (values: Record<string, string>) => Promise<unknown>; label?: string; success?: string;
}) {
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.name, String(f.value ?? "")])));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await submit(values);
      toast(success);
      await onSaved?.();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={onSubmit} className="stack">
        {fields.map((f) => {
          const common = {
            id: `f-${f.name}`, value: values[f.name], required: f.required,
            onChange: (e: { target: { value: string } }) => setValues({ ...values, [f.name]: e.target.value }),
          };
          return (
            <div key={f.name} className="field">
              <label htmlFor={common.id}>
                {f.label}{f.required && <span aria-hidden="true"> *</span>}
              </label>
              {f.options ? (
                <select {...common} aria-describedby={f.hint ? `${common.id}-hint` : undefined}>
                  <option value="">{f.required ? "Choose…" : "None"}</option>
                  {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : (
                <input {...common} type={f.type ?? "text"} min={f.min} max={f.max}
                  aria-describedby={f.hint ? `${common.id}-hint` : undefined}
                  step={f.step ?? (f.type === "number" ? "any" : undefined)} />
              )}
              {f.hint && <small id={`${common.id}-hint`}>{f.hint}</small>}
            </div>
          );
        })}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row end">
          <button type="button" className="ghost" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy ? "Saving…" : label}</button>
        </div>
      </form>
    </Modal>
  );
}
