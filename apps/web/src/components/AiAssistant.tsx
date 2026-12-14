import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { AiChatMessage, AiNavLink, AiProposedAction, AiToolTraceItem } from "@finance-desk/contracts";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  ArrowUpRight,
  Calendar,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  Copy,
  FileText,
  ListChecks,
  Loader2,
  MessageSquare,
  Power,
  Send,
  ShieldCheck,
  Sparkles,
  SquarePen,
  Trash2,
  User,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAiChat, useAiConfirm, useAiStatus, useToggleAiSettings } from "@/lib/ai";
import { ApiError } from "@/lib/api";
import { useCurrentUnit, useMe } from "@/lib/session";
import { toast } from "@/lib/toast";
import { MarkdownMessage } from "./MarkdownMessage";

type ActionState =
  | { status: "pending" }
  | { status: "confirming" }
  | { status: "confirmed"; message: string; link?: string }
  | { status: "cancelled" }
  | { status: "error"; message: string; link?: string };

interface UiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  navigation?: AiNavLink[];
  proposedAction?: AiProposedAction;
  toolTrace?: AiToolTraceItem[];
  actionState?: ActionState;
}

const AI_WIDTH_STORAGE_KEY = "centra.ai.width.v1";
const AI_HISTORY_STORAGE_KEY = "centra.ai.history.v1";
const MAX_SAVED_CONVERSATIONS = 20;
const DEFAULT_PANEL_WIDTH = 390;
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
      messages: c.messages.map((m) =>
        m.actionState?.status === "confirming" ? { ...m, actionState: { status: "pending" as const } } : m,
      ),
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

