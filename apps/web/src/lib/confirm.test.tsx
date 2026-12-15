import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { askConfirm, ConfirmHost } from "./confirm";

afterEach(cleanup);

describe("askConfirm", () => {
  it("answers true on the confirm button, false on cancel and on Escape", async () => {
    render(<ConfirmHost />);

    let answer!: Promise<boolean>;
    act(() => { answer = askConfirm("Remove it?", { confirmLabel: "Remove", danger: true }); });
    expect(screen.getAllByText("Remove it?").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await answer).toBe(true);

    act(() => { answer = askConfirm("Remove it?"); });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await answer).toBe(false);

    act(() => { answer = askConfirm("Remove it?"); });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(await answer).toBe(false);
  });
});
