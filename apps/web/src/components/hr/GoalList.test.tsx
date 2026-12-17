import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { GoalList } from "./ReviewParts";

afterEach(cleanup);

const people = [{ id: "e1", name: "Ama" }];

describe("GoalList", () => {
  it("puts Add a goal in the header beside the title and count, not below the divider", () => {
    const { container } = render(<GoalList goals={[]} people={people} />);
    const header = container.querySelector("section")!.firstElementChild as HTMLElement;
    expect(header.textContent).toContain("Goals");
    expect(header.contains(screen.getByRole("button", { name: /add a goal/i }))).toBe(true);
  });

  it("shows no add button to someone who may not set goals", () => {
    render(<GoalList goals={[]} people={[]} />);
    expect(screen.queryByRole("button", { name: /add a goal/i })).toBeNull();
    expect(screen.getByText("No goals yet.")).toBeTruthy();
  });

  it("keeps the button in the heading row inside a person's record", () => {
    const { container } = render(<GoalList frame="inline" goals={[]} people={people} />);
    const row = screen.getByText("Goals").parentElement as HTMLElement;
    expect(row.contains(screen.getByRole("button", { name: /add a goal/i }))).toBe(true);
    expect(container.querySelector("section")).toBeNull();
  });
});
