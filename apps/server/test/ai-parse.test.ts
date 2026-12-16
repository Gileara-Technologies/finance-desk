// The model's JSON turns: tolerate the usual slips, never show protocol text.
import { describe, expect, it } from "vitest";
import { parseAgentTurn } from "../src/ai/parse";

describe("reading the model's turns", () => {
  it("accepts a reply whose Markdown has real line breaks inside the JSON string", () => {
    const raw = '{ "reply": "### Waiting\n- **3** items\n- Invoice request", "navigation": [{ "label": "Open", "to": "/finance" }] }';
    const t = parseAgentTurn(raw);
    expect(t.kind).toBe("final");
    if (t.kind === "final") {
      expect(t.reply).toContain("- **3** items");
      expect(t.navigation).toEqual([{ label: "Open", to: "/finance" }]);
    }
  });

  it("accepts a fenced reply with prose around it", () => {
    const t = parseAgentTurn('Sure.\n```json\n{ "reply": "Done" }\n```');
    expect(t).toEqual({ kind: "final", reply: "Done" });
  });

  it("accepts a tool call with line breaks in its reason", () => {
    const t = parseAgentTurn('{ "thought": "needs\nthe tracker", "toolCall": { "name": "get_tracker", "args": {} } }');
    expect(t.kind).toBe("tool_call");
  });

  it("drops protocol JSON the model pasted into its own reply", () => {
    const raw = JSON.stringify({
      reply: 'Here is a draft.\n\n```json\n{ "kind": "draft_invoice", "clientName": "X" }\n```\n\nPlease confirm.',
    });
    const t = parseAgentTurn(raw);
    expect(t.kind).toBe("final");
    if (t.kind === "final") {
      expect(t.reply).not.toContain("draft_invoice");
      expect(t.reply).toContain("Please confirm.");
    }
  });

  it("keeps ordinary code blocks, and still refuses broken protocol JSON", () => {
    const keep = parseAgentTurn(JSON.stringify({ reply: "Use:\n```json\n{ \"a\": 1 }\n```" }));
    expect(keep.kind === "final" && keep.reply.includes('{ "a": 1 }')).toBe(true);
    expect(parseAgentTurn('{ "reply": "unterminated').kind).toBe("invalid");
  });
});

describe("what the model actually sent on the sandbox", () => {
  const seen =
    "### Unpaid Invoices\n\nTo find unpaid invoices, I'll use the `search_invoices` tool.\n\n```json\n{\n  \"thought\": \"Search for unpaid invoices\",\n  \"toolCalls\": {\n    \"name\": \"search_invoices\",\n    \"args\": {\n      \"status\": \"overdue\"\n    }\n  }\n}\n```\n\nLet's see the results:\n\n```json\n{\n  \"thought\": \"Get overdue invoices\",\n  \"toolCalls\": {\n    \"name\": \"search_invoices\",\n    \"args\": { \"status\": \"overdue\" }\n  }\n}\n```";

  it("reads a tool call written as toolCalls, inside prose and a code fence, repeated twice", () => {
    expect(parseAgentTurn(seen)).toEqual({ kind: "tool_call", thought: "Search for unpaid invoices", name: "search_invoices", args: { status: "overdue" } });
  });

  it("reads a list of calls as its first call, and tool/arguments as name/args", () => {
    const t = parseAgentTurn('{"toolCall":[{"tool":"get_tracker","arguments":{"limit":3}}]}');
    expect(t).toEqual({ kind: "tool_call", thought: "", name: "get_tracker", args: { limit: 3 } });
  });

  it("keeps up to four one-tap answers and drops unusable ones", () => {
    const t = parseAgentTurn(JSON.stringify({ reply: "Which?", quickReplies: ["A", { label: "B", prompt: "Pick B" }, { label: "" }, 7, "C", "D", "E"] }));
    expect(t.kind === "final" && t.quickReplies).toEqual([
      { label: "A", prompt: "A" },
      { label: "B", prompt: "Pick B" },
      { label: "C", prompt: "C" },
      { label: "D", prompt: "D" },
    ]);
  });

  it("says why a proposed action was unusable", () => {
    const t = parseAgentTurn(JSON.stringify({ reply: "Ready.", proposedAction: { kind: "request_training" } }));
    expect(t.kind === "final" && t.actionIssue).toContain("title");
  });
});

describe("navigation markup written into the reply", () => {
  const read = (reply: string) => {
    const t = parseAgentTurn(JSON.stringify({ reply }));
    if (t.kind !== "final") throw new Error("not final");
    return t;
  };

  it("turns a [navigation] list into real links", () => {
    const t = read('You have 2 tasks.\n\n[navigation]\n- { "label": "Open Tasks", "to": "/projects/tasks" }');
    expect(t.reply).toBe("You have 2 tasks.");
    expect(t.navigation).toEqual([{ label: "Open Tasks", to: "/projects/tasks" }]);
  });

  it("removes (navigation: ...) pseudo links, closed or cut off", () => {
    const t = read('Done.\n[Open Task](navigation: [{ "label": "Open Task", "to": "/projects/tasks" }])');
    expect(t.reply).toBe("Done.");
    expect(t.navigation).toEqual([{ label: "Open Task", to: "/projects/tasks" }]);
    expect(read("See it.\n[Open Task](navigation: [{").reply).toBe("See it.");
  });

  it("drops a Proposed Action link section and raw paths", () => {
    const t = read("Two bills are due.\n\n### Proposed Action\n- [Open Payables](/finance/payables)");
    expect(t.reply).toBe("Two bills are due.");
    expect(t.navigation).toEqual([{ label: "Open Payables", to: "/finance/payables" }]);
  });
});