function priorityBadge(priority?: "low" | "medium" | "high" | "urgent"): string {
  switch (priority) {
    case "urgent":
      return "Urgent (P0)";
    case "high":
      return "High (P1)";
    case "low":
      return "Low (P3)";
    default:
      return "Normal (P2)";
  }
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
  const [panelWidth, setPanelWidth] = useState<number>(loadPanelWidth);
  const [isResizing, setIsResizing] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  const me = useMe().data;
  const unit = useCurrentUnit();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const isAdmin = (me?.units ?? []).some((u) => u.role === "admin");
  const { data: status } = useAiStatus(unit?.id);
  const chatMutation = useAiChat();
  const confirmMutation = useAiConfirm();
  const toggleMutation = useToggleAiSettings(unit?.id);

  const enabled = status?.enabled ?? true;
  const privacyNote = status?.privacyNote || "Private · Cloudflare Workers AI · Vault excluded";

  const typewriterPrompts = useMemo(() => typewriterPromptsFor(pathname), [pathname]);
  const shouldAnimatePlaceholder =
    enabled && !isComposerFocused && input.length === 0 && !chatMutation.isPending && (embedded || open);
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

  const startNewConversation = useCallback(() => {
    setActiveConversationId(null);
    setMessages([]);
    setShowCapabilities(false);
    textareaRef.current?.focus();
  }, []);

  const selectConversation = useCallback((conv: SavedConversation) => {
    setActiveConversationId(conv.id);
    setMessages(conv.messages);
    setShowCapabilities(false);
  }, []);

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
  }, [messages, chatMutation.isPending, open, embedded]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 128)}px`;
  }, [input]);

  useEffect(() => {
    return () => {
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
  if (status && !status.enabled && !isAdmin) {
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

  const handleSend = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || chatMutation.isPending || !enabled) return;

    const convId = activeConversationId ?? crypto.randomUUID();
    if (!activeConversationId) setActiveConversationId(convId);

    const userMsg: UiMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: text,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setShowCapabilities(false);
    persistConversation(convId, nextHistory, deriveConversationTitle(text));
    if (!textOverride) setInput("");

    const wireMessages: AiChatMessage[] = nextHistory.slice(-12).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    try {
      const res = await chatMutation.mutateAsync({
        messages: wireMessages,
        currentPath: pathname,
        unitId: unit?.id,
      });

      const assistantMsg: UiMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: res.reply,
        navigation: res.navigation,
        proposedAction: res.proposedAction,
        toolTrace: res.toolTrace ?? [],
        actionState: res.proposedAction ? { status: "pending" } : undefined,
      };
      setMessages((prev) => {
        const updated = [...prev, assistantMsg];
        persistConversation(convId, updated);
        return updated;
      });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Could not reach Centra AI. Please try again.";
      setMessages((prev) => {
        const updated = [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: "assistant" as const,
            content: msg,
          },
        ];
        persistConversation(convId, updated);
        return updated;
      });
    }
  };

  const updateActionState = (msgId: string, actionState: ActionState) => {
    setMessages((prev) => {
      const updated = prev.map((m) => (m.id === msgId ? { ...m, actionState } : m));
      if (activeConversationId) persistConversation(activeConversationId, updated);
      return updated;
    });
  };

  const handleConfirm = async (msgId: string, action: AiProposedAction) => {
    if (action.kind === "navigate") {
      updateActionState(msgId, { status: "confirmed", message: `Opened ${action.label}`, link: action.to });
      handleNavigate(action.to);
      return;
    }

    updateActionState(msgId, { status: "confirming" });
    try {
      const res = await confirmMutation.mutateAsync({
        action,
        unitId: unit?.id,
      });
      if (res.ok) {
        updateActionState(msgId, {
          status: "confirmed",
          message: res.message,
          link: res.link,
        });
        toast(res.message);
      } else {
        updateActionState(msgId, {
          status: "error",
          message: res.message,
          link: res.link,
        });
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Could not execute that action.";
      updateActionState(msgId, { status: "error", message: msg });
    }
  };

  const handleCancelAction = (msgId: string) => {
    updateActionState(msgId, { status: "cancelled" });
  };

  const handleToggleEnabled = async () => {
    try {
      const next = await toggleMutation.mutateAsync(!enabled);
      toast(next.enabled ? "Centra AI enabled" : "Centra AI disabled");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not update Centra AI setting");
    }
  };

  const panelInner = (
    <>
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--cx-module)]/12 text-[var(--cx-module)]">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-1.5 py-1 text-left text-[13px] font-semibold tracking-tight text-text transition hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
                className="z-50 w-[264px] overflow-hidden rounded-xl border border-border-strong bg-surface p-1 text-text shadow-xl"
              >
                <DropdownMenu.Item
                  onSelect={startNewConversation}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-text outline-none transition hover:bg-surface-2 focus:bg-surface-2"
                >
                  <SquarePen className="h-3.5 w-3.5 shrink-0 text-[var(--cx-module)]" />
                  <span>New conversation</span>
                </DropdownMenu.Item>

                {history.length > 0 && (
                  <>
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                      Recent
                    </div>
                    <div className="max-h-[240px] overflow-y-auto">
                      {history.map((conv) => {
                        const isActive = conv.id === activeConversationId;
                        return (
                          <DropdownMenu.Item
                            key={conv.id}
                            onSelect={() => selectConversation(conv)}
                            className={`group flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs outline-none transition hover:bg-surface-2 focus:bg-surface-2 ${
                              isActive ? "bg-surface-2/80 font-medium text-text" : "text-text/90"
                            }`}
                          >
                            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-muted" />
                            <span className="min-w-0 flex-1 truncate">{conv.title}</span>
                            <span className="shrink-0 text-[10.5px] tabular-nums text-muted group-hover:hidden">
                              {formatHistoryTime(conv.updatedAt)}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => deleteConversation(e, conv.id)}
                              aria-label="Delete conversation"
                              title="Delete conversation"
                              className="hidden h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-surface hover:text-danger group-hover:inline-flex"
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
              className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px] font-medium transition active:translate-y-[0.5px] ${
                showCapabilities
                  ? "border-[var(--cx-module)]/50 bg-surface-2 text-text"
                  : "border-border bg-surface-2/60 text-muted hover:text-text"
              }`}
            >
              <Zap className="h-3 w-3 shrink-0 text-[var(--cx-module)]" />
              <span className="hidden sm:inline">Capabilities</span>
            </button>
          )}
          <button
            type="button"
            onClick={startNewConversation}
            title="New conversation"
            aria-label="New conversation"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-surface-2/70 text-muted transition hover:text-text active:translate-y-[0.5px]"
          >
            <SquarePen className="h-3.5 w-3.5" />
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => void handleToggleEnabled()}
              disabled={toggleMutation.isPending}
              title={enabled ? "Disable Centra AI for this company" : "Enable Centra AI for this company"}
              className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-[11px] font-medium transition ${
                enabled ? "border-border bg-surface-2 text-muted hover:text-text" : "border-warn/30 bg-warn-bg text-warn"
              }`}
            >
              <Power className="h-3 w-3 shrink-0" />
              <span>{enabled ? "On" : "Off"}</span>
            </button>
          )}
          {!embedded && (
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Centra AI"
              title="Close Centra AI"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted transition hover:bg-surface-2 hover:text-text"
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
        {unit && <span className="hidden shrink-0 text-[10.5px] text-muted/80 sm:inline">{unit.name}</span>}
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
      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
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
              <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-xl border border-border/80 bg-surface-2/80 text-[var(--cx-module)] shadow-sm">
                <Sparkles className="h-4 w-4" />
              </div>
              <h3 className="max-w-[300px] text-[16px] font-semibold leading-snug tracking-[-0.02em] text-text">
                What would you like to understand about your workspace today?
              </h3>
              <button
                type="button"
                onClick={() => setShowCapabilities((v) => !v)}
                aria-expanded={showCapabilities}
                className={`mt-4 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-medium transition active:translate-y-[0.5px] ${
                  showCapabilities
                    ? "border-[var(--cx-module)]/50 bg-[var(--cx-module)]/10 text-text"
                    : "border-border bg-surface-2/60 text-muted hover:border-border-strong hover:text-text"
                }`}
              >
                <Zap className="h-3 w-3 shrink-0 text-[var(--cx-module)]" />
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
          <div className="flex flex-col gap-5 px-5 py-5">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col gap-2 ${msg.role === "user" ? "items-end" : "items-start"}`}
              >
                {/* Agent Steps Accordion */}
                {msg.role === "assistant" && msg.toolTrace && msg.toolTrace.length > 0 && (
                  <AgentStepsAccordion steps={msg.toolTrace} />
                )}

                {msg.role === "user" ? (
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm leading-relaxed text-white shadow-sm">
                    {msg.content}
                  </div>
                ) : (
                  <div className="group relative w-full max-w-[96%] rounded-2xl rounded-tl-sm border border-border bg-surface-2/70 px-4 py-3 text-text">
                    <MarkdownMessage content={msg.content} />
                    <div className="mt-2 flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => void handleCopy(msg.id, msg.content)}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted transition hover:bg-surface hover:text-text"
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
                  </div>
                )}

                {/* Clickable Navigation Chips */}
                {msg.role === "assistant" && msg.navigation && msg.navigation.length > 0 && (
                  <div className="flex max-w-[96%] flex-wrap gap-1.5">
                    {msg.navigation.map((nav) => (
                      <button
                        key={`${nav.to}:${nav.label}`}
                        type="button"
                        onClick={() => handleNavigate(nav.to)}
                        className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-accent transition hover:border-accent hover:bg-surface-2"
                      >
                        <span>{nav.label}</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    ))}
                  </div>
                )}

                {/* Interactive Proposed Action Card */}
                {msg.role === "assistant" && msg.proposedAction && (
                  <ProposedActionCard
                    action={msg.proposedAction}
                    state={msg.actionState ?? { status: "pending" }}
                    onConfirm={() => void handleConfirm(msg.id, msg.proposedAction!)}
                    onCancel={() => handleCancelAction(msg.id)}
                    onNavigate={handleNavigate}
                  />
                )}
              </div>
            ))}

            {chatMutation.isPending && (
              <div className="flex items-center gap-2.5 self-start rounded-2xl rounded-tl-sm border border-border bg-surface-2/80 px-4 py-3 text-xs text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                <span className="animate-pulse">Thinking &amp; running workspace tools…</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className="border-t border-border/80 bg-surface px-4 py-3.5"
      >
        <div className="flex items-end gap-2 rounded-2xl border border-border-strong/80 bg-surface-2/70 p-2 shadow-[0_0_32px_-6px_color-mix(in_srgb,var(--cx-module)_35%,transparent)] transition focus-within:border-[var(--cx-module)]/65 focus-within:ring-2 focus-within:ring-[var(--cx-module)]/20">
          <textarea
            ref={textareaRef}
            rows={1}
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
            disabled={!enabled || chatMutation.isPending}
            placeholder={enabled ? animatedPlaceholder || "Ask Centra AI anything…" : "Centra AI is disabled"}
            className="max-h-32 min-h-[2.25rem] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-text placeholder:text-muted focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!enabled || chatMutation.isPending || !input.trim()}
            aria-label="Send message"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-white transition hover:bg-primary-hover active:translate-y-[0.5px] disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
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
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">Centra AI</span>
          </button>
        </Dialog.Trigger>
      )}
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex h-[min(680px,86vh)] w-[calc(100vw-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border-strong bg-surface text-text shadow-2xl focus:outline-none">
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
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">What I can do here</span>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-[var(--cx-module)]">{moduleName}</span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Hide capabilities"
              className="inline-flex h-5 w-5 items-center justify-center rounded text-muted transition hover:bg-surface-2 hover:text-text"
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
              <p className="truncate text-[12.5px] font-medium text-text">{item.title}</p>
              <p className="truncate text-[11.5px] text-muted">{item.hint}</p>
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
        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-muted transition hover:border-accent/50 hover:text-text"
      >
        <Zap className="h-3 w-3 text-accent" />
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

function ProposedActionCard({
  action,
  state,
  onConfirm,
  onCancel,
  onNavigate,
}: {
  action: AiProposedAction;
  state: ActionState;
  onConfirm: () => void;
  onCancel: () => void;
  onNavigate: (to: string) => void;
}) {
  const headerMeta = (() => {
    switch (action.kind) {
      case "create_task":
        return { icon: <ListChecks className="h-4 w-4 text-accent" />, title: "Create Task" };
      case "log_timesheet":
        return { icon: <Clock3 className="h-4 w-4 text-accent" />, title: "Log Timesheet Entry" };
      case "draft_invoice":
        return { icon: <FileText className="h-4 w-4 text-accent" />, title: "Draft Invoice" };
      case "draft_leave_request":
        return { icon: <CalendarDays className="h-4 w-4 text-accent" />, title: "Submit Leave Request" };
      case "navigate":
        return { icon: <ArrowUpRight className="h-4 w-4 text-accent" />, title: "Suggested Navigation" };
    }
  })();

  return (
    <div className="w-full max-w-[96%] rounded-xl border border-border-strong bg-surface p-3.5 shadow-sm">
      <div className="flex items-center gap-2 text-xs font-semibold text-text">
        {headerMeta.icon}
        <span>{headerMeta.title}</span>
      </div>

      <div className="mt-2.5 space-y-1.5 text-xs text-muted">
        {action.kind === "create_task" && (
          <>
            <p className="font-medium text-text">{action.title}</p>
            {action.description && <p className="whitespace-pre-wrap">{action.description}</p>}
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              <span className="rounded-md bg-surface-2 px-2 py-0.5 font-medium text-text">
                {priorityBadge(action.priority)}
              </span>
              {action.dueDate && (
                <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 text-text">
                  <Calendar className="h-3 w-3" />
                  Due {action.dueDate}
                </span>
              )}
              {action.assigneeEmail && (
                <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 text-text">
                  <User className="h-3 w-3" />
                  {action.assigneeEmail}
                </span>
              )}
            </div>
          </>
        )}

        {action.kind === "log_timesheet" && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-text">
              <span className="rounded-md bg-surface-2 px-2 py-0.5 font-semibold">{action.hours}h</span>
              <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5">
                <Calendar className="h-3 w-3" />
                {action.workDate}
              </span>
            </div>
            <p className="pt-0.5 text-text">{action.notes}</p>
          </>
        )}

        {action.kind === "draft_invoice" && (
          <>
            <p className="font-medium text-text">Client: {action.clientName}</p>
            <p className="text-text">{action.description}</p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-text">
              <span className="rounded-md bg-surface-2 px-2 py-0.5 font-mono font-semibold">
                {(action.currency || "GHS").toUpperCase()}{" "}
                {((action.quantity ?? 1) * action.unitPrice).toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
              <span className="rounded-md bg-surface-2 px-2 py-0.5 text-muted">
                Qty {action.quantity ?? 1} × {action.unitPrice.toLocaleString()}
              </span>
            </div>
          </>
        )}

        {action.kind === "draft_leave_request" && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-text">
              <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 font-medium">
                <Calendar className="h-3 w-3" />
                {action.startDate} → {action.endDate}
              </span>
            </div>
            <p className="pt-0.5 text-text">{action.reason}</p>
          </>
        )}

        {action.kind === "navigate" && <p className="text-text">{action.label}</p>}
      </div>

      {/* Footer / Status */}
      <div className="mt-3 flex items-center gap-2">
        {state.status === "pending" && (
          <>
            <button
              type="button"
              onClick={onConfirm}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-white transition hover:bg-primary-hover"
            >
              <Check className="h-3.5 w-3.5" />
              {action.kind === "navigate" ? "Open Page" : "Confirm & Execute"}
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-2 px-3 py-1.5 text-xs font-medium text-muted transition hover:text-text"
            >
              Cancel
            </button>
          </>
        )}

        {state.status === "confirming" && (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            Executing…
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
                className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2"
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
            Cancelled — no changes made
          </span>
        )}

        {state.status === "error" && (
          <div className="flex w-full flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-danger-bg px-2.5 py-1.5 text-xs text-danger">
              <span>{state.message}</span>
              {state.link && (
                <button
                  type="button"
                  onClick={() => onNavigate(state.link!)}
                  className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2"
                >
                  Open
                  <ArrowUpRight className="h-3 w-3" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onConfirm}
                className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-white hover:bg-primary-hover"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={onCancel}
                className="rounded-md border border-border px-2.5 py-1 text-xs text-muted hover:text-text"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
