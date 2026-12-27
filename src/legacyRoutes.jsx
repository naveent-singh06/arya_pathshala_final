import React from "react";
import { Route } from "react-router-dom";
import RequireRole from "./components/Login/RequireRole";
import PersonalAttendance from "./components/Dashboard/PersonalAttendance/PersonalAttendance";
import Attendance from "./components/DashboardAdmin/Attendance/Attendance";
import Planner from "./components/Dashboard/Planner/Planner";
import Schedule from "./components/Dashboard/Schedule/Schedule";
import Assistant from "./components/DashboardAdmin/Assistant/Assistant";

// Legacy tools and who may open them. Admin = the signed `admin` claim. Student = any signed-in account.
// Every route goes through RequireRole, so none of these components is mounted before the checks pass.
export const LEGACY_ROUTES = [
  { path: "/attendance", role: "admin", page: "Attendance", Component: Attendance },
  { path: "/assistant", role: "admin", page: "The grading assistant", Component: Assistant },
  { path: "/personalattendance", role: "student", page: "Personal attendance", Component: PersonalAttendance },
  { path: "/planner", role: "student", page: "The planner", Component: Planner },
  { path: "/schedule", role: "student", page: "The schedule", Component: Schedule },
];

/** Call as {legacyRoutes(ctx)} inside <Routes>. ctx = { user, adminChecked, isAdmin, configError }. */
export function legacyRoutes(ctx) {
  return LEGACY_ROUTES.map(({ path, role, page, Component }) => (
    <Route
      key={path}
      path={path}
      element={
        <RequireRole role={role} page={page} {...ctx}>
          <Component />
        </RequireRole>
      }
    />
  ));
}
