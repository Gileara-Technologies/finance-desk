import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
import type {
  AiChatMessage,
  AiConfirmRequest,
  AiLevel,
  AiNavLink,
  AiPreview,
  AiProcessPlan,
  AiProposal,
  AiQuickReply,
  AiStepUpMethod,
  AiToolTraceItem,
} from "@finance-desk/contracts";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  EllipsisVertical,
  GraduationCap,
  ChevronRight,
  Circle,
  Clock3,
  Copy,
  FileText,
  History,
  KeyRound,
  ListChecks,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  MessageSquareText,
  Power,
  Send,
  ShieldCheck,
  Square,
  SquarePen,
  Trash2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildConfirmedWireMessage,
  getAiStepUpPasskeyOptions,
  getNextPlanInstruction,
  MAX_AUTO_CONTINUES,
  streamAiChat,
  useAiConfirm,
  useAiDecline,
  useAiLevel,
  useAiStatus,
  useToggleAiSettings,
} from "@/lib/ai";
import { ApiError } from "@/lib/api";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";
import { AiRunsDialog } from "./AiAudit";
import { MarkdownMessage } from "./MarkdownMessage";

type ActionState =
  | { status: "pending"; stepUpError?: string; methods?: AiStepUpMethod[] }
  | { status: "confirming" }
  | { status: "confirmed"; message: string; link?: string }
  | { status: "cancelled" }
  | { status: "expired"; message: string }
  | { status: "changed"; message: string; updatedPreview?: AiPreview }
  | { status: "error"; message: string; link?: string; linkLabel?: string };

interface LiveStep {
  step: number;
  tool: string;
  label: string;
  status: "running" | "done" | "error";
  summary?: string;
}

interface ConfirmedNote {
  kind: string;
  summary: string;
  autoContinued?: boolean;
}

interface UiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  navigation?: AiNavLink[];
  proposal?: AiProposal;
  plan?: AiProcessPlan;
  quickReplies?: AiQuickReply[];
  toolTrace?: AiToolTraceItem[];
  actionState?: ActionState;
  confirmedNote?: ConfirmedNote;
  streaming?: boolean;
}

const AI_WIDTH_STORAGE_KEY = "centra.ai.width.v1";
const AI_HISTORY_STORAGE_KEY = "centra.ai.history.v1";
const MAX_SAVED_CONVERSATIONS = 20;
const DEFAULT_PANEL_WIDTH = 390;
const LEVEL_OPTIONS: [AiLevel, string][] = [
  ["off", "Off"],
  ["read", "Read only"],
  ["draft", "Drafts"],
  ["act", "Act"],
];
const MENU_ITEM =
  "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[disabled]:opacity-50 focus:bg-surface-2";
const MIN_PANEL_WIDTH = 320;
const MAX_PANEL_WIDTH = 560;

interface SavedConversation {
  id: string;
  title: string;
  updatedAt: number;
  unitId?: string;
  messages: UiMessage[];
}

function loadConversationHistory(): SavedConversation[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(AI_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedConversation =>
          item &&
          typeof item.id === "string" &&
          typeof item.title === "string" &&
          typeof item.updatedAt === "number" &&
          Array.isArray(item.messages),
      )
      .slice(0, MAX_SAVED_CONVERSATIONS);
  } catch {
    return [];
  }
}

