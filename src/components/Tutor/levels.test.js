import { LEVELS, RETIRED_LEVELS, normalizeLevel } from "./constants";

test("only Auto, Class 9, Class 10 and NEET are offered", () => {
  expect(LEVELS.map((l) => l.value)).toEqual(["auto", "9", "10", "neet"]);
  expect(LEVELS.map((l) => l.label).join(" ")).not.toMatch(/JEE|11|12/);
});

test("old levels 11, 12 and jee map to auto; current levels are untouched", () => {
  expect(RETIRED_LEVELS).toEqual(["11", "12", "jee"]);
  for (const old of ["11", "12", "jee"]) expect(normalizeLevel(old)).toBe("auto");
  for (const ok of ["auto", "9", "10", "neet"]) expect(normalizeLevel(ok)).toBe(ok);
});
