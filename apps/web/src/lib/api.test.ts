import { describe, expect, it } from "vitest";
import { pathFor } from "./api";

describe("pathFor", () => {
  it("fills in params safely and adds only the query values given", () => {
    expect(pathFor("/api/hr/people/:id/employment", { id: "AFH-26-0001" })).toBe("/api/hr/people/AFH-26-0001/employment");
    expect(pathFor("/api/hr/people/:id", { id: "a/b" })).toBe("/api/hr/people/a%2Fb");
    expect(pathFor("/api/hr/people", {}, { q: "ama mensah", unit: undefined })).toBe("/api/hr/people?q=ama+mensah");
  });
});
