import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { Icon } from "./Icon";

// In-app replacements for confirm(), prompt() and status messages, styled like the rest of the app
// and usable from anywhere: `if (await confirmDialog({...}))`, `const v = await promptDialog({...})`, `toast("Saved")`.

interface ConfirmOpts { title: string; message?: string; confirmLabel?: string; danger?: boolean }
interface PromptOpts { title: string; label: string; defaultValue?: string; confirmLabel?: string; type?: "text" | "password"; minLength?: number; message?: string }
type Pending =
  | { kind: "confirm"; opts: ConfirmOpts; resolve: (v: boolean) => void }
  | { kind: "prompt"; opts: PromptOpts; resolve: (v: string | null) => void };
interface ToastAction { label: string; run: () => void }
interface Toast { id: number; text: string; tone: "ok" | "error"; action?: ToastAction }

const useDialogs = create<{ pending: Pending | null; toasts: Toast[] }>(() => ({ pending: null, toasts: [] }));

export const confirmDialog = (opts: ConfirmOpts) =>
  new Promise<boolean>((resolve) => useDialogs.setState({ pending: { kind: "confirm", opts, resolve } }));
export const promptDialog = (opts: PromptOpts) =>
  new Promise<string | null>((resolve) => useDialogs.setState({ pending: { kind: "prompt", opts, resolve } }));

let nextId = 1;
const dismiss = (id: number) => useDialogs.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
/** Short status message. Pass an action (for example Undo) to give the person a way back. */
export function toast(text: string, tone: "ok" | "error" = "ok", action?: ToastAction) {
  const id = nextId++;
  useDialogs.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone, action }] }));
  setTimeout(() => dismiss(id), tone === "error" ? 7000 : action ? 6000 : 3200);
}

/** Keeps Tab and Shift+Tab inside a container (dialogs and drawers). */
export function trapTab(e: React.KeyboardEvent, root: HTMLElement | null) {
  if (e.key !== "Tab" || !root) return;
  const items = Array.from(root.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex='-1'])")).filter((el) => el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

export function DialogHost() {
  const pending = useDialogs((s) => s.pending);
  const toasts = useDialogs((s) => s.toasts);
  const [value, setValue] = useState("");
  const [show, setShow] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLFormElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!pending) return;
    returnFocus.current = document.activeElement as HTMLElement;
    setValue(pending.kind === "prompt" ? pending.opts.defaultValue ?? "" : "");
    setShow(false);
    setTimeout(() => (pending.kind === "prompt" ? input.current?.select() : confirmBtn.current?.focus()), 0);
  }, [pending]);

  const close = (result: boolean) => {
    if (!pending) return;
    if (pending.kind === "confirm") pending.resolve(result);
    else pending.resolve(result ? value.trim() : null);
    useDialogs.setState({ pending: null });
    returnFocus.current?.focus?.();
  };

  const minLen = pending?.kind === "prompt" ? pending.opts.minLength ?? 1 : 0;
  const valid = pending?.kind !== "prompt" || value.trim().length >= minLen;
  const isPassword = pending?.kind === "prompt" && pending.opts.type === "password";

  return (
    <div className="adm-layer ax">
      {pending && (
        <div className="dlg-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close(false)}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(false); } trapTab(e, box.current); }}>
          <form
            ref={box}
            className="dlg"
            role={pending.kind === "confirm" && pending.opts.danger ? "alertdialog" : "dialog"}
            aria-modal="true"
            aria-labelledby="dialog-title"
            aria-describedby={pending.opts.message ? "dialog-msg" : undefined}
            onSubmit={(e) => { e.preventDefault(); if (valid) close(true); }}
          >
            {pending.kind === "confirm" && pending.opts.danger && <span className="dlg-icon" aria-hidden="true"><Icon name="alert" /></span>}
            <h2 id="dialog-title">{pending.opts.title}</h2>
            {pending.opts.message && <p id="dialog-msg" className="dlg-msg">{pending.opts.message}</p>}
            {pending.kind === "prompt" && (
              <div className="field">
                <label htmlFor="dialog-input">{pending.opts.label}</label>
                <div className="input-wrap">
                  <input id="dialog-input" ref={input} className="input" type={isPassword && !show ? "password" : "text"} value={value}
                    autoComplete={isPassword ? "new-password" : "off"} onChange={(e) => setValue(e.target.value)} />
                  {isPassword && <button type="button" className="input-btn" aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow(!show)}><Icon name={show ? "eye-off" : "eye"} /></button>}
                </div>
                {minLen > 1 && <span className="hint">At least {minLen} characters{value.length > 0 && value.trim().length < minLen ? `, ${minLen - value.trim().length} to go` : ""}.</span>}
              </div>
            )}
            <div className="dlg-foot">
              <button type="button" className="btn" onClick={() => close(false)}>Cancel</button>
              <button ref={confirmBtn} className={pending.kind === "confirm" && pending.opts.danger ? "btn danger" : "btn primary"} disabled={!valid}>
                {pending.opts.confirmLabel ?? (pending.kind === "confirm" ? "Confirm" : "Save")}
              </button>
            </div>
          </form>
        </div>
      )}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            <span className="toast-ico"><Icon name={t.tone === "ok" ? "check" : "alert"} /></span>
            <span className="toast-text">{t.text}</span>
            {t.action && <button className="toast-act" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button>}
            <button className="toast-x" aria-label="Dismiss" onClick={() => dismiss(t.id)}><Icon name="x" /></button>
          </div>
        ))}
      </div>
    </div>
  );
}
