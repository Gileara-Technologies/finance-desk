import { afterEach, describe, expect, it, vi } from "vitest";
import { isAiActivity } from "@/components/AiAudit";
import {
  buildConfirmedWireMessage,
  getNextPlanInstruction,
  streamAiChat,
} from "./ai";
import { ApiError } from "./api";

function sseStreamResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream; charset=utf-8" },
  });
}

describe("streamAiChat", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parses SSE events in order across arbitrary chunk boundaries", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sseStreamResponse([
        'event: status\ndata: {"step":1,"phase":"thinking","message":"Thinking"}\n\n',
        'event: tool_start\ndata: {"step":1,"tool":"search_invoices","label":"Searching invoices"}\n\nevent: tool_end\n',
        'data: {"step":1,"tool":"search_invoices","label":"Searching invoices","summary":"2 overdue","ok":true}\n\n',
        'event: delta\ndata: {"text":"You have "}\n\n',
        'event: delta\ndata: {"text":"2 overdue invoices."}\n\n',
        'event: navigation\ndata: {"links":[{"label":"Invoices","to":"/finance/invoices"}]}\n\n',
        'event: done\ndata: {"reply":"You have 2 overdue invoices.","model":"workers-ai","enabled":true,"toolTrace":[{"tool":"search_invoices","label":"Searching invoices","summary":"2 overdue","ok":true}],"navigation":[{"label":"Invoices","to":"/finance/invoices"}]}\n\n',
      ]),
    );

    const events: string[] = [];
    let deltas = "";
    const res = await streamAiChat(
      { messages: [{ role: "user", content: "Overdue invoices?" }] },
      {
        onStatus: (e) => events.push(`status:${e.phase}`),
        onToolStart: (e) => events.push(`tool_start:${e.tool}`),
        onToolEnd: (e) => events.push(`tool_end:${e.tool}:${e.ok}`),
        onDelta: (e) => {
          deltas += e.text;
          events.push("delta");
        },
        onNavigation: (e) => events.push(`nav:${e.links.length}`),
        onDone: () => events.push("done"),
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(events).toEqual([
      "status:thinking",
      "tool_start:search_invoices",
      "tool_end:search_invoices:true",
      "delta",
      "delta",
      "nav:1",
      "done",
    ]);
    expect(deltas).toBe("You have 2 overdue invoices.");
    expect(res.reply).toBe("You have 2 overdue invoices.");
    expect(res.toolTrace).toHaveLength(1);
  });

  it("falls back gracefully to POST /api/ai/chat when stream endpoint returns 404", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("Not found", { status: 404 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            reply: "Fallback reply",
            model: "workers-ai",
            enabled: true,
            toolTrace: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    let streamedText = "";
    const res = await streamAiChat(
      { messages: [{ role: "user", content: "Hello" }] },
      {
        onDelta: (e) => {
          streamedText += e.text;
        },
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.reply).toBe("Fallback reply");
    expect(streamedText).toBe("Fallback reply");
  });

  it("throws ApiError when the stream emits an error event", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sseStreamResponse([
        'event: error\ndata: {"error":"Hourly limit reached","code":"rate_limit","status":429}\n\n',
      ]),
    );

    await expect(
      streamAiChat({ messages: [{ role: "user", content: "Hi" }] }),
    ).rejects.toMatchObject({
      message: "Hourly limit reached",
      status: 429,
    });
  });

  it("preserves multi-step process plan from the SSE done event", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sseStreamResponse([
        'event: delta\ndata: {"text":"Step 1 prepared."}\n\n',
        'event: done\ndata: {"reply":"Step 1 prepared.","model":"workers-ai","enabled":true,"toolTrace":[],"plan":{"steps":[{"title":"Draft requisition","status":"current"},{"title":"Create follow-up task","status":"pending"}],"nextPrompt":"Create the follow-up task"}}\n\n',
      ]),
    );

    const res = await streamAiChat({
      messages: [{ role: "user", content: "Draft a requisition and create a task" }],
    });

    expect(res.plan).toEqual({
      steps: [
        { title: "Draft requisition", status: "current" },
        { title: "Create follow-up task", status: "pending" },
      ],
      nextPrompt: "Create the follow-up task",
    });
  });

  it("propagates AbortError when cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new DOMException("Aborted", "AbortError"));

    await expect(
      streamAiChat({ messages: [{ role: "user", content: "Hi" }] }, {}, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("multi-step process continuity helpers", () => {
  it("resolves the next step instruction only while work remains", () => {
    expect(getNextPlanInstruction(undefined)).toBeNull();
    expect(
      getNextPlanInstruction({
        steps: [
          { title: "Step 1", status: "done" },
          { title: "Step 2", status: "done" },
        ],
        nextPrompt: "Should not run",
      }),
    ).toBeNull();

    expect(
      getNextPlanInstruction({
        steps: [
          { title: "Draft requisition", status: "current" },
          { title: "Create follow-up task", status: "pending" },
        ],
        nextPrompt: "Now create the follow-up task",
      }),
    ).toBe("Now create the follow-up task");

    expect(
      getNextPlanInstruction({
        steps: [
          { title: "Draft requisition", status: "current" },
          { title: "Create follow-up task", status: "pending" },
        ],
      }),
    ).toBe("Create follow-up task");
  });

  it("formats confirmed wire messages with and without auto-continuation", () => {
    expect(buildConfirmedWireMessage("draft_invoice", "Draft INV-101 created")).toBe(
      "[Confirmed draft_invoice: Draft INV-101 created]",
    );
    expect(
      buildConfirmedWireMessage(
        "draft_requisition",
        "Requisition REQ-42 saved",
        "Create the follow-up task",
      ),
    ).toBe(
      "[Confirmed draft_requisition: Requisition REQ-42 saved] Continue with next step: Create the follow-up task",
    );
  });
});

describe("isAiActivity", () => {
  it("detects ai.* actions and via Centra AI summaries", () => {
    expect(isAiActivity({ action: "ai.invoice.draft", summary: "Drafted invoice INV-01" })).toBe(true);
    expect(isAiActivity({ action: "invoice.create", summary: "Created draft INV-02 via Centra AI" })).toBe(true);
    expect(isAiActivity({ action: "invoice.create", summary: "Created invoice INV-03" })).toBe(false);
    expect(new ApiError("err", 400).status).toBe(400);
  });
});
