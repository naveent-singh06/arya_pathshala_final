import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";

jest.mock("lucide-react", () => new Proxy({ __esModule: true }, { get: (t, k) => (k === "__esModule" ? true : () => null) }));
const mockActions = { visit: jest.fn(), markDone: jest.fn(), unmarkDone: jest.fn() };
jest.mock("../../components/learn/LearnContext", () => ({
  useLearn: () => ({ state: { done: [], progress: {}, results: {}, enrolled: [] }, actions: mockActions }),
}));

const LecturePlayer = require("../LecturePlayer").default;
const { COURSES, courseLectures, lecturePath } = require("../../data/courses");

function openFirstLecture() {
  const course = COURSES[0];
  const first = courseLectures(course)[0];
  return { first, ...render(
    <MemoryRouter initialEntries={[lecturePath(course.id, first.id)]}>
      <Routes><Route path="/course/:courseId/lecture/:lectureId" element={<LecturePlayer />} /></Routes>
    </MemoryRouter>,
  ) };
}

test("the sample lecture says progress is not saved and points to the Study Hub", () => {
  openFirstLecture();
  const note = screen.getByRole("note");
  expect(note.textContent).toMatch(/sample lecture/i);
  expect(note.textContent).toMatch(/not saved/i);
  expect(note.textContent).toMatch(/lecture watch progress is available through the study hub/i);
  expect(screen.getByRole("link", { name: /study hub/i })).toHaveAttribute("href", "/hub");
});

test("the sample experience is unchanged: notes, DPP, navigation and completion button are still there", () => {
  openFirstLecture();
  expect(screen.getByRole("region", { name: /notes and pdf/i })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /mark as completed/i })).toBeInTheDocument();
  expect(screen.getByRole("navigation", { name: /breadcrumb/i })).toBeInTheDocument();
  expect(screen.getByText(/demo placeholder/i)).toBeInTheDocument();
});
