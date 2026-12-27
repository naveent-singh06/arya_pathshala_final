import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

jest.mock("lucide-react", () => new Proxy({ __esModule: true }, { get: (t, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("../components/learn/LearnContext", () => ({
  useLearn: () => ({ user: { displayName: "Asha" }, state: { enrolled: [], progress: {}, results: {}, activity: [] } }),
}));
jest.mock("../pages/hub/DashboardLearning", () => () => null);
jest.mock("../components/learn/ContinueCard", () => () => null);
jest.mock("../components/learn/RecentActivity", () => () => null);
jest.mock("../components/learn/BrandBackground", () => ({ LogoWatermark: () => null }));
jest.mock("../data/continueLearning", () => ({ featuredCourse: () => null }));
jest.mock("../components/Login/firebase", () => ({ auth: null }));
jest.mock("react-firebase-hooks/auth", () => ({ useAuthState: () => [null] }));

const Dashboard = require("../pages/Dashboard").default;
const DashboardAdmin = require("../components/DashboardAdmin/DashboardAdmin").default;
const wrap = (C) => render(<MemoryRouter><C /></MemoryRouter>);

test("the removed Face recognition tool has no card or link on either dashboard", () => {
  for (const C of [Dashboard, DashboardAdmin]) {
    const r = wrap(C);
    expect(r.container.querySelector('a[href="/facerecog"]')).toBeNull();
    expect(screen.queryByText(/face recognition/i)).toBeNull();
    r.unmount();
  }
});

test("the other student tools are still listed", () => {
  const r = wrap(Dashboard);
  for (const href of ["/personalattendance", "/planner", "/schedule"]) expect(r.container.querySelector(`a[href="${href}"]`)).not.toBeNull();
});

test("the admin dashboard keeps its other cards", () => {
  const r = wrap(DashboardAdmin);
  for (const href of ["/attendance", "/assistant"]) expect(r.container.querySelector(`a[href="${href}"]`)).not.toBeNull();
});

test("the admin Attendance card no longer promises a live attendance record", () => {
  const r = wrap(DashboardAdmin);
  const card = r.container.querySelector('a[href="/attendance"]');
  expect(card.textContent).toMatch(/coming soon/i);
  expect(card.textContent).not.toMatch(/real-time|secure/i);
});

test("the Class List link is gone; Student Management is a non-link Coming Soon card with no student data", () => {
  wrap(DashboardAdmin);
  expect(screen.queryByRole("link", { name: /class list/i })).toBeNull();
  expect(screen.queryByRole("link", { name: /student management/i })).toBeNull();
  const card = screen.getByTestId("student-management-card");
  expect(card).toHaveTextContent(/student management/i);
  expect(card).toHaveTextContent(/coming soon/i);
});
