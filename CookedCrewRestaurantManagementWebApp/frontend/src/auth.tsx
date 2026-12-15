import { createContext, useContext, useState, type FormEvent } from "react";
import { api } from "./api";
import type { User } from "./types";

export const UserContext = createContext<User>(null!);
export const useUser = () => useContext(UserContext);

export function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("auth/session/");
      const { user } = await api<{ user: User }>("auth/login/", "POST", { username, password });
      onLogin(user);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <form onSubmit={submit} className="card stack">
        <div>
          <h1>Cooked Crew</h1>
          <p className="muted">Sign in to your restaurant.</p>
        </div>
        <label>
          <span>Username</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username"
            required autoFocus maxLength={150} />
        </label>
        <label>
          <span>Password</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password" required maxLength={128} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </main>
  );
}
