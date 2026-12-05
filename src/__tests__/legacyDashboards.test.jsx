import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

// Face Recognition entries are hidden unless the legacy tools are switched on at build time (default: off).
let mockFlag = false;
let mockIsAdmin = false;
jest.mock("lucide-react", () => new Proxy({ __esModule: true }, { get: (t, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("../legacyTools", () => ({ get SHOW_LEGACY_TOOLS() { return mockFlag; } }));
jest.mock("../UserContext", () => ({ useUser: () => ({ isAdmin: mockIsAdmin }) }));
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
const faceLink = (r) => r.container.querySelector('a[href="/facerecog"]');

afterEach(() => { mockFlag = false; mockIsAdmin = false; });

test("default: no Face recognition card for students and none on the admin dashboard", () => {
  const a = wrap(Dashboard);
  expect(faceLink(a)).toBeNull();
  expect(screen.queryByText(/face recognition/i)).toBeNull();
  a.unmount();
  mockIsAdmin = true; // even a verified admin sees nothing while the tools are switched off
  const b = wrap(Dashboard);
  expect(screen.queryByText(/face recognition/i)).toBeNull();
  b.unmount();
  const c = wrap(DashboardAdmin);
  expect(faceLink(c)).toBeNull();
  expect(screen.queryByText(/face recognition/i)).toBeNull();
});

test("default: the other student tools are still listed", () => {
  const r = wrap(Dashboard);
  for (const href of ["/personalattendance", "/planner", "/schedule"]) expect(r.container.querySelector(`a[href="${href}"]`)).not.toBeNull();
});

test("the admin dashboard keeps its other cards when Face Recognition is hidden", () => {
  const r = wrap(DashboardAdmin);
  for (const href of ["/attendance", "/assistant", "/list"]) expect(r.container.querySelector(`a[href="${href}"]`)).not.toBeNull();
});

test("switched on: students never see it, a verified admin does, and the admin dashboard shows its card", () => {
  mockFlag = true;
  const a = wrap(Dashboard);
  expect(screen.queryByText(/face recognition/i)).toBeNull();
  a.unmount();
  mockIsAdmin = true;
  const b = wrap(Dashboard);
  expect(screen.getByText(/face recognition/i)).toBeInTheDocument();
  b.unmount();
  const c = wrap(DashboardAdmin);
  expect(faceLink(c)).not.toBeNull();
});

describe("the build-time switch", () => {
  const read = (v) => {
    const old = process.env.REACT_APP_SHOW_LEGACY_TOOLS;
    if (v === undefined) delete process.env.REACT_APP_SHOW_LEGACY_TOOLS; else process.env.REACT_APP_SHOW_LEGACY_TOOLS = v;
    let out;
    jest.isolateModules(() => { out = jest.requireActual("../legacyTools").SHOW_LEGACY_TOOLS; });
    if (old === undefined) delete process.env.REACT_APP_SHOW_LEGACY_TOOLS; else process.env.REACT_APP_SHOW_LEGACY_TOOLS = old;
    return out;
  };
  test("off by default and for any value other than exactly 'true'", () => {
    for (const v of [undefined, "", "1", "TRUE", "yes", "false", " true"]) expect(read(v)).toBe(false);
  });
  test("on only for exactly 'true'", () => {
    expect(read("true")).toBe(true);
  });
});
