import { useEffect, useRef, useState, type FormEvent } from "react";
import { Eye, LockKeyhole, LogIn, LogOut, ShieldCheck, X } from "lucide-react";
import { basicToken, checkAdminToken } from "./auth";

export function AdminAccess({
  isAdmin,
  onAuthenticated,
  onSignOut,
  dialogOpen,
  setDialogOpen,
}: {
  isAdmin: boolean;
  onAuthenticated: (token: string) => void;
  onSignOut: () => void;
  dialogOpen: boolean;
  setDialogOpen: (open: boolean) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (dialogOpen && !dialog.open) dialog.showModal();
    if (!dialogOpen && dialog.open) dialog.close();
  }, [dialogOpen]);

  const open = () => { setError(null); setUsername(""); setPassword(""); setDialogOpen(true); };
  const close = () => { setPassword(""); setError(null); setDialogOpen(false); };

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const user = username.trim();
    if (!user || !password) { setError("Enter both username and password."); return; }
    let tokenValue: string;
    try { tokenValue = basicToken(user, password); }
    catch { setError("Use printable ASCII credentials."); return; }
    setSubmitting(true); setError(null);
    try {
      if (!(await checkAdminToken(tokenValue))) {
        setError("Incorrect username or password."); return;
      }
      onAuthenticated(tokenValue); setUsername(""); setPassword(""); setDialogOpen(false);
    } finally { setSubmitting(false); }
  };

  return (
    <>
      <section className={"access-strip " + (isAdmin ? "admin" : "readonly")} aria-label="Dashboard access">
        {isAdmin ? <ShieldCheck size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
        <div className="access-copy">
          <strong>{isAdmin ? "Admin mode" : "Public read-only view"}</strong>
          <span>{isAdmin ? "Privileged actions are enabled for this browser tab." : "Explore the live topology, metrics, history and diffs without signing in. Details, logs and changes require admin access."}</span>
        </div>
        {isAdmin ? (
          <button type="button" className="access-button" onClick={onSignOut}><LogOut size={14} aria-hidden="true" /> Sign out</button>
        ) : (
          <button type="button" className="access-button primary" onClick={open}><LogIn size={14} aria-hidden="true" /> Admin sign in</button>
        )}
      </section>
      <dialog ref={dialogRef} className="access-dialog" aria-labelledby="access-dialog-title" onCancel={(event) => { event.preventDefault(); close(); }} onClose={() => { if (dialogOpen) close(); }}>
        <form className="access-form" onSubmit={signIn}>
          <div className="access-dialog-head">
            <div className="access-dialog-title"><span className="access-dialog-icon"><LockKeyhole size={17} aria-hidden="true" /></span><div><p className="access-eyebrow">Restricted controls</p><h2 id="access-dialog-title">Admin sign in</h2></div></div>
            <button type="button" className="icon-button" aria-label="Close admin sign in" onClick={close}><X size={16} aria-hidden="true" /></button>
          </div>
          <p className="access-dialog-intro">Public viewing needs no account. Sign in only to inspect container details and logs, capture snapshots, pin a baseline or send a test alert. Credentials stay in this tab's session storage.</p>
          {error && <p className="access-error" role="alert">{error}</p>}
          <label className="access-field" htmlFor="infra-admin-username"><span>Username</span><input id="infra-admin-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(event) => { setUsername(event.target.value); setError(null); }} disabled={submitting} autoFocus /></label>
          <label className="access-field" htmlFor="infra-admin-password"><span>Password</span><input id="infra-admin-password" name="password" type="password" autoComplete="current-password" value={password} onChange={(event) => { setPassword(event.target.value); setError(null); }} disabled={submitting} /></label>
          <div className="access-dialog-actions"><button type="button" className="access-button" onClick={close}>Cancel</button><button type="submit" className="access-button primary" disabled={submitting}>{submitting ? "Checking…" : "Sign in"}</button></div>
        </form>
      </dialog>
    </>
  );
}
