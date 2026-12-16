// Reading the model's JSON turns. Broken output is never shown to the person.
import { AiNavLink, AiProcessPlan, AiProposedAction, AiQuickReply } from "@finance-desk/contracts";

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

// The first balanced {...} objects in a piece of text, in order. Models wrap the JSON in prose or
// a code fence and sometimes repeat it, so slicing from the first "{" to the last "}" is not enough.
export function balancedObjects(text: string, limit = 4): string[] {
  const found: string[] = [];
  for (let start = text.indexOf("{"); start >= 0 && found.length < limit; ) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        end = i;
        break;
      }
    }
    if (end < 0) break;
    found.push(text.slice(start, end + 1));
    start = text.indexOf("{", end + 1);
  }
  return found;
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const tryParse = (str: string): Record<string, unknown> | null => {
    for (const candidate of [str, escapeControlCharsInStrings(str)]) {
      try {
        const parsed = JSON.parse(candidate);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
      } catch {
        /* try the next form */
      }
    }
    return null;
  };

  const direct = tryParse(trimmed);
  if (direct) return direct;

  const objects = balancedObjects(trimmed).map(tryParse).filter((o): o is Record<string, unknown> => o !== null);
  // Prefer the first object that is a protocol turn; otherwise the first one.
  return objects.find((o) => "reply" in o || "toolCall" in o || "toolCalls" in o || "tool_call" in o) ?? objects[0] ?? null;
}

// Models often write a Markdown reply with real line breaks inside the JSON string, which JSON
// forbids. Escape them so the same object parses. Only characters inside string literals change.
export function escapeControlCharsInStrings(json: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (const ch of json) {
    if (inString) {
      if (escaped) {
        escaped = false;
        out += ch;
      } else if (ch === "\\") {
        escaped = true;
        out += ch;
      } else if (ch === '"') {
        inString = false;
        out += ch;
      } else if (ch === "\n") out += "\\n";
      else if (ch === "\r") out += "\\r";
      else if (ch === "\t") out += "\\t";
      else out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out;
}

// Protocol JSON the model pasted into its own Markdown reply is noise to the person.
export function stripProtocolBlocks(reply: string): string {
  return reply
    .replace(/```(?:json)?\s*\{[\s\S]*?\}\s*```/gi, (block) => (/"(?:kind|toolCall|proposedAction|navigation)"\s*:/.test(block) ? "" : block))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Models sometimes write links into the reply itself ("[navigation]" lists, "(navigation: [...])",
// "Proposed Action" sections, raw /paths). They are taken out and, where usable, become real links.
export function extractNavigationMarkup(reply: string): { reply: string; links: Array<{ label: string; to: string }> } {
  const links: Array<{ label: string; to: string }> = [];
  const add = (label: unknown, to: unknown) => {
    if (typeof label !== "string" || typeof to !== "string") return;
    const safe = sanitizeRoute(to);
    const parsed = AiNavLink.safeParse({ label: label.trim(), to: safe });
    if (safe && parsed.success && !links.some((l) => l.to === safe)) links.push(parsed.data);
  };
  const addFrom = (text: string) => {
    for (const m of text.matchAll(/\{[^{}]*\}/g)) {
      try {
        const o = JSON.parse(m[0]) as Record<string, unknown>;
        add(o.label, o.to);
      } catch {
        /* not a link */
      }
    }
  };
  const NAV_OBJECT = /\{[^{}]*"(?:to|label)"\s*:[^{}]*\}/g;

  // "[Open Task](navigation: [{...}])", closed or cut off.
  let text = reply.replace(/\[([^\]\n]*)\]\(\s*navigation\b\s*:?\s*(?:\[[\s\S]*?\]\s*\)|\{[\s\S]*?\}\s*\)|[^\n]*)/gi, (block) => {
    addFrom(block);
    return "";
  });
  // Link objects anywhere, with or without bullets and backticks.
  text = text.replace(NAV_OBJECT, (obj) => {
    addFrom(obj);
    return "\u0000";
  });
  // Markdown links to app pages: keep the words, move the link.
  text = text.replace(/\[([^\]\n]+)\]\((\/[^)\s]*)\)/g, (_m, label: string, to: string) => {
    add(label, to);
    return "\u0001" + label;
  });

  const HEADING = /^\s*(?:#{1,6}\s*)?[*_]*\s*(?:\[navigation\]|navigation(?:\s+links?)?|proposed\s+actions?)\s*[*_]*\s*:?\s*[*_]*\s*/i;
  const lines = text.split("\n").flatMap((line) => {
    const heading = HEADING.exec(line);
    // A heading only counts when it stands alone or carries nothing but a link.
    if (heading && (heading[0].length === line.length || /^[\u0000\u0001]/.test(line.slice(heading[0].length)))) return [];
    // What is left of a line that only held a link: bullet, backticks, brackets, commas.
    if (/[\u0000]/.test(line) && !line.replace(/[\u0000\s\-*+\x60\[\],.]|\d+\./g, "")) return [];
    if (/^\s*(?:[-*+]|\d+\.)\s*\u0001[^\n]*$/.test(line) && line.split("\u0001").length === 2 && line.trim().length < 80) return [];
    if (/^\s*[\[\]],?\s*$/.test(line)) return [];
    return [line.replace(/[\u0000\u0001]/g, "")];
  });
  return { reply: lines.join("\n").replace(/\x60{3}(?:json)?\s*\x60{3}/g, "").replace(/\n{3,}/g, "\n\n").trim(), links };
}

export interface ParsedToolCallItem {
  name: string;
  args: Record<string, unknown>;
}

export type ParsedAgentTurn =
  | {
      kind: "tool_call";
      thought: string;
      name: string;
      args: Record<string, unknown>;
      /** Additional batched read calls when the model returned an array with >1 call (up to 3 more = 4 total). */
      moreCalls?: ParsedToolCallItem[];
    }
  | { kind: "invalid" }
  | {
      kind: "final";
      reply: string;
      navigation?: Array<{ label: string; to: string }>;
      proposedAction?: AiProposedAction;
      plan?: AiProcessPlan;
      quickReplies?: AiQuickReply[];
      /** Why a proposed action was unusable (a missing or malformed detail). */
      actionIssue?: string;
    };

/** Up to 4 one-tap answers. A bare string is its own label and prompt; anything unusable is dropped. */
function parseQuickReplies(raw: unknown): AiQuickReply[] {
  if (!Array.isArray(raw)) return [];
  const out: AiQuickReply[] = [];
  for (const item of raw) {
    const candidate = typeof item === "string" ? { label: item, prompt: item } : item;
    const parsed = AiQuickReply.safeParse(candidate);
    if (parsed.success && !out.some((q) => q.label === parsed.data.label)) out.push(parsed.data);
    if (out.length === 4) break;
  }
  return out;
}

function extractCallItem(raw: unknown): ParsedToolCallItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const tc = raw as Record<string, unknown>;
  const name = typeof tc.name === "string" ? tc.name : typeof tc.tool === "string" ? tc.tool : "";
  if (!name.trim()) return null;
  const rawArgs = tc.args ?? tc.arguments ?? tc.parameters;
  const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {};
  return { name: name.trim(), args };
}

