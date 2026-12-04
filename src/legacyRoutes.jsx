import React from "react";
import { Route } from "react-router-dom";
import RequireRole from "./components/Login/RequireRole";
import FaceRecog from "./components/Dashboard/FaceRecog/FaceRecog";
import PersonalAttendance from "./components/Dashboard/PersonalAttendance/PersonalAttendance";
import Attendance from "./components/DashboardAdmin/Attendance/Attendance";
import StudRegister from "./components/Dashboard/StudRegister/StudRegister";
import Planner from "./components/Dashboard/Planner/Planner";
import Schedule from "./components/Dashboard/Schedule/Schedule";
import Assistant from "./components/DashboardAdmin/Assistant/Assistant";
import List from "./components/DashboardAdmin/List/List";

// Legacy tools and who may open them. Admin = the signed `admin` claim. Student = any signed-in account.
// Every route goes through RequireRole, so none of these components is mounted before the checks pass.
export const LEGACY_ROUTES = [
  { path: "/facerecog", role: "admin", page: "Face recognition", Component: FaceRecog },
  { path: "/attendance", role: "admin", page: "Attendance", Component: Attendance },
  { path: "/studregister", role: "admin", page: "Student registration", Component: StudRegister },
  { path: "/list", role: "admin", page: "The student list", Component: List },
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
