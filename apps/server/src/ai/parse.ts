// Reading the model's JSON turns. Broken output is never shown to the person.
import { AiNavLink, AiProposedAction } from "@finance-desk/contracts";

export function sanitizeRoute(to: string): string | null {
  const trimmed = to.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || /\s/.test(trimmed)) return null;
  return trimmed;
}

export function extractRawText(out: unknown): string {
  if (typeof out === "string") return out;
  if (out && typeof out === "object") {
    const obj = out as Record<string, unknown>;
    if (typeof obj.response === "string") return obj.response;
    if (obj.response && typeof obj.response === "object") return JSON.stringify(obj.response);
    if (Array.isArray(obj.choices) && obj.choices[0] && typeof obj.choices[0] === "object") {
      const msg = (obj.choices[0] as Record<string, unknown>).message as Record<string, unknown> | undefined;
      if (typeof msg?.content === "string") return msg.content;
    }
  }
  return "";
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  const tryParse = (str: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(str);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };

  const direct = tryParse(candidate);
  if (direct) return direct;

  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return tryParse(candidate.slice(firstBrace, lastBrace + 1));
  }
  return null;
}

export type ParsedAgentTurn =
  | {
      kind: "tool_call";
      thought: string;
      name: string;
      args: Record<string, unknown>;
    }
  | { kind: "invalid" }
  | {
      kind: "final";
      reply: string;
      navigation?: Array<{ label: string; to: string }>;
      proposedAction?: AiProposedAction;
    };

export function parseAgentTurn(raw: string): ParsedAgentTurn {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "invalid" };

  const obj = parseJsonObject(trimmed);

  if (obj && obj.toolCall && typeof obj.toolCall === "object" && !Array.isArray(obj.toolCall) && !obj.reply) {
    const tc = obj.toolCall as Record<string, unknown>;
    if (typeof tc.name === "string" && tc.name.trim()) {
      const args = tc.args && typeof tc.args === "object" && !Array.isArray(tc.args) ? (tc.args as Record<string, unknown>) : {};
      return {
        kind: "tool_call",
        thought: typeof obj.thought === "string" ? obj.thought : "",
        name: tc.name.trim(),
        args,
      };
    }
  }

  if (!obj || typeof obj.reply !== "string" || !obj.reply.trim()) {
    // Plain prose is a fine answer. Anything that looks like broken protocol JSON is never shown.
    return trimmed.includes("{") || trimmed.includes('"toolCall"') ? { kind: "invalid" } : { kind: "final", reply: trimmed };
  }

  const navigation: Array<{ label: string; to: string }> = [];
  if (Array.isArray(obj.navigation)) {
    for (const item of obj.navigation.slice(0, 4)) {
      const parsed = AiNavLink.safeParse(item);
      if (parsed.success) {
        const safeTo = sanitizeRoute(parsed.data.to);
        if (safeTo) navigation.push({ label: parsed.data.label, to: safeTo });
      }
    }
  }

  let proposedAction: AiProposedAction | undefined;
  if (obj.proposedAction !== undefined && obj.proposedAction !== null) {
    const parsed = AiProposedAction.safeParse(obj.proposedAction);
    if (parsed.success) {
      if (parsed.data.kind === "navigate") {
        const safeTo = sanitizeRoute(parsed.data.to);
        if (safeTo && navigation.length < 4 && !navigation.some((n) => n.to === safeTo)) navigation.push({ label: parsed.data.label, to: safeTo });
      } else {
        proposedAction = parsed.data;
      }
    }
  }

  return {
    kind: "final",
    reply: obj.reply.trim(),
    ...(navigation.length ? { navigation } : {}),
    ...(proposedAction ? { proposedAction } : {}),
  };
}
