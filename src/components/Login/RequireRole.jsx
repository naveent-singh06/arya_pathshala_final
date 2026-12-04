import React from "react";
import { Link, Navigate } from "react-router-dom";
import ConfigNotice from "../ConfigNotice/ConfigNotice";

const centered = {
  minHeight: "100vh",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 12,
  padding: 24,
  textAlign: "center",
};

/** Shown to a signed-in person who may not open a page. It says nothing about what the page contains. */
export function AccessDenied() {
  return (
    <main style={centered} aria-labelledby="denied-title">
      <h1 id="denied-title" style={{ margin: 0 }}>Access denied</h1>
      <p style={{ margin: 0 }}>You do not have permission to open this page.</p>
      <Link to="/dashboard">Go to your dashboard</Link>
    </main>
  );
}

/**
 * Route guard. `children` is only rendered after every check passes, so a page that opens a camera (or talks to
 * a local backend) is never mounted for a signed-out visitor, a student, or while the role is still being checked.
 *
 *  - Firebase not configured  -> a configuration notice (nobody can be signed in)
 *  - signed out               -> redirect to /login
 *  - role "admin"             -> waits for the admin check, then needs isAdmin === true, otherwise AccessDenied
 *  - role "student"           -> any signed-in account
 *
 * `isAdmin` must come from the signed Firebase custom claim `admin: true` (App.js reads it with
 * getIdTokenResult). It is never taken from an email address, a stored profile field or a form choice.
 * This guard decides what the website shows; it is not a backend security boundary (see docs).
 */
export default function RequireRole({ role = "student", user, adminChecked, isAdmin, configError, page, children }) {
  if (configError) return <ConfigNotice page={page} />;
  if (!user) return <Navigate to="/login" replace />;
  if (role === "admin") {
    if (!adminChecked) return <div style={centered}>ARYA PATHSHALA</div>;
    if (isAdmin !== true) return <AccessDenied />;
  }
  return <>{children}</>;
}
