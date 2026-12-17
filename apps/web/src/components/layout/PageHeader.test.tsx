import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PageHeader } from "./PageShell";

describe("PageHeader layout laws", () => {
  it("keeps header row wrappable and never locks actions with shrink-0 so title cannot be crushed or overlapped", () => {
    const { container } = render(
      <PageHeader
        title="Gileara Technologies Limited"
        subtitle="Sunday 13 December · A service of Gileara Technologies Limited"
        actions={
          <>
            <button type="button">More</button>
            <button type="button">New expenditure</button>
          </>
        }
      />,
    );

    const header = container.querySelector("header");
    expect(header).toBeTruthy();

    const frame = header!.firstElementChild as HTMLElement;
    expect(frame.className).toContain("max-w-[1600px]");

    const row = frame.firstElementChild as HTMLElement;
    expect(row.className).toContain("flex-wrap");

    const title = screen.getByRole("heading", { level: 1, name: "Gileara Technologies Limited" });
    const titleBlock = title.closest(".min-w-\\[200px\\]");
    expect(titleBlock).toBeTruthy();

    const actionsContainer = screen.getByRole("button", { name: "New expenditure" }).parentElement!;
    expect(actionsContainer.className).toContain("flex-wrap");
    expect(actionsContainer.className).not.toContain("shrink-0");
  });
});