export function parseAgentTurn(raw: string): ParsedAgentTurn {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "invalid" };

  const obj = parseJsonObject(trimmed);

  const rawCall = obj ? (obj.toolCall ?? obj.toolCalls ?? obj.tool_call) : undefined;
  if (obj && rawCall && !obj.reply) {
    const items = (Array.isArray(rawCall) ? rawCall : [rawCall])
      .map(extractCallItem)
      .filter((x): x is ParsedToolCallItem => x !== null)
      .slice(0, 4);
    if (items.length > 0) {
      const [first, ...rest] = items;
      return {
        kind: "tool_call",
        thought: typeof obj.thought === "string" ? obj.thought : "",
        name: first.name,
        args: first.args,
        ...(rest.length > 0 ? { moreCalls: rest } : {}),
      };
    }
  }

  if (!obj || typeof obj.reply !== "string" || !obj.reply.trim()) {
    // Plain prose is a fine answer. Anything that looks like broken protocol JSON is never shown.
    if (trimmed.includes("{") || trimmed.includes('"toolCall"')) return { kind: "invalid" };
    const prose = extractNavigationMarkup(trimmed);
    return { kind: "final", reply: prose.reply || trimmed, ...(prose.links.length ? { navigation: prose.links.slice(0, 4) } : {}) };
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
  let actionIssue: string | undefined;
  if (obj.proposedAction !== undefined && obj.proposedAction !== null) {
    const parsed = AiProposedAction.safeParse(obj.proposedAction);
    if (parsed.success) {
      if (parsed.data.kind === "navigate") {
        const safeTo = sanitizeRoute(parsed.data.to);
        if (safeTo && navigation.length < 4 && !navigation.some((n) => n.to === safeTo)) navigation.push({ label: parsed.data.label, to: safeTo });
      } else {
        proposedAction = parsed.data;
      }
    } else {
      actionIssue = parsed.error.issues.map((i) => `${i.path.join(".") || "kind"}: ${i.message}`).join("; ").slice(0, 400);
    }
  }
  const quickReplies = parseQuickReplies(obj.quickReplies);

  let plan: AiProcessPlan | undefined;
  if (obj.plan && typeof obj.plan === "object" && !Array.isArray(obj.plan)) {
    const rawPlan = obj.plan as Record<string, unknown>;
    if (Array.isArray(rawPlan.steps)) {
      const candidate = {
        steps: rawPlan.steps.slice(0, 8),
        ...(typeof rawPlan.nextPrompt === "string" && rawPlan.nextPrompt.trim()
          ? { nextPrompt: rawPlan.nextPrompt.trim().slice(0, 400) }
          : {}),
      };
      const parsedPlan = AiProcessPlan.safeParse(candidate);
      if (parsedPlan.success) plan = parsedPlan.data;
    }
  }

  const cleaned = extractNavigationMarkup(stripProtocolBlocks(obj.reply));
  for (const link of cleaned.links) {
    if (navigation.length < 4 && !navigation.some((n) => n.to === link.to)) navigation.push(link);
  }

  return {
    kind: "final",
    reply: cleaned.reply || (navigation.length ? "Use the link below." : obj.reply.trim()),
    ...(navigation.length ? { navigation } : {}),
    ...(proposedAction ? { proposedAction } : {}),
    ...(plan ? { plan } : {}),
    ...(quickReplies.length ? { quickReplies } : {}),
    ...(actionIssue ? { actionIssue } : {}),
  };
}
