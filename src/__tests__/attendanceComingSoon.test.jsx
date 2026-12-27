import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const PersonalAttendance = require("../components/Dashboard/PersonalAttendance/PersonalAttendance").default;
const Attendance = require("../components/DashboardAdmin/Attendance/Attendance").default;
const wrap = (C) => render(<MemoryRouter><C /></MemoryRouter>);

describe.each([["student", PersonalAttendance], ["admin", Attendance]])("%s attendance page", (_n, C) => {
  test("shows only the honest coming-soon state", () => {
    wrap(C);
    expect(screen.getByRole("heading", { name: /attendance feature coming soon/i })).toBeInTheDocument();
    expect(screen.getByText(/no attendance data is available yet/i)).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull(); // a chart would render as a canvas/img
  });
  test("has no fake numbers, percentages or sample names/subjects", () => {
    const { container } = wrap(C);
    const text = container.textContent;
    expect(text).not.toMatch(/\d/);
    expect(text).not.toMatch(/LAPT|\bMS\b|DMA|CNS|\bCD\b|%/);
  });
  test("never presents watch progress as attendance or presence", () => {
    const { container } = wrap(C);
    expect(container.textContent).toMatch(/not (your )?attendance/i);
    expect(container.textContent).not.toMatch(/present|absent/i);
  });
  test("keeps its way back to the dashboard", () => {
    wrap(C);
    expect(screen.getByRole("button", { name: /dashboard/i })).toBeInTheDocument();
  });
});

test("the student page points to the Study Hub", () => {
  wrap(PersonalAttendance);
  expect(screen.getByRole("link", { name: /study hub/i })).toHaveAttribute("href", "/hub");
});
