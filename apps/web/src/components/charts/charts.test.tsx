import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DonutChart, MiniBarChart, TrendChart } from "./index";

afterEach(cleanup);

describe("TrendChart", () => {
  it("renders title, value, start/end labels, ceiling, and interactive hover tooltip", () => {
    render(
      <TrendChart
        title="Monthly volume"
        value="NGN 420,000"
        subtitle="Last 4 months"
        points={[
          { label: "Jan", value: 100000 },
          { label: "Feb", value: 180000 },
          { label: "Mar", value: 140000 },
          { label: "Apr", value: 420000 },
        ]}
        formatValue={(v) => `NGN ${v.toLocaleString()}`}
        ceilingLabel="NGN 420,000 peak"
      />,
    );

    expect(screen.getByText("Monthly volume")).toBeTruthy();
    expect(screen.getByText("NGN 420,000")).toBeTruthy();
    expect(screen.getByText("NGN 420,000 peak")).toBeTruthy();
    expect(screen.getByText("Jan")).toBeTruthy();
    expect(screen.getByText("Apr")).toBeTruthy();

    const febButton = screen.getByRole("button", { name: "Feb: NGN 180,000" });
    fireEvent.mouseEnter(febButton);
    const tooltip = screen.getByTestId("trend-tooltip");
    expect(tooltip.textContent).toContain("Feb");
    expect(tooltip.textContent).toContain("NGN 180,000");
  });

  it("handles empty and all-zero flat series without NaN paths", () => {
    const { rerender, container } = render(<TrendChart title="Empty" points={[]} />);
    expect(screen.getByText("No trend data yet")).toBeTruthy();

    rerender(
      <TrendChart
        title="Flat"
        points={[
          { label: "Day 1", value: 0 },
          { label: "Day 2", value: 0 },
        ]}
      />,
    );
    const paths = container.querySelectorAll("path");
    expect(paths.length).toBe(2);
    paths.forEach((p) => {
      expect(p.getAttribute("d")).not.toContain("NaN");
    });
  });
});

describe("DonutChart", () => {
  it("renders segments, total, legend percentages, and updates center readout on hover", () => {
    render(
      <DonutChart
        title="Invoice status"
        totalLabel="Invoices"
        segments={[
          { label: "Paid", value: 6, tone: "ok" },
          { label: "Open", value: 3, tone: "warn" },
          { label: "Overdue", value: 1, tone: "danger" },
        ]}
      />,
    );

    expect(screen.getByText("Invoice status")).toBeTruthy();
    expect(screen.getByTestId("donut-center-value").textContent).toBe("10");
    expect(screen.getByTestId("donut-center-label").textContent).toBe("Invoices");
    expect(screen.getByText("60%")).toBeTruthy();
    expect(screen.getByText("30%")).toBeTruthy();

    fireEvent.mouseEnter(screen.getByRole("button", { name: /Open/ }));
    expect(screen.getByTestId("donut-center-value").textContent).toBe("3");
    expect(screen.getByTestId("donut-center-label").textContent).toBe("Open (30%)");
  });

  it("renders a clean neutral ring when total is 0", () => {
    render(
      <DonutChart
        title="Empty stock"
        segments={[
          { label: "In stock", value: 0, tone: "ok" },
          { label: "Low", value: 0, tone: "warn" },
        ]}
      />,
    );

    expect(screen.getByTestId("donut-track")).toBeTruthy();
    expect(screen.getByTestId("donut-center-value").textContent).toBe("0");
    expect(screen.getAllByText("0%")).toHaveLength(2);
  });
});

describe("MiniBarChart", () => {
  it("renders items with formatted tabular values and proportional bar widths", () => {
    render(
      <MiniBarChart
        title="Spend by unit"
        items={[
          { label: "Operations", value: 200, formatted: "NGN 200", tone: "accent" },
          { label: "Logistics", value: 100, formatted: "NGN 100", tone: "ok" },
        ]}
      />,
    );

    expect(screen.getByText("Spend by unit")).toBeTruthy();
    expect(screen.getByText("Operations")).toBeTruthy();
    expect(screen.getByText("NGN 200")).toBeTruthy();

    const bars = screen.getAllByTestId("minibar-fill");
    expect(bars[0].style.width).toBe("100%");
    expect(bars[1].style.width).toBe("50%");
  });

  it("handles empty items and zero values cleanly", () => {
    const { rerender } = render(<MiniBarChart title="Empty" items={[]} />);
    expect(screen.getByText("No data yet")).toBeTruthy();

    rerender(
      <MiniBarChart
        title="Zeros"
        items={[{ label: "Warehouse A", value: 0, tone: "neutral" }]}
      />,
    );
    expect(screen.getByTestId("minibar-fill").style.width).toBe("0%");
  });
});
