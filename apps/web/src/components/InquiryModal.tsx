import { useState } from "react";
import { api } from "../api";

export function InquiryModal({ lotId, lotNumber, canReserve, onClose }: { lotId: number; lotNumber: string; canReserve: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ type: canReserve ? "reservation" : "inquiry", name: "", email: "", phone: "", message: "" });
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("sending");
    setError("");
    try {
      await api("/api/inquiries", { method: "POST", json: { ...form, lotId } });
      setState("done");
    } catch (err: any) {
      setError(err.message);
      setState("idle");
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal card formgrid small-modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <button type="button" className="close" aria-label="Close" onClick={onClose}>×</button>
        {state === "done" ? (
          <>
            <h3>Thank you</h3>
            <p className="full">Your {form.type === "reservation" ? "reservation request" : "inquiry"} for lot {lotNumber} was sent. Our staff will contact you.</p>
            <div className="row full end"><button type="button" onClick={onClose}>Close</button></div>
          </>
        ) : (
          <>
            <h3>Lot {lotNumber}</h3>
            {canReserve && (
              <div className="row full">
                <label className="inline"><input type="radio" checked={form.type === "reservation"} onChange={() => setForm({ ...form, type: "reservation" })} />Reserve this lot</label>
                <label className="inline"><input type="radio" checked={form.type === "inquiry"} onChange={() => setForm({ ...form, type: "inquiry" })} />Just ask a question</label>
              </div>
            )}
            <label className="full">Name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label>Email<input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label>Phone<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
            <label className="full">Message<textarea rows={3} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} /></label>
            {error && <p className="error full">{error}</p>}
            <div className="row full end">
              <button type="button" className="ghost" onClick={onClose}>Cancel</button>
              <button disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Send"}</button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
