// Used when the Workers AI binding is missing (local development, tests): fixed how-to answers.
import type { AiToolTraceItem } from "@finance-desk/contracts";
import type { AgentRuntimeContext } from "./context";
import { toolGetWorkspaceOverview, toolListTasks, toolSearchExpenses } from "./tools-read";

/** Graceful local fallback when env.AI is unbound (e.g. local dev or unit tests). */
export async function fallbackReply(
  lastUserMessage: string,
  ctx: AgentRuntimeContext,
): Promise<{
  reply: string;
  navigation?: Array<{ label: string; to: string }>;
  toolTrace: AiToolTraceItem[];
}> {
  const q = lastUserMessage.toLowerCase();
  if (q.includes("expense") || q.includes("expenditure")) {
    const res = await toolSearchExpenses(ctx, { status: "pending" });
    return {
      reply:
        "### Submitting & Reviewing Expenses\n\nTo submit an expense, open **Expenditure**, click **New Request**, attach your receipt, and submit it for approval.\n\n*(Cloudflare Workers AI is not bound in this local environment.)*",
      navigation: [{ label: "Open Expenditure", to: "/finance/expenditure" }],
      toolTrace: [res.trace],
    };
  }
  if (q.includes("id card") || q.includes("staff id")) {
    return {
      reply:
        "### Staff ID Cards\n\nYou can view your own record under **My Record**, or HR officers can print staff ID cards from **HR People** by opening an employee's record.\n\n*(Cloudflare Workers AI is not bound in this local environment.)*",
      navigation: [
        { label: "My Record", to: "/hr/me" },
        { label: "HR People", to: "/hr/people" },
      ],
      toolTrace: [],
    };
  }
  if (q.includes("timesheet") || q.includes("hours")) {
    return {
      reply:
        "### Logging Timesheets\n\nYou can log your daily or weekly hours under **Timesheets** and submit the week when ready.\n\n*(Cloudflare Workers AI is not bound in this local environment.)*",
      navigation: [{ label: "Open Timesheets", to: "/hr/timesheets" }],
      toolTrace: [],
    };
  }
  if (q.includes("task")) {
    const res = await toolListTasks(ctx, { mineOnly: true, status: "open" });
    const data = res.data as { count?: number; tasks?: Array<{ title: string }> };
    const summary = data.count
      ? `You currently have **${data.count}** open task(s):\n\n${(data.tasks ?? []).map((t) => `- ${t.title}`).join("\n")}`
      : "You have no open tasks assigned right now.";
    return {
      reply: `### Your Tasks\n\n${summary}\n\n*(Cloudflare Workers AI is not bound in this local environment.)*`,
      navigation: [{ label: "All Tasks", to: "/projects/tasks" }],
      toolTrace: [res.trace],
    };
  }
  const overview = await toolGetWorkspaceOverview(ctx);
  return {
    reply:
      "Centra AI requires the Cloudflare Workers AI binding (`env.AI`) to answer open-ended questions. In the meantime, you can jump directly to your tasks, timesheets, or expenses below.",
    navigation: [
      { label: "All Tasks", to: "/projects/tasks" },
      { label: "Timesheets", to: "/hr/timesheets" },
      { label: "Expenditure", to: "/finance/expenditure" },
    ],
    toolTrace: [overview.trace],
  };
}
