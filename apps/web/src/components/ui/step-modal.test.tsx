import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StepModal, type StepModalStep } from "./step-modal";

afterEach(() => {
  cleanup();
});

function makeSteps(overrides?: Partial<Record<number, Partial<StepModalStep>>>): StepModalStep[] {
  const base: StepModalStep[] = [
    {
      id: "details",
      title: "Details",
      subtitle: "Enter basic document details",
      content: <div>Step 1 content</div>,
    },
    {
      id: "lines",
      title: "Lines",
      subtitle: "Add line items",
      content: <div>Step 2 content</div>,
    },
    {
      id: "review",
      title: "Review",
      subtitle: "Confirm before posting",
      content: <div>Step 3 content</div>,
    },
  ];
  return base.map((step, i) => ({ ...step, ...(overrides?.[i] ?? {}) }));
}

describe("StepModal", () => {
  it("navigates forward with Continue, backward with Back and completed rail steps, and calls onFinish", async () => {
    const onOpenChange = vi.fn();
    const onFinish = vi.fn();

    render(
      <StepModal
        open
        onOpenChange={onOpenChange}
        title="New invoice"
        description="Create a customer invoice"
        steps={makeSteps()}
        onFinish={onFinish}
        finishLabel="Create invoice"
      />,
    );

    // Step 1 active
    expect(screen.getByText("Step 1 content")).toBeTruthy();
    expect(screen.getByText("Enter basic document details")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();

    // Advance to step 2
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByText("Step 2 content")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Back/ })).toBeTruthy();

    // Advance to step 3 (final step)
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByText("Step 3 content")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create invoice" })).toBeTruthy();

    // Go back to step 2 via Back button
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    expect(screen.getByText("Step 2 content")).toBeTruthy();

    // Jump directly to completed step 1 via step rail
    fireEvent.click(screen.getByRole("button", { name: /Details/ }));
    expect(screen.getByText("Step 1 content")).toBeTruthy();

    // Walk forward to final step and finish
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create invoice" }));

    await waitFor(() => {
      expect(onFinish).toHaveBeenCalledTimes(1);
    });
  });

  it("blocks Next and Finish when validate() returns an error and clears it when fixed", async () => {
    const onFinish = vi.fn();
    let step1Valid = false;
    let step3Valid = false;

    const steps = makeSteps({
      0: { validate: () => (step1Valid ? null : "Customer is required") },
      2: { validate: () => (step3Valid ? null : "Review confirmation required") },
    });

    render(
      <StepModal
        open
        onOpenChange={vi.fn()}
        title="New bill"
        steps={steps}
        onFinish={onFinish}
        finishLabel="Save bill"
      />,
    );

    // Step 1 blocked
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByRole("alert").textContent).toContain("Customer is required");
    expect(screen.getByText("Step 1 content")).toBeTruthy();

    // Pass step 1 validation
    step1Valid = true;
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Step 2 content")).toBeTruthy();

    // Advance to step 3 and fail final validation
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save bill" }));
    expect(screen.getByRole("alert").textContent).toContain("Review confirmation required");
    expect(onFinish).not.toHaveBeenCalled();

    // Back clears the error banner
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    expect(screen.queryByRole("alert")).toBeNull();

    // Return to step 3, satisfy validation, and finish
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    step3Valid = true;
    fireEvent.click(screen.getByRole("button", { name: "Save bill" }));
    await waitFor(() => {
      expect(onFinish).toHaveBeenCalledTimes(1);
    });
  });

  it("disables Continue when canNext is false and closes on Cancel", () => {
    const onOpenChange = vi.fn();

    render(
      <StepModal
        open
        onOpenChange={onOpenChange}
        title="New quote"
        steps={makeSteps({ 0: { canNext: false } })}
        onFinish={vi.fn()}
      />,
    );

    const continueBtn = screen.getByRole("button", { name: /Continue/ }) as HTMLButtonElement;
    expect(continueBtn.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("resets to initialStep when reopened", () => {
    const steps = makeSteps();
    const { rerender } = render(
      <StepModal
        open
        onOpenChange={vi.fn()}
        title="New transfer"
        steps={steps}
        onFinish={vi.fn()}
        initialStep={0}
      />,
    );

    // Move to step 2
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByText("Step 2 content")).toBeTruthy();

    // Close and reopen -> resets to initialStep (0)
    rerender(
      <StepModal
        open={false}
        onOpenChange={vi.fn()}
        title="New transfer"
        steps={steps}
        onFinish={vi.fn()}
        initialStep={0}
      />,
    );
    rerender(
      <StepModal
        open
        onOpenChange={vi.fn()}
        title="New transfer"
        steps={steps}
        onFinish={vi.fn()}
        initialStep={0}
      />,
    );

    expect(screen.getByText("Step 1 content")).toBeTruthy();
  });
});
