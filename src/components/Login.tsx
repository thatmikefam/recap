import { useState } from "react";
import { api } from "../lib/api";

export function Login({ setupNeeded, onDone }: { setupNeeded: boolean; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.login(password);
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <div className="brand brand-lg">
          <span className="brand-dot" />
          Recap
        </div>
        {setupNeeded ? (
          <p className="muted">
            Set a password first: run <code>npx wrangler secret put APP_PASSWORD</code> in the project folder, then reload.
          </p>
        ) : (
          <>
            <label className="field">
              <span>Password</span>
              <input type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            {error && <p className="error-text">{error}</p>}
            <button className="btn btn-primary btn-block" disabled={busy || !password}>
              {busy ? "Signing in" : "Sign in"}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
