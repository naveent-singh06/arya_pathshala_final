import { renderHook, act } from "@testing-library/react";

jest.mock("../Login/firebase", () => ({ db: {} }));
const mockStore = {
  subscribeChats: jest.fn(),
  subscribeMessages: jest.fn(() => () => {}),
  updateChatSettings: jest.fn(() => Promise.resolve()),
  createChat: jest.fn(),
  addMessage: jest.fn(),
};
jest.mock("./chatStore", () => mockStore);
jest.mock("./tutorApi", () => ({ streamTutorReply: jest.fn() }));

const useTutor = require("./useTutor").default;

const chat = (id, classLevel) => ({ id, title: id, subject: "physics", classLevel, language: "hinglish", preview: "", searchText: "" });

beforeEach(() => {
  window.localStorage.clear();
  Object.values(mockStore).forEach((f) => f.mockClear());
  mockStore.subscribeChats.mockImplementation((db, uid, onData) => {
    onData([chat("old11", "11"), chat("old12", "12"), chat("oldjee", "jee"), chat("cur", "neet")]);
    return () => {};
  });
});

test("opening an old chat shows Auto-detect, keeps the other settings, and writes nothing to Firestore", () => {
  const { result } = renderHook(() => useTutor({ uid: "u1" }));
  for (const id of ["old11", "old12", "oldjee"]) {
    // eslint-disable-next-line testing-library/no-unnecessary-act
    act(() => result.current.selectChat(id));
    expect(result.current.settings).toEqual({ subject: "physics", classLevel: "auto", language: "hinglish" });
  }
  expect(mockStore.updateChatSettings).not.toHaveBeenCalled();
  expect(mockStore.createChat).not.toHaveBeenCalled();
});

test("a current level is shown as saved", () => {
  const { result } = renderHook(() => useTutor({ uid: "u1" }));
  // eslint-disable-next-line testing-library/no-unnecessary-act
  act(() => result.current.selectChat("cur"));
  expect(result.current.settings.classLevel).toBe("neet");
});

test("an old level left in this browser's saved settings falls back to auto", () => {
  window.localStorage.setItem("arya.tutor.settings", JSON.stringify({ subject: "physics", classLevel: "jee", language: "auto" }));
  const { result } = renderHook(() => useTutor({ uid: "u1" }));
  expect(result.current.settings.classLevel).toBe("auto");
});
