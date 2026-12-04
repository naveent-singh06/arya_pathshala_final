import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";

// Every legacy page is replaced by a probe that records when it is MOUNTED. A mounted FaceRecog is what
// would request the camera feed, so "never mounted" is the thing to prove. (jest.mock factories may only
// use names that start with "mock".)
const mockMounted = [];
const mockProbe = (name) => function Probe() {
  mockMounted.push(name);
  return <div data-testid={`page-${name}`}>{name} page</div>;
};
jest.mock("../components/Dashboard/FaceRecog/FaceRecog", () => ({ __esModule: true, default: (p) => mockProbe("facerecog")(p) }));
jest.mock("../components/DashboardAdmin/Attendance/Attendance", () => ({ __esModule: true, default: (p) => mockProbe("attendance")(p) }));
jest.mock("../components/Dashboard/StudRegister/StudRegister", () => ({ __esModule: true, default: (p) => mockProbe("studregister")(p) }));
jest.mock("../components/DashboardAdmin/List/List", () => ({ __esModule: true, default: (p) => mockProbe("list")(p) }));
jest.mock("../components/DashboardAdmin/Assistant/Assistant", () => ({ __esModule: true, default: (p) => mockProbe("assistant")(p) }));
jest.mock("../components/Dashboard/PersonalAttendance/PersonalAttendance", () => ({ __esModule: true, default: (p) => mockProbe("personalattendance")(p) }));
jest.mock("../components/Dashboard/Planner/Planner", () => ({ __esModule: true, default: (p) => mockProbe("planner")(p) }));
jest.mock("../components/Dashboard/Schedule/Schedule", () => ({ __esModule: true, default: (p) => mockProbe("schedule")(p) }));
jest.mock("../components/ConfigNotice/ConfigNotice", () => ({ __esModule: true, default: ({ page }) => <div data-testid="config-notice">{page}</div> }));

const { legacyRoutes, LEGACY_ROUTES } = require("../legacyRoutes");

const ADMIN_ONLY = ["/facerecog", "/attendance", "/studregister", "/list", "/assistant"];
const SIGNED_IN = ["/personalattendance", "/planner", "/schedule"];
const student = { uid: "s1" };
const admin = { uid: "a1" };

function open(path, ctx) {
  mockMounted.length = 0;
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        {legacyRoutes({ configError: null, ...ctx })}
        <Route path="/login" element={<div data-testid="login">login</div>} />
        <Route path="/dashboard" element={<div data-testid="dashboard">dashboard</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

const signedOut = { user: null, adminChecked: true, isAdmin: false };
const asStudent = { user: student, adminChecked: true, isAdmin: false };
const asAdmin = { user: admin, adminChecked: true, isAdmin: true };

test("the route table lists exactly the expected legacy pages and roles", () => {
  expect(LEGACY_ROUTES.filter((r) => r.role === "admin").map((r) => r.path).sort()).toEqual([...ADMIN_ONLY].sort());
  expect(LEGACY_ROUTES.filter((r) => r.role === "student").map((r) => r.path).sort()).toEqual([...SIGNED_IN].sort());
});

describe.each([...ADMIN_ONLY, ...SIGNED_IN])("direct URL %s", (path) => {
  test("signed out: redirected to login and the page is never mounted", () => {
    open(path, signedOut);
    expect(screen.getByTestId("login")).toBeInTheDocument();
    expect(mockMounted).toEqual([]);
  });
  test("an admin can open it", () => {
    open(path, asAdmin);
    expect(mockMounted.length).toBeGreaterThan(0);
  });
});

describe.each(ADMIN_ONLY)("admin-only %s", (path) => {
  test("a signed-in student sees Access denied and the page is never mounted", () => {
    open(path, asStudent);
    expect(screen.getByRole("heading", { name: /access denied/i })).toBeInTheDocument();
    expect(mockMounted).toEqual([]);
  });
  test("while the admin check is still running nothing is mounted", () => {
    open(path, { user: admin, adminChecked: false, isAdmin: false });
    expect(screen.getByText("ARYA PATHSHALA")).toBeInTheDocument();
    expect(mockMounted).toEqual([]);
  });
  test("a stale or odd isAdmin value is not enough: only exactly true counts", () => {
    for (const isAdmin of [undefined, null, "true", 1, "admin", {}]) {
      const { unmount } = open(path, { user: admin, adminChecked: true, isAdmin });
      expect(mockMounted).toEqual([]);
      unmount();
    }
  });
  test("with Firebase not configured only a notice shows", () => {
    open(path, { user: null, adminChecked: true, isAdmin: false, configError: "missing" });
    expect(screen.getByTestId("config-notice")).toBeInTheDocument();
    expect(mockMounted).toEqual([]);
  });
});

describe.each(SIGNED_IN)("student tool %s", (path) => {
  test("any signed-in student can open it", () => {
    open(path, asStudent);
    expect(mockMounted).toHaveLength(1);
  });
});

test("the face-recognition page is the camera page: it is mounted for an admin only", () => {
  for (const [ctx, expected] of [[signedOut, 0], [asStudent, 0], [{ user: admin, adminChecked: false, isAdmin: false }, 0], [asAdmin, 1]]) {
    const { unmount } = open("/facerecog", ctx);
    expect(mockMounted.filter((n) => n === "facerecog")).toHaveLength(expected);
    unmount();
  }
});

test("the access-denied page does not name or describe the page that was refused", () => {
  open("/facerecog", asStudent);
  const text = document.body.textContent.toLowerCase();
  expect(text).not.toMatch(/face|camera|webcam|attendance|flask|localhost/);
});
