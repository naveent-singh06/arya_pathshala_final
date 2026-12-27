import React from "react";
import { Navigate } from "react-router-dom";

const loadingStyle = { minHeight: "100vh", display: "grid", placeItems: "center", fontWeight: 700, letterSpacing: "0.1em" };

/** Everyone lands on the new homepage; verified admins can open Content Manager separately. */
export default function SignedInRedirect({ adminChecked }) {
  if (!adminChecked) return <div style={loadingStyle}>ARYA PATHSHALA</div>;
  return <Navigate to="/" replace />;
}
