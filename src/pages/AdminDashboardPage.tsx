import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import {
  buildAdminSupportReplyPayload,
  canApplyTicketResponse,
  clearSupportIdempotencyKey,
  getSupportIdempotencyKey,
  updateSupportReplyDraft,
  type SupportReplyDrafts,
} from "../lib/supportIdempotency";

type Section =
  | "Overview" | "Users" | "Businesses" | "Messages" | "Connections"
  | "Support Inbox" | "Verifications" | "Reports & Moderation"
  | "Discovery & Content" | "Analytics" | "Activity Logs"
  | "Security & Permissions" | "Platform Settings" | "Autonomous Engineer" | "Billing Diagnostics";

type TicketStatus = "open" | "in_progress" | "waiting_on_user" | "resolved" | "closed";
type TicketPriority = "low" | "normal" | "high" | "urgent";

interface Ticket {
  id: string;
  ticket_number?: string;
  subject: string;
  message?: string;
  description?: string;
  category?: string;
  status: TicketStatus;
  priority: TicketPriority;
  requester_name?: string;
  requester_email?: string;
  company?: string;
  created_at: string;
  updated_at?: string;
  support_mode?: "ai" | "human" | "human_requested";
  assigned_agent_id?: string | null;
}

interface SupportAgent {
  agent_id: string;
  name: string;
  presence_status: "available" | "away" | "offline";
  last_seen_at: string;
  is_online: boolean;
}

interface Reply {
  id: string;
  message: string;
  sender_id?: string | null;
  sender_name?: string;
  is_admin?: boolean;
  created_at: string;
}

interface AdminUser {
  id: string;
  email: string;
  name: string;
  avatar?: string | null;
  createdAt: string;
  lastSignInAt?: string | null;
  emailConfirmed: boolean;
  suspended: boolean;
  bannedUntil?: string | null;
  isAdmin: boolean;
}

interface Business {
  id: string;
  owner_id: string;
  business_name: string;
  business_type: string;
  industry: string;
  country: string;
  city: string;
  website?: string;
  phone?: string;
  business_description?: string;
  onboarding_completed: boolean;
  is_verified: boolean;
  created_at: string;
  ownerName?: string;
}

interface OverviewStats {
  users: number;
  businesses: number;
  verifiedBusinesses: number;
  unverifiedBusinesses: number;
  connections: number;
  conversations: number;
  messages: number;
  supportTickets: number;
  activeSupportTickets: number;
}

const sections: { name: Section; icon: string; group: string }[] = [
  { name: "Overview", icon: "dashboard", group: "MAIN" },
  { name: "Users", icon: "group", group: "MANAGEMENT" },
  { name: "Businesses", icon: "storefront", group: "MANAGEMENT" },
  { name: "Messages", icon: "forum", group: "MANAGEMENT" },
  { name: "Connections", icon: "hub", group: "MANAGEMENT" },
  { name: "Support Inbox", icon: "support_agent", group: "MANAGEMENT" },
  { name: "Verifications", icon: "verified_user", group: "MANAGEMENT" },
  { name: "Reports & Moderation", icon: "gavel", group: "SAFETY" },
  { name: "Discovery & Content", icon: "explore", group: "SAFETY" },
  { name: "Analytics", icon: "monitoring", group: "INSIGHTS" },
  { name: "Activity Logs", icon: "history", group: "INSIGHTS" },
  { name: "Security & Permissions", icon: "security", group: "SYSTEM" },
  { name: "Platform Settings", icon: "settings", group: "SYSTEM" },
  { name: "Autonomous Engineer", icon: "smart_toy", group: "SYSTEM" },
  { name: "Billing Diagnostics", icon: "payments", group: "SYSTEM" },
];

const statusLabels: Record<TicketStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  waiting_on_user: "Waiting on user",
  resolved: "Resolved",
  closed: "Closed",
};

const priorityLabels: Record<TicketPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

const formatDate = (value?: string) =>
  value ? new Date(value).toLocaleString() : "—";

const initials = (value?: string) =>
  (value || "Admin").split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase();

const statusColor = (status: TicketStatus) => ({
  open: "bg-blue-500/10 text-blue-400",
  in_progress: "bg-amber-500/10 text-amber-400",
  waiting_on_user: "bg-purple-500/10 text-purple-400",
  resolved: "bg-emerald-500/10 text-emerald-400",
  closed: "bg-zinc-500/10 text-zinc-400",
}[status] || "bg-zinc-500/10 text-zinc-400");

const priorityColor = (priority: TicketPriority) => ({
  low: "text-zinc-400",
  normal: "text-blue-400",
  high: "text-orange-400",
  urgent: "text-red-400",
}[priority] || "text-zinc-400");

const emptyStats: OverviewStats = {
  users: 0,
  businesses: 0,
  verifiedBusinesses: 0,
  unverifiedBusinesses: 0,
  connections: 0,
  conversations: 0,
  messages: 0,
  supportTickets: 0,
  activeSupportTickets: 0,
};

interface AdminDashboardPageProps {
  onNavigate: (path: string) => void;
}