function saveConversationHistory(items: SavedConversation[]): void {
  if (typeof window === "undefined") return;
  try {
    const sanitized = items.slice(0, MAX_SAVED_CONVERSATIONS).map((c) => ({
      ...c,
      messages: c.messages.map((m) => ({
        ...m,
        streaming: undefined,
        actionState:
          m.actionState?.status === "confirming" ? { status: "pending" as const } : m.actionState,
      })),
    }));
    window.localStorage.setItem(AI_HISTORY_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function deriveConversationTitle(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "New conversation";
  return clean.length > 44 ? `${clean.slice(0, 44).trimEnd()}…` : clean;
}

function formatHistoryTime(ts: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.round(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.round(diffSec / 3600)}h`;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(ts));
}

function typewriterPromptsFor(pathname: string): string[] {
  if (pathname.startsWith("/finance")) {
    return [
      "Show overdue invoices this month...",
      "What expenses are pending approval?",
      "Draft an invoice for Acme Corp...",
      "Give me a finance workspace overview...",
    ];
  }
  if (pathname.startsWith("/hr")) {
    return [
      "Who is on leave this week?",
      "Log 4 hours on my timesheet for today...",
      "Who is on our active staff directory?",
      "Draft a leave request for next week...",
    ];
  }
  if (pathname.startsWith("/procurement")) {
    return [
      "What approvals are waiting on me?",
      "How do I create a procurement requisition?",
      "Which inventory items are low on stock?",
      "What can you do?",
    ];
  }
  if (pathname.startsWith("/inventory")) {
    return [
      "Which inventory items are low on stock?",
      "How do I record a goods receipt (GRN)?",
      "Schedule a cycle stocktake task...",
      "What can you do?",
    ];
  }
  if (pathname.startsWith("/projects")) {
    return [
      "What are my open tasks right now?",
      "Create a high-priority task for Q2...",
      "Log 4 hours on my timesheet for today...",
      "Who is available on our active team?",
    ];
  }
  return [
    "Show overdue invoices this month...",
    "Who is on leave this week?",
    "What approvals are waiting on me?",
    "What can you do?",
  ];
}

function useTypewriterPlaceholder(prompts: string[], active: boolean): string {
  const [promptIndex, setPromptIndex] = useState(0);
  const [charCount, setCharCount] = useState(0);
  const [deleting, setDeleting] = useState(false);

  const safeIndex = prompts.length > 0 ? promptIndex % prompts.length : 0;
  const currentPrompt = prompts[safeIndex] ?? "Ask Centra AI anything…";

  useEffect(() => {
    setPromptIndex(0);
    setCharCount(0);
    setDeleting(false);
  }, [prompts]);

  useEffect(() => {
    if (!active || prompts.length === 0) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    let delay = deleting ? 24 : 44;
    if (!deleting && charCount === currentPrompt.length) {
      delay = 1800;
    } else if (deleting && charCount === 0) {
      delay = 320;
    }

    const timer = window.setTimeout(() => {
      if (!deleting) {
        if (charCount < currentPrompt.length) {
          setCharCount((c) => c + 1);
        } else {
          setDeleting(true);
        }
      } else if (charCount > 0) {
        setCharCount((c) => c - 1);
      } else {
        setDeleting(false);
        setPromptIndex((i) => (i + 1) % prompts.length);
      }
    }, delay);

    return () => window.clearTimeout(timer);
  }, [active, charCount, currentPrompt.length, deleting, prompts.length]);

  if (!active) return "Ask Centra AI anything…";
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    return currentPrompt;
  }
  return currentPrompt.slice(0, charCount);
}

function clampPanelWidth(value: number): number {
  return Math.min(MAX_PANEL_WIDTH, Math.max(MIN_PANEL_WIDTH, Math.round(value)));
}

function loadPanelWidth(): number {
  if (typeof window === "undefined") return DEFAULT_PANEL_WIDTH;
  try {
    const raw = window.localStorage.getItem(AI_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_PANEL_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampPanelWidth(parsed) : DEFAULT_PANEL_WIDTH;
  } catch {
    return DEFAULT_PANEL_WIDTH;
  }
}

function savePanelWidth(width: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AI_WIDTH_STORAGE_KEY, String(clampPanelWidth(width)));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

interface CapabilityItem {
  title: string;
  hint: string;
  prompt: string;
}

interface ModuleCapabilities {
  module: "Finance" | "HR" | "Procurement" | "Inventory" | "Projects" | "Centra";
  items: CapabilityItem[];
}

function capabilitiesFor(pathname: string): ModuleCapabilities {
  if (pathname.startsWith("/finance")) {
    return {
      module: "Finance",
      items: [
        {
          title: "Overdue & issued invoices",
          hint: "Check unpaid balances and aging",
          prompt: "Show me any overdue or issued invoices",
        },
        {
          title: "Draft a client invoice",
          hint: "Prepare line items for confirmation",
          prompt: "Draft an invoice for Acme Corp for GHS 2,500 consulting",
        },
        {
          title: "Pending expense queue",
          hint: "Review claims waiting for approval",
          prompt: "What expenses are pending approval right now?",
        },
        {
          title: "Finance workspace snapshot",
          hint: "Live summary of invoices and spend",
          prompt: "Give me a workspace overview of invoices and pending expenses",
        },
        {
          title: "Create a billing follow-up task",
          hint: "Assign a reminder with due date",
          prompt: "Create a high-priority task to follow up on overdue invoices",
        },
      ],
    };
  }
  if (pathname.startsWith("/hr")) {
    return {
      module: "HR",
      items: [
        {
          title: "Active staff directory",
          hint: "Look up roles and team members",
          prompt: "Who is currently on our active staff list?",
        },
        {
          title: "Log timesheet hours",
          hint: "Record today's work with notes",
          prompt: "Log 4 hours on my timesheet for today",
        },
        {
          title: "Submit a leave request",
          hint: "Draft dates and reason for review",
          prompt: "Draft a leave request for next Monday to Wednesday",
        },
        {
          title: "My open HR & team tasks",
          hint: "Review pending action items",
          prompt: "What are my open tasks right now?",
        },
        {
          title: "Schedule an HR follow-up",
          hint: "Create a task with priority",
          prompt: "Create a task to review onboarding checklists this week",
        },
      ],
    };
  }
  if (pathname.startsWith("/procurement")) {
    return {
      module: "Procurement",
      items: [
        {
          title: "Pending spend approvals",
          hint: "Inspect expenses awaiting sign-off",
          prompt: "What expenses are pending approval?",
        },
        {
          title: "Start a requisition",
          hint: "Step-by-step purchasing workflow",
          prompt: "How do I create a procurement requisition?",
        },
        {
          title: "Supplier follow-up task",
          hint: "Track vendor quotes or deliveries",
          prompt: "Create a task to follow up with a supplier on open quotes",
        },
        {
          title: "Low-stock replenishment check",
          hint: "Spot items needing reorder",
          prompt: "Which inventory items are low on stock?",
        },
        {
          title: "Procurement & finance overview",
          hint: "Cross-check spend and open items",
          prompt: "Give me a live overview of my workspace",
        },
      ],
    };
  }
  if (pathname.startsWith("/inventory")) {
    return {
      module: "Inventory",
      items: [
        {
          title: "Low-stock alerts",
          hint: "Find SKUs below reorder threshold",
          prompt: "Which inventory items are low on stock?",
        },
        {
          title: "Record a goods receipt (GRN)",
          hint: "Walk through receiving stock",
          prompt: "How do I record a goods receipt (GRN)?",
        },
        {
          title: "Schedule a stocktake",
          hint: "Create an inventory count task",
          prompt: "Create a task for a cycle stocktake",
        },
        {
          title: "Pending purchase expenses",
          hint: "Check recent stock spend claims",
          prompt: "What expenses are pending approval?",
        },
        {
          title: "Workspace operations snapshot",
          hint: "Live status across modules",
          prompt: "Give me a live overview of my workspace",
        },
      ],
    };
  }
  if (pathname.startsWith("/projects")) {
    return {
      module: "Projects",
      items: [
        {
          title: "My open tasks",
          hint: "Prioritized list of active work",
          prompt: "What are my open tasks right now?",
        },
        {
          title: "Create a project task",
          hint: "Set priority, owner, and due date",
          prompt: "Create a high-priority task to review Q2 deliverables",
        },
        {
          title: "Log project hours",
          hint: "Add time to today's timesheet",
          prompt: "Log 4 hours on my timesheet for today",
        },
        {
          title: "Active team roster",
          hint: "Check who is available to assign",
          prompt: "Who is currently on our active staff list?",
        },
        {
          title: "Workspace pulse",
          hint: "Live tasks, invoices, and spend",
          prompt: "Give me a workspace overview",
        },
      ],
    };
  }
  return {
    module: "Centra",
    items: [
      {
        title: "Live workspace overview",
        hint: "Invoices, expenses, and open tasks",
        prompt: "Give me a live overview of my workspace",
      },
      {
        title: "My open tasks",
        hint: "Check what needs attention next",
        prompt: "What are my open tasks?",
      },
      {
        title: "Pending expenses & invoices",
        hint: "Surface overdue or unapproved items",
        prompt: "Show pending expenses and overdue invoices",
      },
      {
        title: "Log timesheet hours",
        hint: "Record today's hours for confirmation",
        prompt: "Log 4 hours on my timesheet for today",
      },
      {
        title: "Create a quick task",
        hint: "Draft a task with priority and due date",
        prompt: "Create a high-priority task to follow up on today's priorities",
      },
    ],
  };
}

export interface AiAssistantProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** When true, docks cleanly on the right side of the workspace without a floating pill or page-dimming overlay. */
  docked?: boolean;
  /** When true, renders as a full-height rounded panel for embedded layouts like the Command Center right pane. */
  embedded?: boolean;
}

export function AiAssistant({ open: controlledOpen, onOpenChange, docked = false, embedded = false }: AiAssistantProps = {}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };
  const [input, setInput] = useState("");
  const [isComposerFocused, setIsComposerFocused] = useState(false);
  const [history, setHistory] = useState<SavedConversation[]>(loadConversationHistory);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showCapabilities, setShowCapabilities] = useState(false);
  const [runsOpen, setRunsOpen] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [liveSteps, setLiveSteps] = useState<LiveStep[]>([]);
  const [panelWidth, setPanelWidth] = useState<number>(loadPanelWidth);
  const [isResizing, setIsResizing] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const messagesRef = useRef<UiMessage[]>(messages);
  messagesRef.current = messages;
  const autoContinueCountRef = useRef(0);
  const userStoppedRef = useRef(false);

  const me = useMe().data;
  const unit = useCurrentUnit();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const isAdmin = (me?.units ?? []).some((u) => u.role === "admin");
  const { data: status } = useAiStatus(unit?.id);
  const confirmMutation = useAiConfirm();
  const declineMutation = useAiDecline();
  const levelMutation = useAiLevel(unit?.id);
  const toggleMutation = useToggleAiSettings(unit?.id);

  const canManage = isAdmin || Boolean(status?.canManage);
  const masterEnabled = status?.enabled ?? true;
  const enabled = masterEnabled && status?.level !== "off";
  const privacyNote = status?.privacyNote || "Private · Cloudflare Workers AI · Vault excluded";

  const typewriterPrompts = useMemo(() => typewriterPromptsFor(pathname), [pathname]);
  const shouldAnimatePlaceholder =
    enabled && !isComposerFocused && input.length === 0 && !isStreaming && (embedded || open);
  const animatedPlaceholder = useTypewriterPlaceholder(typewriterPrompts, shouldAnimatePlaceholder);

  const persistConversation = useCallback(
    (conversationId: string, nextMessages: UiMessage[], fallbackTitle?: string) => {
      if (nextMessages.length === 0) return;
      setHistory((prev) => {
        const existing = prev.find((c) => c.id === conversationId);
        const firstUserText = nextMessages.find((m) => m.role === "user")?.content ?? "";
        const title = existing?.title || fallbackTitle || deriveConversationTitle(firstUserText);
        const updated: SavedConversation = {
          id: conversationId,
          title,
          updatedAt: Date.now(),
          unitId: unit?.id ?? existing?.unitId,
          messages: nextMessages,
        };
        const nextList = [updated, ...prev.filter((c) => c.id !== conversationId)].slice(0, MAX_SAVED_CONVERSATIONS);
        saveConversationHistory(nextList);
        return nextList;
      });
    },
    [unit?.id],
  );

  const activeConversation = useMemo(
    () => (activeConversationId ? history.find((c) => c.id === activeConversationId) ?? null : null),
    [activeConversationId, history],
  );

  const stopStreaming = useCallback(() => {
    userStoppedRef.current = true;
    autoContinueCountRef.current = 0;
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const startNewConversation = useCallback(() => {
    stopStreaming();
    userStoppedRef.current = false;
    setActiveConversationId(null);
    setMessages([]);
    setShowCapabilities(false);
    setLiveStatus(null);
    setLiveSteps([]);
    textareaRef.current?.focus();
  }, [stopStreaming]);

  const selectConversation = useCallback(
    (conv: SavedConversation) => {
      stopStreaming();
      userStoppedRef.current = false;
      setActiveConversationId(conv.id);
      setMessages(conv.messages);
      setShowCapabilities(false);
      setLiveStatus(null);
      setLiveSteps([]);
    },
    [stopStreaming],
  );

  const deleteConversation = useCallback(
    (e: React.MouseEvent, id: string) => {
      e.stopPropagation();
      setHistory((prev) => {
        const next = prev.filter((c) => c.id !== id);
        saveConversationHistory(next);
        return next;
      });
      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMessages([]);
      }
    },
    [activeConversationId],
  );

  useEffect(() => {
    if (!open && !embedded) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, isStreaming, liveStatus, liveSteps.length, open, embedded]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 128)}px`;
  }, [input]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      resizeCleanupRef.current?.();
    };
  }, []);

  const handleResizeStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();

      const startX = e.clientX;
      const startWidth = panelWidth;
      let latestWidth = startWidth;

      setIsResizing(true);
      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const handlePointerMove = (moveEvent: PointerEvent) => {
        latestWidth = clampPanelWidth(startWidth + (startX - moveEvent.clientX));
        setPanelWidth(latestWidth);
      };

      const finish = () => {
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        resizeCleanupRef.current = null;
        setIsResizing(false);
        savePanelWidth(latestWidth);
      };

      resizeCleanupRef.current = finish;
      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [panelWidth],
  );

  // Hide trigger completely for non-admins when an admin has disabled Centra AI.
  if (status && (!status.enabled || status.level === "off") && !canManage) {
    if (embedded) {
      return (
        <section
          aria-label="Centra AI Assistant"
          className="flex h-full min-h-[540px] flex-col items-center justify-center rounded-xl border border-border/80 bg-surface p-6 text-center"
        >
          <p className="text-sm font-semibold text-text">Centra AI is disabled</p>
          <p className="mt-1 max-w-xs text-xs text-muted">
            An administrator has switched off Centra AI for this company.
          </p>
        </section>
      );
    }
    return null;
  }

  const capabilities = capabilitiesFor(pathname);

  const handleNavigate = (to: string) => {
    void navigate({ to: to as "/" });
    if (!embedded && (!docked || window.innerWidth < 768)) setOpen(false);
  };

  const handleCopy = async (msgId: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(msgId);
      setTimeout(() => setCopiedId((curr) => (curr === msgId ? null : curr)), 1800);
    } catch {
      toast("Could not copy to clipboard");
    }
  };

  const handleSend = async (
    textOverride?: string,
    opts?: {
      initialStatus?: string;
      confirmedNote?: ConfirmedNote;
      baseMessages?: UiMessage[];
      isAutoContinue?: boolean;
    },
  ) => {
    const text = (textOverride ?? input).trim();
    if (!text || isStreaming || !enabled) return;

    if (!opts?.isAutoContinue) {
      autoContinueCountRef.current = 0;
      userStoppedRef.current = false;
    }

    const convId = activeConversationId ?? crypto.randomUUID();
    if (!activeConversationId) setActiveConversationId(convId);

    const userMsg: UiMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: text,
      ...(opts?.confirmedNote ? { confirmedNote: opts.confirmedNote } : {}),
    };
    const assistantMsgId = crypto.randomUUID();
    const streamingPlaceholder: UiMessage = {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      toolTrace: [],
      streaming: true,
    };

    const base = opts?.baseMessages ?? messagesRef.current;
    const nextHistory = [...base, userMsg];
    setMessages([...nextHistory, streamingPlaceholder]);
    setShowCapabilities(false);
    persistConversation(convId, nextHistory, deriveConversationTitle(text));
    if (!textOverride) setInput("");

    const wireMessages: AiChatMessage[] = nextHistory.slice(-12).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const controller = new AbortController();
    abortRef.current = controller;
    setIsStreaming(true);
    setLiveStatus(opts?.initialStatus || "Thinking…");
    setLiveSteps([]);

    const patchAssistant = (updater: (msg: UiMessage) => UiMessage, persist = false) => {
      setMessages((prev) => {
        const updated = prev.map((m) => (m.id === assistantMsgId ? updater(m) : m));
        if (persist) persistConversation(convId, updated);
        return updated;
      });
    };

    try {
      const res = await streamAiChat(
        {
          messages: wireMessages,
          currentPath: pathname,
          unitId: unit?.id,
        },
        {
          onStatus: (ev) => {
            setLiveStatus(ev.message || "Working…");
          },
          onToolStart: (ev) => {
            setLiveStatus(ev.label);
            setLiveSteps((prev) => [
              ...prev,
              { step: ev.step, tool: ev.tool, label: ev.label, status: "running" },
            ]);
          },
          onToolEnd: (ev) => {
            setLiveSteps((prev) => {
              const idx = prev.findIndex(
                (s) => s.tool === ev.tool && s.step === ev.step && s.status === "running",
              );
              if (idx === -1) {
                return [
                  ...prev,
                  {
                    step: ev.step,
                    tool: ev.tool,
                    label: ev.label,
                    status: ev.ok ? "done" : "error",
                    summary: ev.summary,
                  },
                ];
              }
              return prev.map((s, i) =>
                i === idx
                  ? { ...s, status: ev.ok ? "done" : "error", summary: ev.summary }
                  : s,
              );
            });
            patchAssistant((m) => ({
              ...m,
              toolTrace: [
                ...(m.toolTrace ?? []),
                { tool: ev.tool, label: ev.label, summary: ev.summary, ok: ev.ok },
              ],
            }));
          },
          onDelta: (ev) => {
            setLiveStatus(null);
            patchAssistant((m) => ({
              ...m,
              content: m.content + ev.text,
            }));
          },
          onNavigation: (ev) => {
            patchAssistant((m) => ({ ...m, navigation: ev.links }));
          },
          onProposal: (proposal) => {
            patchAssistant((m) => ({
              ...m,
              proposal,
              actionState: { status: "pending" },
            }));
          },
        },
        controller.signal,
      );

      patchAssistant(
        (m) => ({
          ...m,
          content: res.reply || m.content,
          navigation: res.navigation ?? m.navigation,
          proposal: res.proposal ?? m.proposal,
          plan: res.plan ?? m.plan,
          quickReplies: res.quickReplies,
          toolTrace: res.toolTrace?.length ? res.toolTrace : m.toolTrace ?? [],
          actionState: (res.proposal ?? m.proposal) ? m.actionState ?? { status: "pending" } : undefined,
          streaming: false,
        }),
        true,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        patchAssistant(
          (m) => ({
            ...m,
            content: m.content.trim() ? m.content : "Stopped.",
            streaming: false,
          }),
          true,
        );
      } else {
        const msg = err instanceof ApiError ? err.message : "Could not reach Centra AI. Please try again.";
        patchAssistant(
          (m) => ({
            ...m,
            content: m.content.trim() ? `${m.content}\n\n_${msg}_` : msg,
            streaming: false,
          }),
          true,
        );
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setIsStreaming(false);
      setLiveStatus(null);
      setLiveSteps([]);
    }
  };

  const updateActionState = (msgId: string, actionState: ActionState) => {
    setMessages((prev) => {
      const updated = prev.map((m) => (m.id === msgId ? { ...m, actionState } : m));
      if (activeConversationId) persistConversation(activeConversationId, updated);
      return updated;
    });
  };

  const handleConfirm = async (
    msgId: string,
    proposal: AiProposal,
    stepUp?: Pick<AiConfirmRequest, "totpCode" | "passkey">,
  ) => {
    updateActionState(msgId, { status: "confirming" });
    try {
      const res = await confirmMutation.mutateAsync({
        id: proposal.id,
        kind: proposal.kind,
        unitId: unit?.id,
        ...(stepUp?.totpCode ? { totpCode: stepUp.totpCode } : {}),
        ...(stepUp?.passkey ? { passkey: stepUp.passkey } : {}),
      });
      if (res.ok) {
        const confirmedState: ActionState = { status: "confirmed", message: res.message, link: res.link };
        const currentMessages = messagesRef.current;
        const targetMsg = currentMessages.find((m) => m.id === msgId);
        const updatedWithConfirmed = currentMessages.map((m) =>
          m.id === msgId ? { ...m, actionState: confirmedState } : m,
        );
        toast(res.message);

        const nextInstruction = getNextPlanInstruction(targetMsg?.plan);
        const summary = res.message || "done";
        const shouldAutoContinue =
          Boolean(nextInstruction) &&
          !userStoppedRef.current &&
          autoContinueCountRef.current < MAX_AUTO_CONTINUES &&
          enabled &&
          !isStreaming;

        if (shouldAutoContinue && nextInstruction) {
          autoContinueCountRef.current += 1;
          const wireText = buildConfirmedWireMessage(proposal.kind, summary, nextInstruction);
          setMessages(updatedWithConfirmed);
          if (activeConversationId) persistConversation(activeConversationId, updatedWithConfirmed);
          void handleSend(wireText, {
            initialStatus: "Continuing to next step…",
            confirmedNote: { kind: proposal.kind, summary, autoContinued: true },
            baseMessages: updatedWithConfirmed,
            isAutoContinue: true,
          });
        } else {
          // Record a concise confirmed-outcome entry so subsequent manual turns know what was created.
          const confirmedMsg: UiMessage = {
            id: crypto.randomUUID(),
            role: "user",
            content: buildConfirmedWireMessage(proposal.kind, summary),
            confirmedNote: { kind: proposal.kind, summary },
          };
          const withNote = [...updatedWithConfirmed, confirmedMsg];
          setMessages(withNote);
          if (activeConversationId) persistConversation(activeConversationId, withNote);
        }
      } else {
        updateActionState(msgId, { status: "error", message: res.message, link: res.link });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        const code = typeof err.data.code === "string" ? err.data.code : "";
        const methods = Array.isArray(err.data.methods)
          ? (err.data.methods as AiStepUpMethod[])
          : undefined;
        const updatedPreview =
          err.data.preview && typeof err.data.preview === "object"
            ? (err.data.preview as AiPreview)
            : undefined;

        if (code === "step_up_required") {
          updateActionState(msgId, {
            status: "pending",
            stepUpError: err.message || "Enter your 6-digit authenticator code or use your passkey to confirm.",
            methods,
          });
          return;
        }
        if (code === "step_up_invalid") {
          updateActionState(msgId, {
            status: "pending",
            stepUpError: err.message || "That code didn't match. Check your authenticator app and try again.",
            methods,
          });
          return;
        }
        if (code === "step_up_not_configured") {
          updateActionState(msgId, {
            status: "error",
            message:
              err.message ||
              "This action needs an authenticator app or passkey. Set one up in Profile & Security first.",
            link: "/profile",
            linkLabel: "Open Profile & Security",
          });
          return;
        }
        if (code === "record_changed") {
          updateActionState(msgId, {
            status: "changed",
            message: err.message || "This changed since I prepared it. Here is the new version.",
            updatedPreview,
          });
          return;
        }
        if (code === "expired" || code === "already_done" || code === "declined" || err.status === 409 || err.status === 410) {
          updateActionState(msgId, { status: "expired", message: err.message });
          return;
        }
        updateActionState(msgId, { status: "error", message: err.message });
        return;
      }
      updateActionState(msgId, { status: "error", message: "Could not execute that action." });
    }
  };

  const handleCancelAction = (msgId: string, proposal: AiProposal) => {
    updateActionState(msgId, { status: "cancelled" });
    // Tell the server too, so the held proposal can never run later.
    declineMutation.mutate({ id: proposal.id, unitId: unit?.id });
  };

  const handleLevel = async (level: AiLevel) => {
    try {
      await levelMutation.mutateAsync(level);
      const label =
        level === "off"
          ? "Centra AI is now switched off here"
          : level === "read"
            ? "Centra AI is now read only here"
            : level === "draft"
              ? "Centra AI can now prepare drafts here"
              : "Centra AI can now act with step-up confirmation here";
      toast(label);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not update Centra AI level");
    }
  };

  const handleToggleEnabled = async () => {
    try {
      const next = await toggleMutation.mutateAsync(!masterEnabled);
      toast(next.enabled ? "Centra AI enabled" : "Centra AI disabled");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not update Centra AI setting");
    }
  };

  /** The dialog variant, which fills the screen on a phone and so owns the safe areas. */
  const sheet = !embedded && !docked;

  const panelInner = (
    <>
      {/* Header */}
      <div
        className={`flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5 max-md:gap-1 max-md:px-2 max-md:py-1.5 ${
          sheet ? "max-md:pt-[calc(env(safe-area-inset-top)+0.375rem)]" : ""
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--cx-module)]/12 text-[var(--cx-module)]">
            <MessageSquareText className="h-3.5 w-3.5" />
          </div>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-1.5 py-1 max-md:min-h-10 text-left text-[13px] font-semibold tracking-tight text-text transition hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                title={activeConversation ? activeConversation.title : "New conversation"}
              >
                <span className="truncate">{activeConversation ? activeConversation.title : "New conversation"}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="start"
                sideOffset={6}
                className="z-[60] w-[264px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl border border-border-strong bg-surface p-1 text-text shadow-xl"
              >
                <DropdownMenu.Item
                  onSelect={startNewConversation}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 max-md:min-h-11 max-md:text-sm text-xs font-medium text-text outline-none transition hover:bg-surface-2 focus:bg-surface-2"
                >
                  <SquarePen className="h-3.5 w-3.5 shrink-0 text-[var(--cx-module)]" />
                  <span>New conversation</span>
                </DropdownMenu.Item>

                {history.length > 0 && (
                  <>
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <div className="px-2.5 py-1 text-[11px] font-semibold text-muted">
                      Recent
                    </div>
                    <div className="max-h-[240px] overflow-y-auto">
                      {history.map((conv) => {
                        const isActive = conv.id === activeConversationId;
                        return (
                          <DropdownMenu.Item
                            key={conv.id}
                            onSelect={() => selectConversation(conv)}
                            className={`group flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 max-md:min-h-11 max-md:text-sm text-xs outline-none transition hover:bg-surface-2 focus:bg-surface-2 ${
                              isActive ? "bg-surface-2/80 font-medium text-text" : "text-text/90"
                            }`}
                          >
                            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-muted" />
                            <span className="min-w-0 flex-1 truncate">{conv.title}</span>
                            <span className="shrink-0 text-[11px] tabular-nums text-muted group-hover:hidden max-md:hidden">
                              {formatHistoryTime(conv.updatedAt)}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => deleteConversation(e, conv.id)}
                              aria-label="Delete conversation"
                              title="Delete conversation"
                              className="hidden h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-surface hover:text-danger group-hover:inline-flex max-md:inline-flex max-md:h-10 max-md:w-10"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </DropdownMenu.Item>
                        );
                      })}
                    </div>
                  </>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {enabled && messages.length > 0 && (
            <button
              type="button"
              onClick={() => setShowCapabilities((v) => !v)}
              aria-expanded={showCapabilities}
              title="Toggle module capabilities"
              className={`inline-flex max-md:hidden h-7 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px] font-medium transition active:translate-y-[0.5px] ${
                showCapabilities
                  ? "border-[var(--cx-module)]/50 bg-surface-2 text-text"
                  : "border-border bg-surface-2/60 text-muted hover:text-text"
              }`}
            >
              <ListChecks className="h-3 w-3 shrink-0 text-[var(--cx-module)]" />
              <span className="hidden sm:inline">Capabilities</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setRunsOpen(true)}
            title="AI run log"
            aria-label="AI run log"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-surface-2/70 text-muted transition hover:text-text active:translate-y-[0.5px] max-md:hidden"
          >
            <History className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={startNewConversation}
            title="New conversation"
            aria-label="New conversation"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-surface-2/70 text-muted transition hover:text-text active:translate-y-[0.5px] max-md:h-10 max-md:w-10"
          >
            <SquarePen className="h-3.5 w-3.5" />
          </button>
          {canManage && masterEnabled && status && (
            <select
              value={status.level}
              onChange={(e) => void handleLevel(e.target.value as AiLevel)}
              disabled={levelMutation.isPending}
              aria-label="What Centra AI may do in this company"
              title="What Centra AI may do in this company (set by an Admin)"
              className="h-7 max-md:hidden rounded-md border border-border bg-surface-2 px-1 text-[11px] font-medium text-muted hover:text-text"
            >
              <option value="off">Off</option>
              <option value="read">Read only</option>
              <option value="draft">Drafts</option>
              <option value="act">Act</option>
            </select>
          )}
          {canManage && (
            <button
              type="button"
              onClick={() => void handleToggleEnabled()}
              disabled={toggleMutation.isPending}
              title={masterEnabled ? "Disable Centra AI for this company" : "Enable Centra AI for this company"}
              className={`inline-flex max-md:hidden h-7 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-[11px] font-medium transition ${
                masterEnabled
                  ? "border-border bg-surface-2 text-muted hover:text-text"
                  : "border-warn/30 bg-warn-bg text-warn"
              }`}
            >
              <Power className="h-3 w-3 shrink-0" />
              <span>{masterEnabled ? "On" : "Off"}</span>
            </button>
          )}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="More Centra AI options"
                className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted transition hover:bg-surface-2 hover:text-text md:hidden"
              >
                <EllipsisVertical className="h-4 w-4" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={6}
                className="z-[60] w-56 rounded-xl border border-border-strong bg-surface p-1 text-text shadow-xl"
              >
                <DropdownMenu.Item className={MENU_ITEM} onSelect={() => setRunsOpen(true)}>
                  <History className="h-4 w-4 shrink-0 text-muted" />
                  AI run log
                </DropdownMenu.Item>
                {enabled && messages.length > 0 && (
                  <DropdownMenu.Item className={MENU_ITEM} onSelect={() => setShowCapabilities((v) => !v)}>
                    <ListChecks className="h-4 w-4 shrink-0 text-muted" />
                    {showCapabilities ? "Hide capabilities" : "Capabilities"}
                  </DropdownMenu.Item>
                )}
                {canManage && masterEnabled && status && (
                  <>
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <DropdownMenu.Label className="px-2.5 py-1 text-[11px] font-semibold text-muted">
                      What Centra AI may do
                    </DropdownMenu.Label>
                    <DropdownMenu.RadioGroup value={status.level} onValueChange={(v) => void handleLevel(v as AiLevel)}>
                      {LEVEL_OPTIONS.map(([value, label]) => (
                        <DropdownMenu.RadioItem key={value} value={value} disabled={levelMutation.isPending} className={MENU_ITEM}>
                          <span className="flex-1">{label}</span>
                          <DropdownMenu.ItemIndicator>
                            <Check className="h-4 w-4 text-accent" />
                          </DropdownMenu.ItemIndicator>
                        </DropdownMenu.RadioItem>
                      ))}
                    </DropdownMenu.RadioGroup>
                  </>
                )}
                {canManage && (
                  <>
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <DropdownMenu.Item className={MENU_ITEM} disabled={toggleMutation.isPending} onSelect={() => void handleToggleEnabled()}>
                      <Power className="h-4 w-4 shrink-0 text-muted" />
                      {masterEnabled ? "Turn Centra AI off" : "Turn Centra AI on"}
                    </DropdownMenu.Item>
                  </>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          {!embedded && (
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Centra AI"
              title="Close Centra AI"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted transition hover:bg-surface-2 hover:text-text max-md:h-10 max-md:w-10"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Subtle Privacy Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-2/50 px-3.5 py-1.5 text-[11px] text-muted">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-success" />
          <span className="truncate">{privacyNote}</span>
        </span>
        {unit && <span className="hidden shrink-0 text-[11px] text-muted sm:inline">{unit.name}</span>}
      </div>

      {/* Toggleable Capability Shelf when conversation is active */}
      {enabled && messages.length > 0 && showCapabilities && (
        <div className="max-h-[260px] shrink-0 overflow-y-auto border-b border-border bg-surface">
          <CapabilityShelf
            moduleName={capabilities.module}
            items={capabilities.items}
            onSelect={(prompt) => {
              setShowCapabilities(false);
              void handleSend(prompt);
            }}
            onClose={() => setShowCapabilities(false)}
          />
        </div>
      )}

      {/* Messages Area */}
      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-contain">
        {!enabled ? (
          <div className="my-auto px-5 py-5">
            <div className="border-y border-border bg-surface-2/50 px-4 py-5 text-center">
              <p className="text-sm font-semibold text-text">Centra AI is currently disabled</p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">
                An administrator has switched off Centra AI for this company. You can re-enable it using the toggle
                above.
              </p>
            </div>
          </div>
        ) : messages.length === 0 ? (
          <div className="my-auto flex flex-col items-center px-5 py-6">
            <div className="flex flex-col items-center text-center">
              <div className="mb-3 flex h-9 w-9 items-center justify-center text-[var(--cx-module)]">
                <MessageSquareText className="h-4 w-4" />
              </div>
              <h3 className="max-w-[300px] text-base font-semibold leading-snug tracking-[-0.02em] text-text">
                What would you like to understand about your workspace today?
              </h3>
              <button
                type="button"
                onClick={() => setShowCapabilities((v) => !v)}
                aria-expanded={showCapabilities}
                className={`mt-4 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 max-md:min-h-10 text-xs font-medium transition active:translate-y-[0.5px] ${
                  showCapabilities
                    ? "border-[var(--cx-module)]/50 bg-[var(--cx-module)]/10 text-text"
                    : "border-border bg-surface-2/60 text-muted hover:border-border-strong hover:text-text"
                }`}
              >
                <ListChecks className="h-3 w-3 shrink-0 text-[var(--cx-module)]" />
                <span>Capabilities</span>
                <ChevronDown
                  className={`h-3 w-3 shrink-0 transition-transform ${showCapabilities ? "rotate-180" : ""}`}
                />
              </button>
            </div>

            {showCapabilities && (
              <div className="mt-4 w-full overflow-hidden rounded-xl border border-border bg-surface">
                <CapabilityShelf
                  moduleName={capabilities.module}
                  items={capabilities.items}
                  onSelect={(prompt) => void handleSend(prompt)}
                  onClose={() => setShowCapabilities(false)}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-5 px-5 py-5 max-md:gap-4 max-md:px-3 max-md:py-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex min-w-0 flex-col gap-2 ${msg.role === "user" ? "items-end" : "items-start"}`}
              >
                {/* Live Streaming Progress (while tools / model are running) */}
                {msg.role === "assistant" && msg.streaming && (liveStatus || liveSteps.length > 0) && (
                  <LiveProgressBanner status={liveStatus} steps={liveSteps} />
                )}

                {/* Agent Steps Accordion (once finished) */}
                {msg.role === "assistant" && !msg.streaming && msg.toolTrace && msg.toolTrace.length > 0 && (
                  <AgentStepsAccordion steps={msg.toolTrace} />
                )}

                {msg.role === "user" ? (
                  msg.confirmedNote ? (
                    <div
                      title={msg.confirmedNote.summary}
                      className="inline-flex max-w-[92%] items-center gap-1.5 rounded-full border border-success/30 bg-success-bg/70 px-2.5 py-1 text-[11px] font-medium text-success"
                    >
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                      <span className="truncate">Confirmed · {msg.confirmedNote.summary}</span>
                    </div>
                  ) : (
                    <div className="max-w-[85%] whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm leading-relaxed text-white shadow-sm">
                      {msg.content}
                    </div>
                  )
                ) : msg.content || !msg.streaming ? (
                  <div className="group relative w-full min-w-0 max-w-[96%] max-md:max-w-full rounded-2xl rounded-tl-sm border border-border bg-surface-2/70 px-4 py-3 text-text">
                    <MarkdownMessage content={msg.content} />
                    {msg.streaming ? (
                      <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted">
                        <Loader2 className="h-3 w-3 animate-spin text-accent" />
                        <span>Writing…</span>
                      </div>
                    ) : (
                      <div className="mt-2 flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => void handleCopy(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted transition hover:bg-surface hover:text-text max-md:min-h-10 max-md:px-3"
                          title="Copy response"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="h-3 w-3 text-success" />
                              <span className="text-success">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}

                {/* Clickable Navigation Chips */}
                {msg.role === "assistant" && msg.navigation && msg.navigation.length > 0 && (
                  <div className="flex max-w-[96%] flex-wrap gap-1.5">
                    {msg.navigation.map((nav) => (
                      <button
                        key={`${nav.to}:${nav.label}`}
                        type="button"
                        onClick={() => handleNavigate(nav.to)}
                        className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-accent transition hover:border-accent hover:bg-surface-2 max-md:min-h-10"
                      >
                        <span>{nav.label}</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    ))}
                  </div>
                )}

                {/* Compact Multi-Step Process Stepper */}
                {msg.role === "assistant" && msg.plan && msg.plan.steps.length > 1 && (
                  <ProcessPlanStepper plan={msg.plan} />
                )}

                {/* Interactive Proposed Action Card */}
                {msg.role === "assistant" && msg.proposal && (
                  <ProposalCard
                    proposal={msg.proposal}
                    state={msg.actionState ?? { status: "pending" }}
                    unitId={unit?.id}
                    onConfirm={(stepUp) => void handleConfirm(msg.id, msg.proposal!, stepUp)}
                    onCancel={() => handleCancelAction(msg.id, msg.proposal!)}
                    onNavigate={handleNavigate}
                  />
                )}

                {/* One-tap answers, only for the question still open */}
                {msg.role === "assistant" && enabled && !isStreaming && msg.id === messages[messages.length - 1]?.id && msg.quickReplies && (
                  <div className="flex max-w-full flex-wrap gap-2" role="group" aria-label="Quick replies">
                    {msg.quickReplies.map((q) => (
                      <button
                        key={q.label}
                        type="button"
                        onClick={() => void handleSend(q.prompt)}
                        className="inline-flex min-h-8 max-w-full items-center rounded-full border border-[var(--cx-module)]/45 bg-[var(--cx-module)]/10 px-3.5 py-1 text-left text-xs font-medium text-text transition hover:bg-[var(--cx-module)]/20 max-md:min-h-11 max-md:text-sm"
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className={`border-t border-border/80 bg-surface px-4 py-3.5 max-md:px-2.5 max-md:py-2 ${
          sheet ? "max-md:pb-[calc(env(safe-area-inset-bottom)+0.5rem)]" : ""
        }`}
      >
        <div className="flex items-end gap-2 rounded-2xl border border-border-strong/80 bg-surface-2/70 p-2 shadow-[0_0_32px_-6px_color-mix(in_srgb,var(--cx-module)_35%,transparent)] transition focus-within:border-[var(--cx-module)]/65 focus-within:ring-2 focus-within:ring-[var(--cx-module)]/20">
          <textarea
            ref={textareaRef}
            rows={1}
            aria-label="Ask Centra AI"
            data-plain-focus
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onFocus={() => setIsComposerFocused(true)}
            onBlur={() => setIsComposerFocused(false)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            disabled={!enabled || isStreaming}
            placeholder={enabled ? animatedPlaceholder || "Ask Centra AI anything…" : "Centra AI is disabled"}
            className="max-h-32 min-h-[2.25rem] min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 max-md:min-h-11 max-md:py-2.5 max-md:text-base text-sm text-text placeholder:text-muted focus:outline-none disabled:opacity-50"
          />
          {isStreaming ? (
            <button
              type="button"
              onClick={stopStreaming}
              aria-label="Stop generating"
              title="Stop generating"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-text transition hover:border-danger/50 hover:text-danger active:translate-y-[0.5px] max-md:h-11 max-md:w-11"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!enabled || !input.trim()}
              aria-label="Send message"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-white transition hover:bg-primary-hover active:translate-y-[0.5px] disabled:opacity-40 max-md:h-11 max-md:w-11"
            >
              <Send className="h-4 w-4" />
            </button>
          )}
        </div>
      </form>

      <AiRunsDialog
        open={runsOpen}
        onOpenChange={setRunsOpen}
        isAdmin={canManage}
        unitId={unit?.id}
      />
    </>
  );

  if (embedded) {
    return (
      <section
        aria-label="Centra AI Assistant"
        className="flex h-full min-h-[540px] flex-col overflow-hidden rounded-xl border border-border/80 bg-surface text-text"
      >
        {panelInner}
      </section>
    );
  }

  if (docked) {
    if (!open) return null;
    return (
      <aside
        aria-label="Centra AI Assistant"
        style={{ "--ai-panel-width": `${panelWidth}px` } as React.CSSProperties}
        className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[400px] flex-col border-l border-border bg-surface text-text shadow-2xl md:relative md:inset-auto md:z-auto md:w-[var(--ai-panel-width)] md:max-w-none md:shrink-0 md:shadow-none"
      >
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize Centra AI panel"
          aria-valuemin={MIN_PANEL_WIDTH}
          aria-valuemax={MAX_PANEL_WIDTH}
          aria-valuenow={panelWidth}
          tabIndex={0}
          onPointerDown={handleResizeStart}
          onDoubleClick={() => {
            setPanelWidth(DEFAULT_PANEL_WIDTH);
            savePanelWidth(DEFAULT_PANEL_WIDTH);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              const delta = e.key === "ArrowLeft" ? 20 : -20;
              setPanelWidth((prev) => {
                const next = clampPanelWidth(prev + delta);
                savePanelWidth(next);
                return next;
              });
            }
          }}
          title="Drag to resize · Double-click to reset"
          className={`absolute inset-y-0 left-0 z-20 hidden w-[4px] cursor-col-resize transition-colors hover:bg-[var(--cx-module)]/60 focus-visible:bg-[var(--cx-module)]/70 focus-visible:outline-none md:block ${
            isResizing ? "bg-[var(--cx-module)]/70" : "bg-transparent"
          }`}
        />
        {panelInner}
      </aside>
    );
  }

  const isControlled = controlledOpen !== undefined;

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      {!isControlled && (
        <Dialog.Trigger asChild>
          <button
            type="button"
            aria-label="Open Centra AI Assistant"
            className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-primary px-3.5 py-2 text-xs font-medium text-white shadow-lg ring-1 ring-black/10 transition hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <MessageSquareText className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">Centra AI</span>
          </button>
        </Dialog.Trigger>
      )}
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content className="fixed inset-x-0 top-0 z-50 flex h-[100dvh] w-full flex-col overflow-hidden bg-surface pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] text-text focus:outline-none md:inset-x-auto md:left-1/2 md:top-1/2 md:h-[min(680px,86vh)] md:w-[calc(100vw-2rem)] md:max-w-2xl md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border md:border-border-strong md:shadow-2xl">
          <Dialog.Title className="sr-only">Centra AI</Dialog.Title>
          <Dialog.Description className="sr-only">Private workspace agent</Dialog.Description>
          {panelInner}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function CapabilityShelf({
  moduleName,
  items,
  onSelect,
  onClose,
}: {
  moduleName: ModuleCapabilities["module"];
  items: CapabilityItem[];
  onSelect: (prompt: string) => void;
  onClose?: () => void;
}) {
  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-2 px-5 py-2">
        <span className="text-[11px] font-semibold text-muted">What I can do here</span>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-[var(--cx-module)]">{moduleName}</span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Hide capabilities"
              className="inline-flex h-5 w-5 items-center justify-center rounded text-muted transition hover:bg-surface-2 hover:text-text max-md:h-10 max-md:w-10"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
      <div className="divide-y divide-border border-y border-border">
        {items.map((item) => (
          <button
            key={item.title}
            type="button"
            onClick={() => onSelect(item.prompt)}
            className="group flex w-full items-center justify-between gap-3 px-5 py-2.5 text-left transition-colors hover:bg-surface-2/70 focus-visible:bg-surface-2/70 focus-visible:outline-none active:translate-y-[0.5px]"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-text">{item.title}</p>
              <p className="truncate text-xs text-muted">{item.hint}</p>
            </div>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted transition-colors group-hover:text-[var(--cx-module)]" />
          </button>
        ))}
      </div>
    </div>
  );
}

function AgentStepsAccordion({ steps }: { steps: AiToolTraceItem[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="w-full max-w-[96%]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-muted transition hover:border-accent/50 hover:text-text max-md:min-h-10"
      >
        <Wrench className="h-3 w-3 text-accent" />
        <span>
          Ran {steps.length} agent step{steps.length === 1 ? "" : "s"}
        </span>
        {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
      </button>

      {expanded && (
        <div className="mt-1.5 space-y-1.5 rounded-xl border border-border bg-surface px-3 py-2.5 text-xs">
          {steps.map((step, idx) => (
            <div key={`${step.tool}-${idx}`} className="flex items-start gap-2">
              <span
                className={`mt-1 h-2 w-2 shrink-0 rounded-full ${step.ok ? "bg-success" : "bg-danger"}`}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <span className="font-medium text-text">{step.label}</span>
                <span className="mx-1.5 text-muted">·</span>
                <span className="text-muted">{step.summary}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ProcessPlanStepper({ plan }: { plan: AiProcessPlan }) {
  const doneCount = plan.steps.filter((s) => s.status === "done").length;
  const total = plan.steps.length;
  return (
    <div
      aria-label="Process progress"
      className="w-full max-w-[96%] rounded-xl border border-border bg-surface px-3 py-2.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-muted">
        <span>Process</span>
        <span className="tabular-nums">
          {doneCount} of {total} done
        </span>
      </div>
      <ol className="mt-2 space-y-1.5">
        {plan.steps.map((step, idx) => (
          <li key={`${step.title}-${idx}`} className="flex items-start gap-2 text-xs">
            {step.status === "done" ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
            ) : step.status === "current" ? (
              <span
                className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[var(--cx-module)] ring-2 ring-[var(--cx-module)]/25"
                aria-hidden="true"
              />
            ) : (
              <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted/60" aria-hidden="true" />
            )}
            <span
              className={`min-w-0 flex-1 break-words leading-snug ${
                step.status === "current"
                  ? "font-medium text-text"
                  : step.status === "done"
                    ? "text-muted line-through decoration-border-strong"
                    : "text-muted"
              }`}
            >
              {step.title}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function LiveProgressBanner({ status, steps }: { status: string | null; steps: LiveStep[] }) {
  return (
    <div className="w-full max-w-[96%] rounded-xl border border-border bg-surface-2/70 px-3.5 py-2.5 text-xs">
      {status && (
        <div className="flex items-center gap-2 text-text">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
          <span className="truncate font-medium">{status}</span>
        </div>
      )}
      {steps.length > 0 && (
        <ul className={`${status ? "mt-2 border-t border-border/70 pt-2" : ""} space-y-1`}>
          {steps.map((step, idx) => (
            <li key={`${step.step}-${step.tool}-${idx}`} className="flex items-center gap-2 text-[11px]">
              {step.status === "running" ? (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
              ) : step.status === "done" ? (
                <CheckCircle2 className="h-3 w-3 shrink-0 text-success" />
              ) : (
                <XCircle className="h-3 w-3 shrink-0 text-warn" />
              )}
              <span className="font-medium text-text">{step.label}</span>
              {step.summary && <span className="truncate text-muted">· {step.summary}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PreviewDetails({ preview }: { preview: AiPreview }) {
  const nextText = preview.nextStep || preview.next;
  return (
    <>
      {preview.summary && <p className="mt-1.5 text-xs leading-relaxed text-muted">{preview.summary}</p>}

      {preview.lines.length > 0 && (
        <dl className="mt-2.5 space-y-1.5 text-xs">
          {preview.lines.map((line, i) => (
            <div key={`${line.label}-${i}`} className="flex gap-2">
              <dt className="w-24 shrink-0 text-muted">{line.label}</dt>
              <dd className="min-w-0 flex-1 whitespace-pre-wrap break-words font-medium text-text">{line.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {preview.externalMessage && (
        <div className="mt-2.5 rounded-lg border border-border-strong bg-surface-2/60 p-2.5 text-xs">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-text">
            <Mail className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span>Exact message to be sent</span>
          </div>
          <div className="mt-1.5 space-y-1 text-[11px]">
            <div className="flex gap-1.5">
              <span className="shrink-0 font-medium text-muted">To:</span>
              <span className="min-w-0 flex-1 break-words text-text">
                {preview.externalMessage.recipients.join(", ")}
              </span>
            </div>
            {preview.externalMessage.subject && (
              <div className="flex gap-1.5">
                <span className="shrink-0 font-medium text-muted">Subject:</span>
                <span className="min-w-0 flex-1 break-words font-medium text-text">
                  {preview.externalMessage.subject}
                </span>
              </div>
            )}
          </div>
          <div className="mt-2 whitespace-pre-wrap break-words rounded-md border border-border bg-surface px-2.5 py-2 text-xs leading-relaxed text-text">
            {preview.externalMessage.body}
          </div>
        </div>
      )}

      {preview.warnings && preview.warnings.length > 0 && (
        <div className="mt-2.5 space-y-1">
          {preview.warnings.map((w, idx) => (
            <div
              key={idx}
              className="flex items-start gap-1.5 rounded-lg border border-warn/30 bg-warn-bg px-2.5 py-1.5 text-xs text-warn"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1">{w}</span>
            </div>
          ))}
        </div>
      )}

      {nextText && <p className="mt-2 text-xs text-muted">{nextText}</p>}
    </>
  );
}

function ProposalCard({
  proposal,
  state,
  unitId,
  onConfirm,
  onCancel,
  onNavigate,
}: {
  proposal: AiProposal;
  state: ActionState;
  unitId?: string;
  onConfirm: (stepUp?: Pick<AiConfirmRequest, "totpCode" | "passkey">) => void;
  onCancel: () => void;
  onNavigate: (to: string) => void;
}) {
  const [totpCode, setTotpCode] = useState("");
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);

  const icon = (() => {
    switch (proposal.kind) {
      case "create_task":
        return <ListChecks className="h-4 w-4 shrink-0 text-accent" />;
      case "log_timesheet":
        return <Clock3 className="h-4 w-4 shrink-0 text-accent" />;
      case "draft_invoice":
      case "draft_quote":
        return <FileText className="h-4 w-4 shrink-0 text-accent" />;
      case "request_training":
        return <GraduationCap className="h-4 w-4 shrink-0 text-accent" />;
      case "submit_leave_request":
      case "decide_leave_request":
        return <CalendarDays className="h-4 w-4 shrink-0 text-accent" />;
      case "send_invoice_reminder":
      case "send_rfq_to_suppliers":
        return <Mail className="h-4 w-4 shrink-0 text-accent" />;
      default:
        return <MessageSquareText className="h-4 w-4 shrink-0 text-accent" />;
    }
  })();

  // What the card shows is built by the server from the stored proposal, not written by the model.
  const { preview } = proposal;
  const isDecision = proposal.tier === "T3";
  const submits = proposal.tier === "T2";
  const needsStepUp =
    proposal.needsStepUp || (state.status === "pending" && Boolean(state.stepUpError));
  const allowedMethods = state.status === "pending" ? state.methods : undefined;
  const canUseTotp = !allowedMethods || allowedMethods.includes("totp");
  const canUsePasskey =
    browserSupportsWebAuthn() && (!allowedMethods || allowedMethods.includes("passkey"));

  const tierLabel = isDecision
    ? "Decision · Step-up"
    : preview.externalMessage
      ? "Sends outside · Step-up"
      : submits
        ? "Goes to others"
        : "Draft, yours";

  const cleanCode = totpCode.replace(/\D/g, "").slice(0, 6);

  const handleTotpSubmit = () => {
    if (cleanCode.length !== 6) return;
    setPasskeyError(null);
    onConfirm({ totpCode: cleanCode });
  };

  const handlePasskeyStepUp = async () => {
    if (passkeyBusy) return;
    setPasskeyBusy(true);
    setPasskeyError(null);
    try {
      const { options, challengeId } = await getAiStepUpPasskeyOptions(unitId);
      const response = await startAuthentication({
        optionsJSON: options as unknown as Parameters<typeof startAuthentication>[0]["optionsJSON"],
      });
      onConfirm({
        passkey: {
          challengeId,
          response: response as unknown as Record<string, unknown>,
        },
      });
    } catch (err) {
      setPasskeyError(
        err instanceof Error && err.name === "NotAllowedError"
          ? "Passkey prompt was cancelled. Try again or use your 6-digit authenticator code."
          : err instanceof Error
            ? err.message
            : "Could not verify with passkey.",
      );
    } finally {
      setPasskeyBusy(false);
    }
  };

  return (
    <div className="w-full min-w-0 max-w-[96%] rounded-xl border border-border-strong bg-surface p-3.5 shadow-sm [overflow-wrap:anywhere] max-md:max-w-full max-md:p-3">
      <div className="flex items-center gap-2 text-xs font-semibold text-text">
        {icon}
        <span className="min-w-0 flex-1 truncate">{preview.title}</span>
        <span
          className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
            needsStepUp ? "bg-warn-bg text-warn" : "bg-surface-2 text-muted"
          }`}
        >
          {tierLabel}
        </span>
      </div>

      <PreviewDetails preview={preview} />

      {/* Footer / Status */}
      <div className="mt-3 flex flex-col gap-2">
        {state.status === "pending" && needsStepUp && (
          <div className="rounded-lg border border-border bg-surface-2/60 p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-text">
              <Lock className="h-3.5 w-3.5 shrink-0 text-warn" />
              <span>Confirm your identity to continue</span>
            </div>
            {(state.stepUpError || passkeyError) && (
              <p className="mt-1.5 text-xs text-danger">{passkeyError || state.stepUpError}</p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {canUseTotp && (
                <div className="flex flex-1 items-center gap-1.5">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={cleanCode}
                    onChange={(e) => {
                      setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                      if (passkeyError) setPasskeyError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleTotpSubmit();
                      }
                    }}
                    aria-label="6-digit authenticator code"
                    placeholder="6-digit code"
                    className="h-8 w-28 max-md:h-11 max-md:text-base rounded-lg border border-border-strong bg-surface px-2.5 font-mono text-xs tabular-nums tracking-[0.2em] text-text placeholder:tracking-normal placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={cleanCode.length !== 6 || passkeyBusy}
                    onClick={handleTotpSubmit}
                    className="inline-flex h-8 max-md:h-11 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-white transition hover:bg-primary-hover disabled:opacity-40"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Verify &amp; confirm
                  </button>
                </div>
              )}
              {canUsePasskey && (
                <button
                  type="button"
                  disabled={passkeyBusy}
                  onClick={() => void handlePasskeyStepUp()}
                  className="inline-flex h-8 max-md:h-11 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-2.5 text-xs font-medium text-text transition hover:bg-surface-2 disabled:opacity-50"
                >
                  {passkeyBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                  ) : (
                    <KeyRound className="h-3.5 w-3.5 text-accent" />
                  )}
                  <span>Use passkey</span>
                </button>
              )}
              <button
                type="button"
                disabled={passkeyBusy}
                onClick={onCancel}
                className="inline-flex h-8 max-md:h-11 items-center gap-1 rounded-lg border border-border bg-surface-2 px-2.5 text-xs font-medium text-muted transition hover:text-text"
              >
                Decline
              </button>
            </div>
          </div>
        )}

        {state.status === "pending" && !needsStepUp && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onConfirm()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-white transition hover:bg-primary-hover max-md:min-h-11 max-md:px-4"
            >
              <Check className="h-3.5 w-3.5" />
              {submits ? "Confirm & submit" : "Confirm"}
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-2 px-3 py-1.5 text-xs font-medium text-muted transition hover:text-text max-md:min-h-11 max-md:px-4"
            >
              Decline
            </button>
          </div>
        )}

        {state.status === "confirming" && (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            Working…
          </span>
        )}

        {state.status === "confirmed" && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg bg-success-bg px-2.5 py-1.5 text-xs text-success">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              {state.message}
            </span>
            {state.link && (
              <button
                type="button"
                onClick={() => onNavigate(state.link!)}
                className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2 max-md:min-h-10"
              >
                Open
                <ArrowUpRight className="h-3 w-3" />
              </button>
            )}
          </div>
        )}

        {state.status === "cancelled" && (
          <span className="inline-flex items-center gap-1 text-xs text-muted">
            <XCircle className="h-3.5 w-3.5" />
            Declined. No changes made
          </span>
        )}

        {state.status === "expired" && (
          <span className="inline-flex items-center gap-1 text-xs text-muted">
            <Clock3 className="h-3.5 w-3.5" />
            {state.message} Ask again for a fresh one.
          </span>
        )}

        {state.status === "changed" && (
          <div className="flex w-full flex-col gap-2">
            <div className="flex items-start gap-1.5 rounded-lg border border-warn/30 bg-warn-bg px-2.5 py-2 text-xs text-warn">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{state.message}</span>
            </div>
            {state.updatedPreview && (
              <div className="rounded-lg border border-border bg-surface-2/50 p-2.5">
                <p className="text-[11px] font-semibold text-text">
                  Latest version · {state.updatedPreview.title}
                </p>
                <PreviewDetails preview={state.updatedPreview} />
              </div>
            )}
            <p className="text-[11px] text-muted">Ask Centra AI again if you want to prepare a fresh confirmation.</p>
          </div>
        )}

        {state.status === "error" && (
          <div className="flex w-full flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-danger-bg px-2.5 py-1.5 text-xs text-danger">
              <span>{state.message}</span>
              {state.link && (
                <button
                  type="button"
                  onClick={() => onNavigate(state.link!)}
                  className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2 max-md:min-h-10"
                >
                  {state.linkLabel || "Open"}
                  <ArrowUpRight className="h-3 w-3" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              {!needsStepUp && (
                <button
                  type="button"
                  onClick={() => onConfirm()}
                  className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-white hover:bg-primary-hover max-md:min-h-11"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                onClick={onCancel}
                className="rounded-md border border-border px-2.5 py-1 text-xs text-muted hover:text-text max-md:min-h-11"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>
      <p className="mt-2 text-[10px] text-muted">Recorded under your name as done with Centra AI.</p>
    </div>
  );
}
