import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../app/AuthContext";

type AuthMode = "sign-in" | "bootstrap" | "invite" | "reset";

function initialMode(): AuthMode {
  const query = new URLSearchParams(window.location.search);
  if (query.has("invite")) return "invite";
  if (query.has("reset")) return "reset";
  return "sign-in";
}

export default function AuthScreen() {
  const { signIn, bootstrap, acceptInvitation, resetPassword, error } = useAuth();
  const query = new URLSearchParams(window.location.search);
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [oneTimeToken] = useState(() => query.get("invite") ?? query.get("reset") ?? "");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (oneTimeToken) window.history.replaceState({}, "", window.location.pathname);
  }, [oneTimeToken]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFormError(null);
    setNotice("");
    try {
      if (mode === "sign-in") {
        await signIn(email, password, mfaCode || undefined);
      } else if (mode === "bootstrap") {
        await bootstrap({ displayName, email, password, setupToken, workspaceName });
      } else if (mode === "invite") {
        if (!oneTimeToken) throw new Error("Invitation link is missing its one-time token");
        await acceptInvitation({ token: oneTimeToken, password, displayName });
      } else {
        if (!oneTimeToken) throw new Error("Password-reset link is missing its one-time token");
        await resetPassword(oneTimeToken, password);
        setMode("sign-in");
        setPassword("");
        setNotice("Password updated. Sign in with your new password.");
      }
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : "The request could not be completed");
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "invite"
    ? "Join your workspace"
    : mode === "reset"
      ? "Set a new password"
      : mode === "bootstrap"
        ? "Create your owner account"
        : "Welcome back";

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-brand" aria-hidden="true"><span className="brand-mark"><span /></span><strong>payday<span>.</span></strong></div>
        <p className="eyebrow">SECURE WORKSPACE ACCESS</p>
        <h1 id="auth-title">{title}</h1>
        <p className="auth-intro">
          {mode === "invite"
            ? "Create your account or verify your existing account to accept this one-time invitation."
            : mode === "reset"
              ? "Choose a new password. The reset link can only be used once."
              : mode === "bootstrap"
                ? "Initial setup is invite-only. Keep your bootstrap token private and use it only once."
                : "Sign in to your payroll and expense workspace."}
        </p>
        {(formError || error) && <p className="notice-error" role="alert">{formError ?? error}</p>}
        {notice && <p className="notice-success" role="status">{notice}</p>}
        <form className="auth-form" onSubmit={submit}>
          {mode === "bootstrap" && (
            <>
              <label>Workspace name<input autoComplete="organization" required maxLength={120} value={workspaceName} onChange={event => setWorkspaceName(event.target.value)} /></label>
              <label>Owner name<input autoComplete="name" required maxLength={120} value={displayName} onChange={event => setDisplayName(event.target.value)} /></label>
            </>
          )}
          {mode === "invite" && (
            <label>Your name<input autoComplete="name" required maxLength={120} value={displayName} onChange={event => setDisplayName(event.target.value)} /></label>
          )}
          {(mode === "sign-in" || mode === "bootstrap") && (
            <label>Email address<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></label>
          )}
          {mode === "bootstrap" && (
            <label>One-time setup token<input type="password" autoComplete="off" required value={setupToken} onChange={event => setSetupToken(event.target.value)} /></label>
          )}
          <label>
            {mode === "reset" ? "New password" : "Password"}
            <input
              type="password"
              autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
              required
              minLength={mode === "sign-in" ? 1 : 12}
              maxLength={128}
              value={password}
              onChange={event => setPassword(event.target.value)}
            />
            {mode !== "sign-in" && <small>Use at least 12 characters.</small>}
          </label>
          {mode === "sign-in" && (
            <label>Authenticator code <span>(if MFA is enabled)</span>
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                value={mfaCode}
                onChange={event => setMfaCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
              />
            </label>
          )}
          <button type="submit" className="primary-button auth-submit" disabled={busy}>
            {busy ? "Please wait…" : mode === "sign-in" ? "Sign in" : mode === "bootstrap" ? "Create workspace" : mode === "invite" ? "Accept invitation" : "Update password"}
          </button>
        </form>
        {mode === "sign-in" && <div className="auth-links"><button type="button" onClick={() => setMode("bootstrap")}>Initial owner setup</button></div>}
        {(mode === "bootstrap" || mode === "sign-in") && (
          <p className="auth-footnote">Accounts are invite-only. Contact a workspace administrator for access or a reset link.</p>
        )}
      </section>
    </main>
  );
}
