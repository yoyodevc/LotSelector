import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import { Viewer } from "./Viewer";
import { Admin } from "./admin/Admin";
import { Landing } from "./landing/Landing";
import { ErrorBoundary } from "./ErrorBoundary";
import { DialogHost } from "./components/Dialogs";
import { Wordmark } from "./components/Icon";
import "./styles.css";

function NotFound() {
  return (
    <div className="center-screen" style={{ padding: 24, textAlign: "center" }}>
      <Wordmark name="Lot Selector" />
      <h2>This page does not exist</h2>
      <p className="muted">The link may be old or mistyped.</p>
      <Link to="/" className="btn-link">Go to the home page</Link>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/map" element={<Viewer />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
      <DialogHost />
    </ErrorBoundary>
  </React.StrictMode>,
);
