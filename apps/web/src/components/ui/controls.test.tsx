import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Combobox, type ComboboxOption } from "./combobox";
import { DatePicker, formatDisplayDate, parseQuickDate } from "./date-picker";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("DatePicker", () => {
  it("formats ISO dates cleanly for the trigger", () => {
    expect(formatDisplayDate("2026-12-13")).toBe("13 Dec 2026");
    expect(formatDisplayDate("")).toBe("");
    expect(formatDisplayDate("2026-02-31")).toBe("");
  });

  it("parses today, relative offsets (+3d, -1w), and ISO dates", () => {
    const base = new Date(2026, 11, 13); // 13 Dec 2026
    expect(parseQuickDate("t", base)).toBe("2026-12-13");
    expect(parseQuickDate("today", base)).toBe("2026-12-13");
    expect(parseQuickDate("+3d", base)).toBe("2026-12-16");
    expect(parseQuickDate("-1w", base)).toBe("2026-12-06");
    expect(parseQuickDate("2027-01-05", base)).toBe("2027-01-05");
    expect(parseQuickDate("not-a-date", base)).toBeNull();
  });

  it("supports selecting Today, quick +3d input, calendar day click, and clear", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 13, 10, 0, 0));

    const onChange = vi.fn();
    const { rerender } = render(
      <DatePicker value="" onChange={onChange} aria-label="Invoice date" clearable />,
    );

    const trigger = screen.getByRole("button", { name: "Invoice date" });
    expect(trigger.textContent).toContain("Select date");

    // Open popover and click Today
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(onChange).toHaveBeenLastCalledWith("2026-12-13");

    // Re-open and use quick input with +3d
    fireEvent.click(trigger);
    const quickInput = screen.getByLabelText("Quick date input");
    fireEvent.change(quickInput, { target: { value: "+3d" } });
    fireEvent.keyDown(quickInput, { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith("2026-12-16");

    // Re-open and click a specific day in the grid
    rerender(<DatePicker value="2026-12-16" onChange={onChange} aria-label="Invoice date" clearable />);
    expect(screen.getByRole("button", { name: "Invoice date" }).textContent).toContain("16 Dec 2026");

    fireEvent.click(screen.getByRole("button", { name: "Invoice date" }));
    fireEvent.click(screen.getByRole("button", { name: "20 Dec 2026" }));
    expect(onChange).toHaveBeenLastCalledWith("2026-12-20");

    // Inline clear button clears value
    fireEvent.click(screen.getByRole("button", { name: "Clear date" }));
    expect(onChange).toHaveBeenLastCalledWith("");
  });
});

describe("Combobox", () => {
  const options: ComboboxOption[] = [
    { value: "ngn", label: "Nigerian Naira", hint: "NGN" },
    { value: "usd", label: "US Dollar", hint: "USD" },
    { value: "gbp", label: "British Pound", hint: "GBP" },
    { value: "eur", label: "Euro", hint: "EUR" },
  ];

  it("filters options live and selects via click", () => {
    const onChange = vi.fn();
    render(
      <Combobox
        options={options}
        value="ngn"
        onChange={onChange}
        aria-label="Currency"
        searchPlaceholder="Search currency…"
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "Currency" });
    expect(trigger.textContent).toContain("Nigerian Naira");

    fireEvent.click(trigger);
    const search = screen.getByPlaceholderText("Search currency…");
    fireEvent.change(search, { target: { value: "pound" } });

    expect(screen.getByRole("option", { name: /British Pound/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /US Dollar/ })).toBeNull();

    fireEvent.click(screen.getByRole("option", { name: /British Pound/ }));
    expect(onChange).toHaveBeenCalledWith("gbp");
  });

  it("supports keyboard navigation with ArrowDown, ArrowUp, Enter, and Escape", () => {
    const onChange = vi.fn();
    render(
      <Combobox
        options={options}
        value=""
        onChange={onChange}
        aria-label="Currency"
        placeholder="Pick currency"
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "Currency" });
    expect(trigger.textContent).toContain("Pick currency");

    fireEvent.click(trigger);
    const search = screen.getByPlaceholderText("Search…");

    // Start at index 0 (NGN), ArrowDown -> 1 (USD), ArrowDown -> 2 (GBP), ArrowUp -> 1 (USD), Enter -> select USD
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "ArrowUp" });
    fireEvent.keyDown(search, { key: "Enter" });

    expect(onChange).toHaveBeenCalledWith("usd");

    // Open again and close with Escape without firing onChange
    fireEvent.click(trigger);
    const searchAgain = screen.getByPlaceholderText("Search…");
    fireEvent.keyDown(searchAgain, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