export default function AdminDashboardPage({ onNavigate }: AdminDashboardPageProps) {
  const auth = useAuth() as any;
  const apiFetch = auth.apiFetch;
  const signOut = auth.signOut;
  const user = auth.user;

  const [activeSection, setActiveSection] = useState<Section>("Overview");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [stats, setStats] = useState<OverviewStats>(emptyStats);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [selectedTicket, setSelectedTicket] = useState<Ticket | null>(null);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [replyDrafts, setReplyDrafts] = useState<SupportReplyDrafts>({});
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [userSearch, setUserSearch] = useState("");
  const [businessSearch, setBusinessSearch] = useState("");
  const [ticketSearch, setTicketSearch] = useState("");
  const [userPage, setUserPage] = useState(1);
  const [businessPage, setBusinessPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [ticketLoading, setTicketLoading] = useState(false);
  const [sendingTickets, setSendingTickets] = useState<Record<string, boolean>>({});
  const replyInFlight = useRef(new Set<string>());
  const selectedTicketIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const replyDraft = selectedTicket ? replyDrafts[selectedTicket.id] : undefined;
  const replyMessage = replyDraft?.message ?? "";
  const replySyncPending = replyDraft?.timestampPending ?? false;
  const sending = selectedTicket ? Boolean(sendingTickets[selectedTicket.id]) : false;
  const [actionLoading, setActionLoading] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [billingDiagnostics, setBillingDiagnostics] = useState<any>(null);
  const [billingDiagnosticsLoading, setBillingDiagnosticsLoading] = useState(false);
  const [agentPresence, setAgentPresence] = useState<"available" | "away">("away");
  const [supportAgents, setSupportAgents] = useState<SupportAgent[]>([]);
  const [agentPresenceLoading, setAgentPresenceLoading] = useState(true);
  const [agentPresenceError, setAgentPresenceError] = useState("");
  const [engineerTask, setEngineerTask] = useState("");
  const [engineerRuns, setEngineerRuns] = useState<any[]>([]);
  const [engineerIntegrations, setEngineerIntegrations] = useState<any>(null);
  const [engineerLoading, setEngineerLoading] = useState(false);
  const [engineerRunning, setEngineerRunning] = useState(false);
  const [monitoringTestRunning, setMonitoringTestRunning] = useState(false);

  const request = useCallback(async (url: string, options?: RequestInit) => {
    if (apiFetch) return apiFetch(url, options);
    throw new Error("Your authenticated API connection is unavailable.");
  }, [apiFetch]);

  const handleError = (err: any) => {
    const message = err?.message || "Something went wrong.";
    setError(message);
    if (
      message.toLowerCase().includes("admin") ||
      message.includes("403") ||
      message.includes("401")
    ) setAuthorized(false);
  };

  const runBillingDiagnostics = async () => {
    setBillingDiagnosticsLoading(true);
    setBillingDiagnostics(null);
    setError("");
    setNotice("");
    try {
      const result = await request("/api/billing/diagnostics", { method: "GET" });
      setBillingDiagnostics(result);
      setNotice(result.success
        ? "Paystack configuration checks passed. A signed webhook delivery test is still required."
        : "Diagnostics completed. Review the checks marked as needing attention.");
    } catch (err: any) {
      handleError(err);
    } finally {
      setBillingDiagnosticsLoading(false);
    }
  };

  const loadOverview = useCallback(async () => {
    const data = await request("/api/admin/overview");
    if (data.stats) setStats({ ...emptyStats, ...data.stats });
    setAuthorized(true);
  }, [request]);

  const loadTickets = useCallback(async () => {
    const query = statusFilter === "all"
      ? ""
      : `?status=${encodeURIComponent(statusFilter)}`;
    const data = await request(`/api/admin/support${query}`);
    const rows = Array.isArray(data) ? data : data.tickets || data.data || [];
    setTickets(rows);
    setAuthorized(true);
  }, [request, statusFilter]);

  const loadUsers = useCallback(async () => {
    const query = new URLSearchParams({
      search: userSearch,
      page: String(userPage),
      limit: "20",
    });
    const data = await request(`/api/admin/users?${query}`);
    setUsers(data.users || []);
    setAuthorized(true);
  }, [request, userSearch, userPage]);

  const loadBusinesses = useCallback(async () => {
    const query = new URLSearchParams({
      search: businessSearch,
      page: String(businessPage),
      limit: "20",
    });
    const data = await request(`/api/admin/businesses?${query}`);
    setBusinesses(data.businesses || []);
    setAuthorized(true);
  }, [request, businessSearch, businessPage]);

  const loadEngineer = useCallback(async () => {
    setEngineerLoading(true);
    try {
      const data = await request("/api/admin/autonomous-engineer");
      setEngineerRuns(data.runs || []);
      setEngineerIntegrations(data.integrations || null);
      setAuthorized(true);
    } finally {
      setEngineerLoading(false);
    }
  }, [request]);

  const runEngineer = async () => {
    if (engineerTask.trim().length < 10 || engineerRunning) return;
    setEngineerRunning(true);
    setError("");
    setNotice("");
    try {
      await request("/api/admin/autonomous-engineer", {
        method: "POST",
        body: JSON.stringify({ task: engineerTask.trim() }),
      });
      setNotice("Investigation completed. Review the diagnosis, repair pull request, and any approval requests below.");
      setEngineerTask("");
      await loadEngineer();
    } catch (err: any) {
      handleError(err);
    } finally {
      setEngineerRunning(false);
    }
  };

  const decideRepairAction = async (actionId: string, decision: "approve-repair" | "reject-repair") => {
    setActionLoading(actionId);
    setError("");
    setNotice("");
    try {
      const result = await request("/api/admin/autonomous-engineer", {
        method: "POST",
        body: JSON.stringify({ action: decision, actionId }),
      });
      setNotice(result.message || (decision === "approve-repair" ? "Repair approved." : "Repair rejected."));
      await loadEngineer();
    } catch (err: any) {
      handleError(err);
    } finally {
      setActionLoading("");
    }
  };

  const runMonitoringTest = async () => {
    if (monitoringTestRunning) return;
    setMonitoringTestRunning(true);
    setError("");
    setNotice("");
    try {
      const result = await request("/api/admin/autonomous-engineer", {
        method: "POST",
        body: JSON.stringify({ action: "test-monitoring" }),
      });
      setNotice(result.status === "duplicate_suppressed"
        ? "The controlled monitoring test was already recorded within the last hour. Duplicate test suppressed."
        : "Controlled monitoring test completed. The TEST incident has been recorded; review it below and check administrator notifications.");
      await loadEngineer();
    } catch (err: any) {
      handleError(err);
    } finally {
      setMonitoringTestRunning(false);
    }
  };

  const refreshCurrent = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (activeSection === "Overview") {
        await Promise.all([loadOverview(), loadTickets()]);
      } else if (activeSection === "Users") {
        await loadUsers();
      } else if (activeSection === "Businesses" || activeSection === "Verifications") {
        await loadBusinesses();
      } else if (activeSection === "Support Inbox") {
        await loadTickets();
      } else if (activeSection === "Autonomous Engineer") {
        await loadEngineer();
      }
    } catch (err) {
      handleError(err);
    } finally {
      setLoading(false);
    }
  }, [activeSection, loadOverview, loadTickets, loadUsers, loadBusinesses, loadEngineer]);

  useEffect(() => {
    refreshCurrent();
  }, [refreshCurrent]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      selectedTicketIdRef.current = null;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const heartbeat = async () => {
      try {
        const data = await request("/api/admin/support/agents", {
          method: "POST",
          body: JSON.stringify({ presenceStatus: agentPresence }),
        });
        if (!active) return;
        setSupportAgents(data.agents || []);
        if (activeSection === "Support Inbox") await loadTickets();
        setAgentPresenceError("");
      } catch (err: any) {
        if (active) setAgentPresenceError(err?.message || "Agent presence could not be updated.");
      } finally {
        if (active) setAgentPresenceLoading(false);
      }
    };

    void heartbeat();
    const interval = window.setInterval(heartbeat, 25_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [request, agentPresence, activeSection, loadTickets]);

  const loadTicketDetails = async (ticket: Ticket) => {
    selectedTicketIdRef.current = ticket.id;
    setSelectedTicket(ticket);
    setTicketLoading(true);
    setReplies([]);
    setError("");
    try {
      const data = await request(
        `/api/admin/support?ticketId=${encodeURIComponent(ticket.id)}`
      );
      if (!canApplyTicketResponse(ticket.id, selectedTicketIdRef.current, mountedRef.current)) return;
      setSelectedTicket(data.ticket || ticket);
      setReplies(data.replies || data.ticket?.replies || []);
    } catch (err) {
      if (canApplyTicketResponse(ticket.id, selectedTicketIdRef.current, mountedRef.current)) handleError(err);
    } finally {
      if (canApplyTicketResponse(ticket.id, selectedTicketIdRef.current, mountedRef.current)) setTicketLoading(false);
    }
  };

  const sendReply = async () => {
    if (!selectedTicket || !replyMessage.trim()) return;
    const ticket = selectedTicket;
    const message = replyMessage.trim();
    if (replyInFlight.current.has(ticket.id)) return;
    replyInFlight.current.add(ticket.id);
    setSendingTickets((current) => ({ ...current, [ticket.id]: true }));
    setError("");
    setNotice("");
    try {
      const payload = buildAdminSupportReplyPayload(ticket.id, message);
      const keyScope = `njs-support:admin-reply:${user.id}:${ticket.id}`;
      const idempotencyKey = await getSupportIdempotencyKey(keyScope, JSON.stringify(payload));
      const result = await request("/api/admin/support", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify(payload),
      });
      if (result.replySaved && !result.timestampSynced) {
        if (mountedRef.current) {
          setReplyDrafts((current) => updateSupportReplyDraft(current, ticket.id, {
            message,
            timestampPending: true,
          }));
        }
        if (canApplyTicketResponse(ticket.id, selectedTicketIdRef.current, mountedRef.current)) {
          setNotice(result.message || "Reply saved; ticket timestamp synchronization is pending. Retry to finish.");
        }
        return;
      }
      clearSupportIdempotencyKey(keyScope, idempotencyKey);
      if (mountedRef.current) {
        setReplyDrafts((current) => current[ticket.id]?.message === message
          ? updateSupportReplyDraft(current, ticket.id, null)
          : current);
      }
      if (canApplyTicketResponse(ticket.id, selectedTicketIdRef.current, mountedRef.current)) {
        setNotice("Reply sent successfully.");
      }
      if (canApplyTicketResponse(ticket.id, selectedTicketIdRef.current, mountedRef.current)) {
        await loadTicketDetails(ticket);
      }
      await loadTickets();
    } catch (err) {
      if (canApplyTicketResponse(ticket.id, selectedTicketIdRef.current, mountedRef.current)) handleError(err);
    } finally {
      replyInFlight.current.delete(ticket.id);
      if (mountedRef.current) {
        setSendingTickets((current) => {
          const { [ticket.id]: _sending, ...remaining } = current;
          return remaining;
        });
      }
    }
  };

  const updateSupportMode = async (mode: "human" | "ai") => {
    if (!selectedTicket) return;
    const ticket = selectedTicket;
    setActionLoading(`support:${ticket.id}`);
    setError("");
    setNotice("");
    try {
      const data = await request("/api/admin/support", {
        method: "POST",
        body: JSON.stringify({ ticketId: ticket.id, action: mode === "human" ? "takeover" : "resume_ai" }),
      });
      setSelectedTicket(data.ticket || { ...ticket, support_mode: mode });
      setNotice(data.message || "Support assignment updated.");
      await loadTickets();
      await loadTicketDetails({ ...ticket, support_mode: mode });
    } catch (err) {
      handleError(err);
    } finally {
      setActionLoading("");
    }
  };

  const updateTicket = async (field: "status" | "priority", value: string) => {
    if (!selectedTicket) return;
    setError("");
    setNotice("");
    try {
      await request("/api/admin/support", {
        method: "POST",
        body: JSON.stringify({
          ticketId: selectedTicket.id,
          [field]: value,
        }),
      });
      setSelectedTicket({ ...selectedTicket, [field]: value } as Ticket);
      setNotice("Ticket updated.");
      await loadTickets();
    } catch (err) {
      handleError(err);
    }
  };

  const updateUser = async (target: AdminUser, action: "suspend" | "restore") => {
    if (target.isAdmin) {
      setError("Administrator accounts cannot be suspended here.");
      return;
    }

    let duration = "72h";
    if (action === "suspend") {
      const selected = window.prompt(
        "Enter suspension duration: 24h, 72h, or 168h (7 days).",
        "72h"
      );
      if (!selected) return;
      if (!["24h", "72h", "168h"].includes(selected)) {
        setError("Please enter 24h, 72h, or 168h.");
        return;
      }
      duration = selected;
      if (!window.confirm(`Suspend ${target.email} for ${duration}?`)) return;
    } else if (!window.confirm(`Restore access for ${target.email}?`)) {
      return;
    }

    setActionLoading(target.id);
    setError("");
    setNotice("");
    try {
      const data = await request("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ userId: target.id, action, duration }),
      });
      setNotice(data.message || "User updated.");
      await loadUsers();
    } catch (err) {
      handleError(err);
    } finally {
      setActionLoading("");
    }
  };

  const updateBusiness = async (business: Business, action: "verify" | "unverify") => {
    const verb = action === "verify" ? "verify" : "remove verification from";
    if (!window.confirm(`Are you sure you want to ${verb} ${business.business_name}?`)) return;

    setActionLoading(business.id);
    setError("");
    setNotice("");
    try {
      const data = await request("/api/admin/businesses", {
        method: "POST",
        body: JSON.stringify({ businessId: business.id, action }),
      });
      setNotice(data.message || "Business updated.");
      await loadBusinesses();
    } catch (err) {
      handleError(err);
    } finally {
      setActionLoading("");
    }
  };

  const filteredTickets = useMemo(() => {
    const term = ticketSearch.toLowerCase().trim();
    if (!term) return tickets;
    return tickets.filter((ticket) =>
      [
        ticket.subject,
        ticket.ticket_number,
        ticket.requester_name,
        ticket.requester_email,
        ticket.company,
      ].filter(Boolean).some((value) =>
        String(value).toLowerCase().includes(term)
      )
    );
  }, [tickets, ticketSearch]);

  const ticketStats = useMemo(() => ({
    total: tickets.length,
    open: tickets.filter((t) => t.status === "open").length,
    active: tickets.filter((t) => t.status === "in_progress").length,
    resolved: tickets.filter((t) => t.status === "resolved").length,
    urgent: tickets.filter((t) => t.priority === "urgent").length,
  }), [tickets]);

  const groups = [...new Set(sections.map((item) => item.group))];

  const navigate = (name: Section) => {
    setActiveSection(name);
    setSidebarOpen(false);
    setSelectedTicket(null);
    setError("");
    setNotice("");
  };

  const navButton = (item: (typeof sections)[number]) => (
    <button
      key={item.name}
      onClick={() => navigate(item.name)}
      className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm text-left transition ${
        activeSection === item.name
          ? "bg-indigo-500 text-white shadow-lg shadow-indigo-500/20"
          : "text-zinc-400 hover:text-white hover:bg-white/5"
      }`}
    >
      <span className="material-symbols-outlined text-[20px]">{item.icon}</span>
      <span>{item.name}</span>
      {item.name === "Support Inbox" && ticketStats.open > 0 && (
        <span className="ml-auto text-xs bg-white/15 px-2 py-0.5 rounded-full">
          {ticketStats.open}
        </span>
      )}
    </button>
  );

  const StatCard = ({ label, value, icon, color = "text-indigo-400" }: {
    label: string; value: number; icon: string; color?: string;
  }) => (
    <div className="bg-[#14141d] border border-white/5 rounded-2xl p-5">
      <div className="flex justify-between items-center">
        <p className="text-sm text-zinc-500">{label}</p>
        <span className={`material-symbols-outlined ${color}`}>{icon}</span>
      </div>
      <p className="text-3xl font-bold mt-4">{value.toLocaleString()}</p>
    </div>
  );

  if (authorized === false) {
    return (
      <div className="min-h-screen bg-[#09090f] text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full text-center bg-[#14141d] border border-white/10 rounded-3xl p-8">
          <span className="material-symbols-outlined text-5xl text-red-400">lock</span>
          <h1 className="text-2xl font-bold mt-4">Access restricted</h1>
          <p className="text-zinc-400 mt-2">
            Your account does not have administrator access.
          </p>
          <button onClick={() => signOut?.()} className="mt-6 px-5 py-3 rounded-xl bg-indigo-600">
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#09090f] text-white flex">
      {sidebarOpen && (
        <button
          className="fixed inset-0 bg-black/70 z-30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close navigation"
        />
      )}

      <aside className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-72 shrink-0 bg-[#101019] border-r border-white/5 flex flex-col transition-transform ${
        sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
      }`}>
        <div className="px-6 py-6 border-b border-white/5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center font-black text-xl">N</div>
            <div>
              <h1 className="font-bold text-lg">NJS Control</h1>
              <p className="text-xs text-zinc-500">Administration centre</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-4 space-y-6">
          {groups.map((group) => (
            <div key={group}>
              <p className="text-[10px] font-bold tracking-[0.2em] text-zinc-600 px-4 mb-2">{group}</p>
              <div className="space-y-1">
                {sections.filter((item) => item.group === group).map(navButton)}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-white/5">
          <div className="flex items-center gap-3 px-3 py-3">
            <div className="w-9 h-9 rounded-full bg-indigo-500/20 text-indigo-300 flex items-center justify-center text-sm font-bold">
              {initials(user?.name || user?.email)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium truncate">{user?.name || "Administrator"}</p>
              <p className="text-xs text-zinc-500 truncate">{user?.email || "Admin account"}</p>
            </div>
            <button onClick={() => signOut?.()} title="Sign out" className="text-zinc-500 hover:text-red-400">
              <span className="material-symbols-outlined">logout</span>
            </button>
          </div>
        </div>
      </aside>

      <main className="flex-1 min-w-0">
        {/* There is deliberately only ONE dashboard header here. */}
        <header className="sticky top-0 z-20 min-h-16 bg-[#09090f]/90 backdrop-blur-xl border-b border-white/5 flex items-center justify-between gap-3 px-4 sm:px-5 lg:px-8 py-2">
          <div className="flex items-center gap-3 min-w-0">
            <button
              className="lg:hidden text-zinc-400 shrink-0"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <span className="material-symbols-outlined">menu</span>
            </button>
            <div className="min-w-0">
              <h2 className="font-semibold truncate">{activeSection}</h2>
              <p className="text-[11px] text-zinc-500 truncate">
                NJS Platform / {activeSection}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              onClick={() => onNavigate("dashboard")}
              className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-300 text-sm transition-colors"
              title="Return to NJS"
            >
              <span className="material-symbols-outlined text-lg">arrow_back</span>
              <span className="hidden sm:inline">Back to NJS</span>
            </button>
            <button
              onClick={refreshCurrent}
              className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center"
              title="Refresh"
            >
              <span className="material-symbols-outlined text-zinc-400">refresh</span>
            </button>
            <div className="w-2 h-2 rounded-full bg-emerald-400" />
            <span className="text-xs text-zinc-400 hidden sm:block">Control centre</span>
          </div>
        </header>

        <div className="p-5 lg:p-8 max-w-[1600px] mx-auto">
          {error && (
            <div className="mb-5 p-4 rounded-xl border border-red-500/20 bg-red-500/10 text-red-300 text-sm flex justify-between gap-3">
              <span>{error}</span>
              <button onClick={() => setError("")}>✕</button>
            </div>
          )}
          {notice && (
            <div className="mb-5 p-4 rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-300 text-sm flex justify-between gap-3">
              <span>{notice}</span>
              <button onClick={() => setNotice("")}>✕</button>
            </div>
          )}
          {loading && (
            <p className="text-sm text-zinc-500 mb-4">Loading live platform data...</p>
          )}

          {activeSection === "Overview" && (
            <div className="space-y-8">
              <div>
                <p className="text-indigo-400 text-sm font-medium">PLATFORM OVERVIEW</p>
                <h1 className="text-3xl font-bold mt-2">
                  Welcome back, {user?.name?.split(" ")[0] || "Admin"} 👋
                </h1>
                <p className="text-zinc-500 mt-2">Live statistics from your NJS platform.</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <StatCard label="Total users" value={stats.users} icon="group" />
                <StatCard label="Businesses" value={stats.businesses} icon="storefront" color="text-cyan-400" />
                <StatCard label="Verified businesses" value={stats.verifiedBusinesses} icon="verified" color="text-emerald-400" />
                <StatCard label="Unverified businesses" value={stats.unverifiedBusinesses} icon="pending" color="text-amber-400" />
                <StatCard label="Connections" value={stats.connections} icon="hub" />
                <StatCard label="Conversations" value={stats.conversations} icon="forum" />
                <StatCard label="Messages" value={stats.messages} icon="mail" />
                <StatCard label="Active support tickets" value={stats.activeSupportTickets} icon="support_agent" color="text-orange-400" />
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <section className="bg-[#14141d] border border-white/5 rounded-2xl p-5">
                  <div className="flex items-center justify-between mb-5">
                    <h3 className="font-semibold">Recent support tickets</h3>
                    <button onClick={() => navigate("Support Inbox")} className="text-sm text-indigo-400 hover:text-indigo-300">
                      View all
                    </button>
                  </div>
                  {tickets.length === 0 ? (
                    <p className="text-sm text-zinc-500 py-6 text-center">No support tickets yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {tickets.slice(0, 5).map((ticket) => (
                        <button
                          key={ticket.id}
                          onClick={() => {
                            navigate("Support Inbox");
                            loadTicketDetails(ticket);
                          }}
                          className="w-full text-left p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.06] transition"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <span className="font-medium text-sm truncate">{ticket.subject}</span>
                            <span className={`text-xs shrink-0 ${statusColor(ticket.status)}`}>
                              {statusLabels[ticket.status] || ticket.status}
                            </span>
                          </div>
                          <p className="text-xs text-zinc-500 mt-1">
                            {ticket.requester_name || ticket.requester_email || "Unknown requester"} · {formatDate(ticket.created_at)}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                <section className="bg-[#14141d] border border-white/5 rounded-2xl p-5">
                  <h3 className="font-semibold mb-5">Platform activity</h3>
                  <div className="space-y-4">
                    {[
                      ["Total users", stats.users, "group"],
                      ["Business profiles", stats.businesses, "storefront"],
                      ["Total connections", stats.connections, "hub"],
                      ["Messages sent", stats.messages, "mail"],
                      ["Support tickets", stats.supportTickets, "support_agent"],
                    ].map(([label, value, icon]) => (
                      <div key={String(label)} className="flex items-center justify-between">
                        <div className="flex items-center gap-3 text-sm text-zinc-400">
                          <span className="material-symbols-outlined text-zinc-500">{String(icon)}</span>
                          {String(label)}
                        </div>
                        <span className="font-semibold">{Number(value).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            </div>
          )}

          {activeSection === "Users" && (
            <section className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold">User management</h1>
                  <p className="text-sm text-zinc-500 mt-1">Search accounts and temporarily suspend or restore access.</p>
                </div>
                <input
                  value={userSearch}
                  onChange={(event) => {
                    setUserSearch(event.target.value);
                    setUserPage(1);
                  }}
                  placeholder="Search name or email..."
                  className="w-full sm:max-w-sm bg-[#14141d] border border-white/10 rounded-xl px-4 py-3 text-sm outline-none focus:border-indigo-500"
                />
              </div>

              <div className="bg-[#14141d] border border-white/5 rounded-2xl overflow-hidden">
                {users.length === 0 ? (
                  <p className="p-8 text-center text-sm text-zinc-500">No users found.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="text-zinc-500 bg-white/[0.02]">
                        <tr>
                          <th className="text-left p-4">User</th>
                          <th className="text-left p-4">Joined</th>
                          <th className="text-left p-4">Last sign-in</th>
                          <th className="text-left p-4">Status</th>
                          <th className="text-right p-4">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {users.map((target) => (
                          <tr key={target.id} className="border-t border-white/5">
                            <td className="p-4">
                              <div className="flex items-center gap-3 min-w-56">
                                {target.avatar ? (
                                  <img src={target.avatar} alt="" className="w-9 h-9 rounded-full object-cover" />
                                ) : (
                                  <div className="w-9 h-9 rounded-full bg-indigo-500/20 flex items-center justify-center text-indigo-300 font-bold">
                                    {initials(target.name || target.email)}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <p className="font-medium truncate">{target.name || "Unnamed user"}</p>
                                  <p className="text-xs text-zinc-500 truncate">{target.email}</p>
                                </div>
                              </div>
                            </td>
                            <td className="p-4 text-zinc-400 whitespace-nowrap">{formatDate(target.createdAt)}</td>
                            <td className="p-4 text-zinc-400 whitespace-nowrap">{formatDate(target.lastSignInAt || undefined)}</td>
                            <td className="p-4">
                              {target.isAdmin ? (
                                <span className="text-xs text-indigo-300 bg-indigo-500/10 px-2 py-1 rounded-full">Admin</span>
                              ) : target.suspended ? (
                                <span className="text-xs text-red-300 bg-red-500/10 px-2 py-1 rounded-full">Suspended</span>
                              ) : (
                                <span className="text-xs text-emerald-300 bg-emerald-500/10 px-2 py-1 rounded-full">Active</span>
                              )}
                              {!target.emailConfirmed && (
                                <span className="block text-xs text-amber-400 mt-1">Email unconfirmed</span>
                              )}
                            </td>
                            <td className="p-4 text-right">
                              {target.isAdmin ? (
                                <span className="text-xs text-zinc-600">Protected</span>
                              ) : (
                                <button
                                  disabled={actionLoading === target.id}
                                  onClick={() => updateUser(target, target.suspended ? "restore" : "suspend")}
                                  className={`px-3 py-2 rounded-lg text-xs font-medium disabled:opacity-50 ${
                                    target.suspended
                                      ? "bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                                      : "bg-red-500/10 text-red-300 hover:bg-red-500/20"
                                  }`}
                                >
                                  {actionLoading === target.id ? "Please wait..." : target.suspended ? "Restore" : "Suspend"}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between">
                <button
                  disabled={userPage <= 1}
                  onClick={() => setUserPage((page) => Math.max(1, page - 1))}
                  className="px-4 py-2 rounded-lg bg-white/5 text-sm disabled:opacity-30"
                >
                  Previous
                </button>
                <span className="text-xs text-zinc-500">Page {userPage}</span>
                <button
                  disabled={users.length < 20}
                  onClick={() => setUserPage((page) => page + 1)}
                  className="px-4 py-2 rounded-lg bg-white/5 text-sm disabled:opacity-30"
                >
                  Next
                </button>
              </div>
            </section>
          )}

          {(activeSection === "Businesses" || activeSection === "Verifications") && (
            <section className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold">
                    {activeSection === "Verifications" ? "Business verifications" : "Business management"}
                  </h1>
                  <p className="text-sm text-zinc-500 mt-1">Review business profiles and manage verification status.</p>
                </div>
                <input
                  value={businessSearch}
                  onChange={(event) => {
                    setBusinessSearch(event.target.value);
                    setBusinessPage(1);
                  }}
                  placeholder="Search businesses..."
                  className="w-full sm:max-w-sm bg-[#14141d] border border-white/10 rounded-xl px-4 py-3 text-sm outline-none focus:border-indigo-500"
                />
              </div>

              <div className="bg-[#14141d] border border-white/5 rounded-2xl overflow-hidden">
                {businesses.length === 0 ? (
                  <p className="p-8 text-center text-sm text-zinc-500">No businesses found.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="text-zinc-500 bg-white/[0.02]">
                        <tr>
                          <th className="text-left p-4">Business</th>
                          <th className="text-left p-4">Location</th>
                          <th className="text-left p-4">Owner</th>
                          <th className="text-left p-4">Status</th>
                          <th className="text-right p-4">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {businesses.map((business) => (
                          <tr key={business.id} className="border-t border-white/5">
                            <td className="p-4 min-w-52">
                              <p className="font-medium">{business.business_name}</p>
                              <p className="text-xs text-zinc-500 mt-1">{business.business_type || business.industry || "Business"}</p>
                              {business.website && (
                                <a href={business.website} target="_blank" rel="noreferrer" className="text-xs text-indigo-400 hover:underline">
                                  Visit website
                                </a>
                              )}
                            </td>
                            <td className="p-4 text-zinc-400 whitespace-nowrap">
                              {[business.city, business.country].filter(Boolean).join(", ") || "—"}
                            </td>
                            <td className="p-4 text-zinc-400">{business.ownerName || "—"}</td>
                            <td className="p-4">
                              {business.is_verified ? (
                                <span className="text-xs text-emerald-300 bg-emerald-500/10 px-2 py-1 rounded-full">Verified</span>
                              ) : (
                                <span className="text-xs text-amber-300 bg-amber-500/10 px-2 py-1 rounded-full">Unverified</span>
                              )}
                            </td>
                            <td className="p-4 text-right">
                              <button
                                disabled={actionLoading === business.id}
                                onClick={() => updateBusiness(business, business.is_verified ? "unverify" : "verify")}
                                className={`px-3 py-2 rounded-lg text-xs font-medium disabled:opacity-50 ${
                                  business.is_verified
                                    ? "bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                                    : "bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                                }`}
                              >
                                                                  {actionLoading === business.id
                                    ? "Please wait..."
                                    : business.is_verified
                                      ? "Remove verification"
                                      : "Verify business"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between">
                <button
                  disabled={businessPage <= 1}
                  onClick={() => setBusinessPage((page) => Math.max(1, page - 1))}
                  className="px-4 py-2 rounded-lg bg-white/5 text-sm disabled:opacity-30"
                >
                  Previous
                </button>
                <span className="text-xs text-zinc-500">Page {businessPage}</span>
                <button
                  disabled={businesses.length < 20}
                  onClick={() => setBusinessPage((page) => page + 1)}
                  className="px-4 py-2 rounded-lg bg-white/5 text-sm disabled:opacity-30"
                >
                  Next
                </button>
              </div>
            </section>
          )}          {activeSection === "Support Inbox" && (
            <section className="space-y-5">
              <div>
                <h1 className="text-2xl font-bold">Support inbox</h1>
                <p className="text-sm text-zinc-500 mt-1">Review tickets, reply to users and manage support status.</p>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-[minmax(260px,0.8fr)_minmax(0,1.2fr)] gap-4">
                <div className="bg-[#14141d] border border-white/5 rounded-2xl p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs uppercase tracking-wider text-zinc-500">Your availability</p>
                      <h3 className="font-semibold mt-1">Support agent status</h3>
                    </div>
                    <span className={`w-2.5 h-2.5 rounded-full ${agentPresence === "available" ? "bg-emerald-400" : "bg-amber-400"}`} />
                  </div>
                  <p className="text-xs text-zinc-500 mt-2">
                    {agentPresence === "available" ? "You're online and can receive support tickets." : "You're marked away and won't be counted as available."}
                  </p>
                  <div className="flex gap-2 mt-4">
                    <button
                      type="button"
                      onClick={() => { setAgentPresence("available"); setAgentPresenceLoading(true); }}
                      disabled={agentPresence === "available" && agentPresenceLoading}
                      className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold ${agentPresence === "available" ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30" : "bg-white/5 text-zinc-300 hover:bg-white/10"}`}
                    >
                      Available
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAgentPresence("away"); setAgentPresenceLoading(true); }}
                      disabled={agentPresence === "away" && agentPresenceLoading}
                      className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold ${agentPresence === "away" ? "bg-amber-500/15 text-amber-300 border border-amber-500/30" : "bg-white/5 text-zinc-300 hover:bg-white/10"}`}
                    >
                      Away
                    </button>
                  </div>
                  {agentPresenceLoading && <p className="text-[11px] text-zinc-500 mt-2">Updating presence…</p>}
                  {agentPresenceError && <p className="text-[11px] text-red-400 mt-2">{agentPresenceError}</p>}
                </div>

                <div className="bg-[#14141d] border border-white/5 rounded-2xl p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                    <div>
                      <p className="text-xs uppercase tracking-wider text-zinc-500">Team status</p>
                      <h3 className="font-semibold mt-1">Live support agents</h3>
                    </div>
                    <span className="text-xs rounded-full bg-emerald-500/10 text-emerald-300 px-3 py-1.5">
                      {supportAgents.filter((agent) => agent.presence_status === "available").length} available
                    </span>
                  </div>
                  {supportAgents.length === 0 ? (
                    <p className="text-sm text-zinc-500">No support agents have checked in yet.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {supportAgents.map((agent) => (
                        <div key={agent.agent_id} className="flex items-center gap-2 rounded-xl bg-white/[0.04] border border-white/5 px-3 py-2">
                          <span className={`w-2 h-2 rounded-full ${agent.presence_status === "available" ? "bg-emerald-400" : agent.presence_status === "away" ? "bg-amber-400" : "bg-zinc-500"}`} />
                          <div>
                            <p className="text-xs font-medium text-zinc-200">{agent.name}</p>
                            <p className="text-[10px] text-zinc-500">
                              {agent.presence_status === "available" ? "Available" : agent.presence_status === "away" ? "Away" : `Offline · ${formatDate(agent.last_seen_at)}`}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="text-[10px] text-zinc-600 mt-3">Presence refreshes every 25 seconds. Agents are marked offline after 90 seconds without a heartbeat.</p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  ["Total", ticketStats.total],
                  ["Open", ticketStats.open],
                  ["In progress", ticketStats.active],
                  ["Urgent", ticketStats.urgent],
                ].map(([label, value]) => (
                  <div key={String(label)} className="bg-[#14141d] border border-white/5 rounded-xl p-4">
                    <p className="text-xs text-zinc-500">{String(label)}</p>
                    <p className="text-2xl font-bold mt-2">{Number(value)}</p>
                  </div>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  value={ticketSearch}
                  onChange={(event) => setTicketSearch(event.target.value)}
                  placeholder="Search tickets..."
                  className="flex-1 bg-[#14141d] border border-white/10 rounded-xl px-4 py-3 text-sm outline-none focus:border-indigo-500"
                />
                <select
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                  className="bg-[#14141d] border border-white/10 rounded-xl px-4 py-3 text-sm outline-none"
                >
                  <option value="all">All statuses</option>
                  <option value="open">Open</option>
                  <option value="in_progress">In progress</option>
                  <option value="waiting_on_user">Waiting on user</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-[minmax(300px,0.85fr)_minmax(0,1.4fr)] gap-5">
                <div className="bg-[#14141d] border border-white/5 rounded-2xl overflow-hidden">
                  <div className="p-4 border-b border-white/5 flex justify-between items-center">
                    <h3 className="font-semibold">Tickets</h3>
                    <span className="text-xs text-zinc-500">{filteredTickets.length} found</span>
                  </div>
                  <div className="max-h-[650px] overflow-y-auto divide-y divide-white/5">
                    {filteredTickets.length === 0 ? (
                      <p className="p-8 text-center text-sm text-zinc-500">No tickets match this filter.</p>
                    ) : filteredTickets.map((ticket) => (
                      <button
                        key={ticket.id}
                        onClick={() => loadTicketDetails(ticket)}
                        className={`w-full text-left p-4 hover:bg-white/[0.04] ${
                          selectedTicket?.id === ticket.id ? "bg-indigo-500/10 border-l-2 border-indigo-400" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-sm truncate">{ticket.subject}</span>
                          <span className={`text-[11px] shrink-0 ${priorityColor(ticket.priority)}`}>
                            {priorityLabels[ticket.priority] || ticket.priority}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-500 mt-2 truncate">
                          {ticket.requester_name || ticket.requester_email || "Unknown requester"}
                        </p>
                        <div className="flex items-center justify-between mt-3">
                          <span className={`text-[11px] px-2 py-1 rounded-full ${statusColor(ticket.status)}`}>
                            {statusLabels[ticket.status] || ticket.status}
                          </span>
                          <span className="text-[10px] text-zinc-600">{formatDate(ticket.created_at)}</span>
                        </div>
                        <p className="text-[10px] text-indigo-300 mt-2 font-semibold">
                          {ticket.support_mode === "human_requested"
                            ? "Human requested · waiting for an available agent"
                            : ticket.support_mode === "human"
                              ? `Assigned to ${supportAgents.find((agent) => agent.agent_id === ticket.assigned_agent_id)?.name || "human support"}`
                              : "Gemini AI support"}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-[#14141d] border border-white/5 rounded-2xl min-h-[450px] flex flex-col">
                  {!selectedTicket ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
                      <span className="material-symbols-outlined text-5xl text-zinc-700">mark_email_unread</span>
                      <h3 className="font-semibold mt-3">Select a support ticket</h3>
                      <p className="text-sm text-zinc-500 mt-1">Ticket details and replies will appear here.</p>
                    </div>
                  ) : (
                    <>
                      <div className="p-5 border-b border-white/5">
                        <div className="flex flex-col sm:flex-row sm:justify-between gap-4">
                          <div className="min-w-0">
                            <p className="text-xs text-indigo-400">
                              {selectedTicket.ticket_number || `Ticket ${selectedTicket.id.slice(0, 8)}`}
                            </p>
                            <h3 className="text-lg font-semibold mt-1">{selectedTicket.subject}</h3>
                            <p className="text-xs text-zinc-500 mt-2">
                              {selectedTicket.requester_name || "User"} · {selectedTicket.requester_email || "No email"} · {formatDate(selectedTicket.created_at)}
                            </p>
                            <p className="text-xs text-indigo-300 mt-2 font-semibold">
                              {selectedTicket.support_mode === "human_requested"
                                ? "Human agent requested — awaiting takeover"
                                : selectedTicket.support_mode === "human"
                                  ? `Assigned to ${supportAgents.find((agent) => agent.agent_id === selectedTicket.assigned_agent_id)?.name || "a human support agent"}`
                                  : "Gemini AI is handling this ticket"}
                            </p>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            {selectedTicket.support_mode !== "human" && (
                              <button
                                type="button"
                                onClick={() => updateSupportMode("human")}
                                disabled={actionLoading === `support:${selectedTicket.id}`}
                                className="px-3 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50"
                              >
                                {actionLoading === `support:${selectedTicket.id}` ? "Updating..." : "Take over"}
                              </button>
                            )}
                            {selectedTicket.support_mode !== "ai" && (
                              <button
                                type="button"
                                onClick={() => updateSupportMode("ai")}
                                disabled={actionLoading === `support:${selectedTicket.id}`}
                                className="px-3 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/15 disabled:opacity-50"
                              >
                                {actionLoading === `support:${selectedTicket.id}` ? "Updating..." : "Return to Gemini"}
                              </button>
                            )}
                            <select
                              value={selectedTicket.status}
                              onChange={(event) => updateTicket("status", event.target.value)}
                              className="bg-[#09090f] border border-white/10 rounded-lg px-3 py-2 text-xs"
                            >
                              {Object.entries(statusLabels).map(([value, label]) => (
                                <option key={value} value={value}>{label}</option>
                              ))}
                            </select>
                            <select
                              value={selectedTicket.priority}
                              onChange={(event) => updateTicket("priority", event.target.value)}
                              className="bg-[#09090f] border border-white/10 rounded-lg px-3 py-2 text-xs"
                            >
                              {Object.entries(priorityLabels).map(([value, label]) => (
                                <option key={value} value={value}>{label}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>

                      <div className="p-5 border-b border-white/5">
                        <p className="text-xs uppercase tracking-wider text-zinc-500 mb-2">
                          Original message
                        </p>
                        <p className="text-sm text-zinc-300 whitespace-pre-wrap">
                          {selectedTicket.message || selectedTicket.description || "No message provided."}
                        </p>
                      </div>

                      <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[350px]">
                        <h4 className="text-xs uppercase tracking-wider text-zinc-500">
                          Conversation
                        </h4>
                        {ticketLoading ? (
                          <p className="text-sm text-zinc-500">Loading replies...</p>
                        ) : replies.length === 0 ? (
                          <p className="text-sm text-zinc-500">No replies yet.</p>
                        ) : (
                          replies.map((reply) => (
                            <div key={reply.id} className="p-3 rounded-xl bg-white/[0.04]">
                              <div className="flex justify-between gap-3">
                                <span className="text-xs font-semibold">
                                  {reply.sender_name || "Support team"}
                                </span>
                                <span className="text-[10px] text-zinc-600">
                                  {formatDate(reply.created_at)}
                                </span>
                              </div>
                              <p className="text-sm text-zinc-300 mt-2 whitespace-pre-wrap">
                                {reply.message}
                              </p>
                            </div>
                          ))
                        )}
                      </div>

                      <div className="p-5 border-t border-white/5">
                        <textarea
                          value={replyMessage}
                          disabled={sending || replySyncPending}
                          onChange={(event) => {
                            if (!selectedTicket) return;
                            setReplyDrafts((current) => updateSupportReplyDraft(current, selectedTicket.id, {
                              message: event.target.value,
                              timestampPending: false,
                            }));
                          }}
                          rows={3}
                          placeholder="Write a reply to this user..."
                          className="w-full bg-[#09090f] border border-white/10 rounded-xl p-3 text-sm outline-none focus:border-indigo-500 resize-y"
                        />
                        <div className="flex justify-end mt-3">
                          <button
                            onClick={sendReply}
                            disabled={sending || !replyMessage.trim()}
                            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold disabled:opacity-40"
                          >
                            {sending ? "Sending..." : replySyncPending ? "Retry timestamp sync" : "Send reply"}
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </section>
          )}

          {activeSection === "Autonomous Engineer" && (
            <section className="space-y-5">
              <div className="bg-[#14141d] border border-white/5 rounded-2xl p-5 sm:p-7">
                <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-5">
                  <div className="max-w-2xl">
                    <p className="text-xs uppercase tracking-wider text-indigo-400 font-semibold">Gemini · Engineering operations</p>
                    <h2 className="text-xl font-bold mt-2">NJS Autonomous Engineer</h2>
                    <p className="text-sm text-zinc-400 mt-2">Describe a technical issue. The engineer investigates support reports, inspects allowlisted source files, prepares repair pull requests, runs CI, and deploys eligible low-risk fixes. Sensitive changes remain approval-gated.</p>
                    <p className="text-xs text-zinc-500 mt-2">The monitoring test submits synthetic HTTP 503 evidence only. It does not create a real outage or execute repairs.</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="rounded-full px-3 py-1.5 text-xs font-semibold bg-emerald-500/10 text-emerald-400">SELECTIVE MODE</span>
                    <button
                      onClick={runMonitoringTest}
                      disabled={monitoringTestRunning || engineerRunning}
                      className="px-4 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/20 text-amber-200 text-sm font-semibold disabled:opacity-40"
                    >
                      {monitoringTestRunning ? "Running test..." : "Run Monitoring Test"}
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 mt-4">
                  <span className={`rounded-full px-3 py-1.5 text-xs ${engineerIntegrations?.github?.writeAccess ? "bg-emerald-500/10 text-emerald-400" : "bg-amber-500/10 text-amber-300"}`}>
                    GitHub write access: {engineerIntegrations?.github?.writeAccess ? "Connected" : "Not confirmed"}
                  </span>
                  <span className={`rounded-full px-3 py-1.5 text-xs ${engineerIntegrations?.gemini ? "bg-emerald-500/10 text-emerald-400" : "bg-amber-500/10 text-amber-300"}`}>
                    AI provider: {engineerIntegrations?.gemini ? "Connected" : "Check configuration"}
                  </span>
                  <span className={`rounded-full px-3 py-1.5 text-xs ${engineerIntegrations?.cloudflareLogs ? "bg-emerald-500/10 text-emerald-400" : "bg-amber-500/10 text-amber-300"}`}>
                    Cloudflare telemetry: {engineerIntegrations?.cloudflareLogs ? "Configured" : "Not configured"}
                  </span>
                </div>
                <div className="mt-6">
                  <label className="block text-sm font-medium text-zinc-300 mb-2">What should the engineer investigate?</label>
                  <textarea
                    value={engineerTask}
                    onChange={(event) => setEngineerTask(event.target.value)}
                    rows={4}
                    maxLength={4000}
                    placeholder="Example: Customers are seeing intermittent errors when opening the NJS AI Assistant. Investigate likely causes and recommend a safe fix."
                    className="w-full bg-[#09090f] border border-white/10 rounded-xl p-4 text-sm outline-none focus:border-indigo-500 resize-y"
                  />
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mt-3">
                    <p className="text-xs text-zinc-500">The engineer can inspect allowlisted source files, open repair pull requests, run CI, and deploy eligible low-risk UI fixes after checks pass. Sensitive backend, billing, authentication, database, and security changes require your approval.</p>
                    <button
                      onClick={runEngineer}
                      disabled={engineerRunning || engineerTask.trim().length < 10}
                      className="px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold disabled:opacity-40 shrink-0"
                    >
                      {engineerRunning ? "Investigating..." : "Start investigation"}
                    </button>
                  </div>
                </div>
              </div>
              {engineerLoading && <p className="text-sm text-zinc-400">Loading engineering history…</p>}
              {!engineerLoading && engineerRuns.length === 0 && (
                <div className="bg-[#14141d] border border-white/5 rounded-2xl p-7 text-center">
                  <span className="material-symbols-outlined text-4xl text-zinc-600">engineering</span>
                  <p className="text-sm text-zinc-400 mt-3">No engineering investigations yet.</p>
                </div>
              )}
              {engineerRuns.map((run: any) => (
                <article key={run.id} className="bg-[#14141d] border border-white/5 rounded-2xl p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-white">{run.title}</h3>
                      <p className="text-xs text-zinc-500 mt-1">{formatDate(run.created_at)} · {run.id}</p>
                    </div>
                    <div className="flex gap-2 flex-wrap">
                      <span className="rounded-full px-3 py-1 text-xs bg-indigo-500/10 text-indigo-300">{String(run.status || "unknown").replaceAll("_", " ")}</span>
                      <span className="rounded-full px-3 py-1 text-xs bg-amber-500/10 text-amber-300">{String(run.risk_level || "unknown").toUpperCase()} RISK</span>
                    </div>
                  </div>
                  <p className="text-sm text-zinc-300 whitespace-pre-wrap">{run.summary || run.error_message || run.task}</p>
                  {run.diagnosis && (
                    <div className="rounded-xl bg-[#09090f] border border-white/5 p-4">
                      <h4 className="text-xs uppercase tracking-wider text-indigo-300 font-semibold mb-2">Diagnosis</h4>
                      <p className="text-sm text-zinc-300 whitespace-pre-wrap">{run.diagnosis}</p>
                    </div>
                  )}
                  {Array.isArray(run.actions) && run.actions.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-sm font-semibold">Proposed actions</h4>
                      {run.actions.map((action: any) => (
                        <div key={action.id} className="rounded-xl bg-[#09090f] border border-white/5 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-medium">{action.title}</p>
                            <span className="text-[11px] text-amber-300">{action.requires_approval ? "Approval required" : "Diagnostic only"}</span>
                          </div>
                          <p className="text-sm text-zinc-400 mt-2">{action.description}</p>
                          {action.payload?.pullRequestUrl && (
                            <a href={action.payload.pullRequestUrl} target="_blank" rel="noreferrer" className="inline-flex mt-3 text-sm text-indigo-300 hover:text-indigo-200 underline">
                              Open repair pull request #{action.payload.pullRequestNumber}
                            </a>
                          )}
                          {action.action_type === "create_pull_request" && action.status === "approval_required" && (
                            <div className="flex flex-wrap gap-2 mt-3">
                              <button
                                onClick={() => decideRepairAction(action.id, "approve-repair")}
                                disabled={actionLoading === action.id}
                                className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold disabled:opacity-50"
                              >
                                {actionLoading === action.id ? "Saving..." : "Approve merge & deploy"}
                              </button>
                              <button
                                onClick={() => decideRepairAction(action.id, "reject-repair")}
                                disabled={actionLoading === action.id}
                                className="px-3 py-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-300 text-xs font-semibold disabled:opacity-50"
                              >
                                Reject repair
                              </button>
                            </div>
                          )}
                          {action.action_type === "create_pull_request" && action.status === "executing" && (
                            <p className="text-xs text-amber-300 mt-3">Waiting for CI checks and deployment verification.</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {run.diagnostics?.github?.recentRuns?.length > 0 && (
                    <div>
                      <h4 className="text-xs uppercase tracking-wider text-zinc-500 font-semibold mb-2">Recent GitHub Actions</h4>
                      <div className="space-y-2">
                        {run.diagnostics.github.recentRuns.map((item: any, index: number) => (
                          <div key={item.headSha || index} className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[#09090f] rounded-lg p-3">
                            <span className="text-zinc-300">{item.name}</span>
                            <span className={item.conclusion === "success" ? "text-emerald-400" : item.conclusion === "failure" ? "text-red-400" : "text-zinc-400"}>{item.status}{item.conclusion ? " · " + item.conclusion : ""}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <p className="text-xs text-zinc-500">Sensitive backend, billing, authentication, database and security changes require administrator approval. Eligible low-risk UI repairs can merge after passing CI and are deployed through the health-checked production workflow.</p>
                </article>
              ))}
            </section>
          )}

          {activeSection === "Billing Diagnostics" && (
            <section className="space-y-5">
              <div className="bg-[#14141d] border border-white/5 rounded-2xl p-5 sm:p-7">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div>
                    <p className="text-xs uppercase tracking-wider text-indigo-400 font-semibold">Payments · Paystack Live</p>
                    <h2 className="text-xl font-bold mt-2">Billing diagnostics</h2>
                    <p className="text-sm text-zinc-400 mt-2 max-w-2xl">Run safe, read-only checks against your configured Paystack account. This does not create a charge or make a payment.</p>
                  </div>
                  <button onClick={runBillingDiagnostics} disabled={billingDiagnosticsLoading} className="px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold disabled:opacity-50 shrink-0">
                    {billingDiagnosticsLoading ? "Checking Paystack..." : "Run diagnostics"}
                  </button>
                </div>
                {!billingDiagnostics && !billingDiagnosticsLoading && (
                  <p className="text-sm text-zinc-500 mt-6">No diagnostic run yet. Tap the button to check the Live API key, webhook signing-secret configuration, and all four subscription plans.</p>
                )}
                {billingDiagnosticsLoading && <p className="text-sm text-zinc-400 mt-6">Contacting Paystack and checking plan configuration…</p>}
                {billingDiagnostics && (
                  <div className="mt-6 space-y-5">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className={`px-3 py-1.5 rounded-full text-xs font-semibold ${billingDiagnostics.success ? "bg-emerald-500/10 text-emerald-400" : "bg-amber-500/10 text-amber-300"}`}>
                        {billingDiagnostics.success ? "All configuration checks passed" : "Attention required"}
                      </span>
                      <span className="text-xs text-zinc-400">Detected mode: {(billingDiagnostics.mode || "unknown").toUpperCase()}</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {[
                        ["Paystack secret key configured", billingDiagnostics.checks?.apiKeyConfigured],
                        ["Live mode enabled", billingDiagnostics.checks?.liveMode],
                        ["Webhook signing secret configured", billingDiagnostics.checks?.webhookSigningSecretConfigured],
                        ["All subscription plans valid", billingDiagnostics.checks?.allPlansValid],
                      ].map(([label, passed]: any) => (
                        <div key={label} className="flex items-center justify-between gap-3 rounded-xl bg-[#09090f] border border-white/5 p-4">
                          <span className="text-sm text-zinc-300">{label}</span>
                          <span className={`text-xs font-semibold ${passed ? "text-emerald-400" : "text-red-400"}`}>{passed ? "PASS" : "CHECK"}</span>
                        </div>
                      ))}
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold mb-3">Subscription plan verification</h3>
                      <div className="space-y-2">
                        {(billingDiagnostics.plans || []).map((plan: any) => (
                          <div key={plan.planCode} className="rounded-xl bg-[#09090f] border border-white/5 p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-sm font-medium text-white">{String(plan.planCode || "").replaceAll("_", " ")}</span>
                              <span className={`text-xs font-semibold ${plan.success ? "text-emerald-400" : "text-red-400"}`}>{plan.success ? "VALID" : "NEEDS ATTENTION"}</span>
                            </div>
                            <p className="text-[11px] text-zinc-500 mt-1 break-all">{plan.paystackPlanCode}</p>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-xs text-zinc-400">
                              {[
                                ["Found", plan.checks?.found],
                                ["Amount", plan.checks?.amountMatches],
                                ["Currency", plan.checks?.currencyMatches],
                                ["Billing interval", plan.checks?.intervalMatches],
                                ["Active", plan.checks?.active],
                              ].map(([label, passed]: any) => <span key={label} className={passed ? "text-emerald-400" : "text-red-400"}>{label}: {passed ? "OK" : "Check"}</span>)}
                            </div>
                            {plan.error && <p className="text-xs text-red-400 mt-2">{plan.error}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
                      <p className="text-sm font-semibold text-amber-200">Webhook delivery is not tested here</p>
                      <p className="text-xs text-zinc-400 mt-1">{billingDiagnostics.webhook?.note || "This check confirms configuration only. A signed webhook ping is still needed to verify actual delivery and signature validation."}</p>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {![
            "Overview",
            "Users",
            "Businesses",
            "Verifications",
            "Support Inbox",
            "Autonomous Engineer",
            "Billing Diagnostics",
          ].includes(activeSection) && (
            <section className="bg-[#14141d] border border-white/5 rounded-2xl p-8 text-center">
              <span className="material-symbols-outlined text-5xl text-zinc-700">
                construction
              </span>
              <h2 className="text-xl font-bold mt-4">{activeSection}</h2>
              <p className="text-sm text-zinc-500 mt-2 max-w-lg mx-auto">
                This section is reserved for the next administration module.
                Its interface will be connected when the corresponding backend
                tools are implemented.
              </p>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
