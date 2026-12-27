import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import clsx from "clsx";
import Activity from "lucide-react/dist/esm/icons/activity.mjs";
import ArrowLeft from "lucide-react/dist/esm/icons/arrow-left.mjs";
import Check from "lucide-react/dist/esm/icons/check.mjs";
import CheckCircle2 from "lucide-react/dist/esm/icons/circle-check-big.mjs";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down.mjs";
import Clock3 from "lucide-react/dist/esm/icons/clock-3.mjs";
import Headphones from "lucide-react/dist/esm/icons/headphones.mjs";
import IndianRupee from "lucide-react/dist/esm/icons/indian-rupee.mjs";
import Languages from "lucide-react/dist/esm/icons/languages.mjs";
import MapPin from "lucide-react/dist/esm/icons/map-pin.mjs";
import MessageCircle from "lucide-react/dist/esm/icons/message-circle.mjs";
import { DemoDesk, exampleReply } from "./demo";
import PackageCheck from "lucide-react/dist/esm/icons/package-check.mjs";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw.mjs";
import Search from "lucide-react/dist/esm/icons/search.mjs";
import Send from "lucide-react/dist/esm/icons/send.mjs";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check.mjs";
import Sparkles from "lucide-react/dist/esm/icons/sparkles.mjs";
import UserRound from "lucide-react/dist/esm/icons/circle-user-round.mjs";

type Status = "new" | "active" | "awaiting_confirmation" | "resolved" | "handoff" | "closed" | "opted_out";
interface Message { id: string; role: "agent" | "customer" | "human" | "system"; text: string; at: string }
interface Timeline { id: string; label: string; detail?: string; at: string; type: string }
interface Conversation {
  id: string; awb: string; brand: string; reasonCode: string; language: string; status: Status;
  customer: { name: string; phoneMasked: string }; address: { line1: string; city: string; pincode: string };
  paymentMode: string; codAmount?: number; messages: Message[]; timeline: Timeline[]; humanTakeover: boolean;
  outcome?: { action: string; summary: string }; createdAt: string; updatedAt: string;
}
interface Ndr {
  awb: string; brand: string; reasonCode: string; attemptedAt: string; language: string; city: string;
  codAmount?: number; conversationId?: string;
}
interface Metrics {
  contacted: number; resolved: number; rescued: number; rescuedPercent: number; medianResolveMinutes: number;
  estimatedCostPerRescue: number; awaitingOps: number;
}
interface Overview { metrics: Metrics; conversations: Conversation[]; ndrs: Ndr[] }
type Row = Ndr & { conversation?: Conversation; status: Status; updatedAt: string };

const initialOverview: Overview = {
  metrics: { contacted: 0, resolved: 0, rescued: 0, rescuedPercent: 0, medianResolveMinutes: 0, estimatedCostPerRescue: 0, awaitingOps: 0 },
  conversations: [], ndrs: [],
};

export function App({ demo }: { demo?: DemoDesk }) {
  const [data, setData] = useState(initialOverview);
  const [selectedAwb, setSelectedAwb] = useState<string>();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [reason, setReason] = useState("all");
  const [language, setLanguage] = useState("all");
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const sequence = useRef(0);
  const load = useCallback(async () => {
    if (demo) {
      setData(demo.overview());
      setLoading(false);
      return;
    }
    const current = ++sequence.current;
    try {
      const response = await fetch("/api/ops/overview");
      if (!response.ok) throw new Error("Could not load the resolution desk");
      const overview = await response.json();
      if (current !== sequence.current) return;
      setData(overview);
      setError("");
    } catch (loadError) { setError(String(loadError)); }
    finally { setLoading(false); }
  }, [demo]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (demo) return;
    if (import.meta.env.PROD) {
      const timer = setInterval(() => void load(), 5000);
      return () => clearInterval(timer);
    }
    const events = new EventSource("/api/ops/events");
    events.onmessage = () => void load();
    events.onerror = () => setError("Connection interrupted. Reconnecting…");
    return () => events.close();
  }, [load, demo]);

  const rows = useMemo<Row[]>(() => {
    const conversations = new Map(data.conversations.map((item) => [item.id, item]));
    const knownAwbs = new Set<string>();
    const result = data.ndrs.map((ndr) => {
      knownAwbs.add(ndr.awb);
      const conversation = ndr.conversationId ? conversations.get(ndr.conversationId) : data.conversations.find((item) => item.awb === ndr.awb);
      return { ...ndr, language: conversation?.language ?? ndr.language, conversation, status: conversation?.status ?? "new", updatedAt: conversation?.updatedAt ?? ndr.attemptedAt } as Row;
    });
    for (const conversation of data.conversations) {
      if (!knownAwbs.has(conversation.awb)) result.push({
        awb: conversation.awb, brand: conversation.brand, reasonCode: conversation.reasonCode,
        attemptedAt: conversation.createdAt, language: conversation.language, city: conversation.address.city,
        codAmount: conversation.codAmount, conversationId: conversation.id, conversation,
        status: conversation.status, updatedAt: conversation.updatedAt,
      });
    }
    return result.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [data]);

  const filtered = useMemo(() => rows.filter((row) => {
    const query = search.toLowerCase().trim();
    return (!query || `${row.awb} ${row.brand} ${row.city} ${row.conversation?.customer.name ?? ""}`.toLowerCase().includes(query)) &&
      (status === "all" || row.status === status) && (reason === "all" || row.reasonCode === reason) &&
      (language === "all" || row.language === language);
  }), [rows, search, status, reason, language]);

  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [search, status, language, reason]);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / 50) - 1));
  const selected = rows.find((row) => row.awb === selectedAwb);
  const sync = async () => {
    setSyncing(true); setError("");
    try {
      const response = await fetch("/api/ops/sync", { method: "POST" });
      if (!response.ok) throw new Error("TMS sync could not finish. Try again in a minute.");
      await load();
    } catch (syncError) { setError(String(syncError)); }
    finally { setSyncing(false); }
  };

  return <div className="app-shell">
    <header className="topbar">
      <a href="/" className="brand-mark" aria-label="Relay overview"><span className="brand-glyph"><Sparkles size={17} /></span><span>Relay</span></a>
      <nav><span className="nav-item active"><Activity size={16} /> Resolution desk</span></nav>
      <div className="top-actions"><span className="live"><i /> {demo ? "Public demo" : "Live"}</span></div>
    </header>

    <main className="workspace">
      <section className="page-heading">
        <div><p className="eyebrow">LAST-MILE OPERATIONS</p><h1>NDR resolution desk</h1><p className="subhead">{demo ? "Open a shipment to reply as the customer. This demo uses sample data and a simulated TMS." : "Every failed delivery, one clear next action."}</p></div>
        {demo ? <button className="sync-button" aria-label="Reset demo" onClick={() => location.reload()}><RefreshCw size={16} /> Reset demo</button> :
          <button className="sync-button" onClick={sync} disabled={syncing}><RefreshCw size={16} className={syncing ? "spin" : ""} /> {syncing ? "Syncing all pages…" : "Sync TMS"}</button>}
      </section>

      {error && <div className="error-banner"><ShieldCheck size={16} /> {error}</div>}
      <MetricStrip metrics={data.metrics} />

      <section className="desk-card">
        <div className="desk-toolbar">
          <div className="search-box"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search AWB, customer, brand…" /></div>
          <Filter value={status} onChange={setStatus} label="Status" options={["new", "active", "awaiting_confirmation", "resolved", "handoff", "closed", "opted_out"]} />
          <Filter value={reason} onChange={setReason} label="Reason" options={["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY"]} />
          <Filter value={language} onChange={setLanguage} label="Language" options={["en", "hinglish", "hi", "ta"]} />
          <span className="row-count">{filtered.length} shipments</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Shipment</th><th>Customer</th><th>Failure reason</th><th>Language</th><th>Status</th><th>Last activity</th><th /></tr></thead>
            <tbody>
              {loading ? <SkeletonRows /> : filtered.slice(currentPage * 50, currentPage * 50 + 50).map((row) => <ShipmentRow key={row.awb} row={row} onOpen={() => setSelectedAwb(row.awb)} />)}
            </tbody>
          </table>
          {!loading && !filtered.length && <div className="empty-list"><PackageCheck size={26} /><strong>No shipments match</strong><span>Try clearing a filter or syncing the TMS.</span></div>}
        </div>
        {filtered.length > 50 && <div className="pager">
          <button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Previous</button>
          <span>{currentPage * 50 + 1}–{Math.min((currentPage + 1) * 50, filtered.length)} of {filtered.length}</span>
          <button disabled={(currentPage + 1) * 50 >= filtered.length} onClick={() => setPage(currentPage + 1)}>Next</button>
        </div>}
      </section>
    </main>
    {selected && <ConversationDrawer key={selected.awb} row={selected} demo={demo} onClose={() => setSelectedAwb(undefined)} onRefresh={load} />}
  </div>;
}

function MetricStrip({ metrics }: { metrics: Metrics }) {
  const cards = [
    { label: "Contacted", value: metrics.contacted.toLocaleString(), note: "conversations started", icon: MessageCircle, tone: "green" },
    { label: "Resolved", value: metrics.resolved.toLocaleString(), note: `${metrics.awaitingOps} need ops`, icon: CheckCircle2, tone: "blue" },
    { label: "Rescued", value: `${metrics.rescuedPercent}%`, note: `${metrics.rescued} shipments`, icon: PackageCheck, tone: "orange" },
    { label: "Median resolve", value: `${metrics.medianResolveMinutes}m`, note: "target < 120m", icon: Clock3, tone: "purple" },
    { label: "Cost / rescue", value: `₹${metrics.estimatedCostPerRescue}`, note: "estimated channel cost", icon: IndianRupee, tone: "sand" },
  ];
  return <section className="metrics">{cards.map(({ label, value, note, icon: Icon, tone }) => <article className="metric" key={label}>
    <div className={clsx("metric-icon", tone)}><Icon size={18} /></div><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div>
  </article>)}</section>;
}

function Filter({ value, onChange, label, options }: { value: string; onChange: (value: string) => void; label: string; options: string[] }) {
  return <label className="filter-select"><span>{label}</span><select value={value} onChange={(event) => onChange(event.target.value)}><option value="all">All</option>{options.map((option) => <option value={option} key={option}>{pretty(option)}</option>)}</select><ChevronDown size={14} /></label>;
}

function ShipmentRow({ row, onOpen }: { row: Row; onOpen: () => void }) {
  return <tr onClick={onOpen}>
    <td><div className="shipment-cell"><span className="parcel"><PackageCheck size={17} /></span><div><strong>{row.awb}</strong><small>{row.awb.startsWith("DLVSAMPLE") ? "Sample · " + row.brand : row.brand} · {row.codAmount ? `₹${row.codAmount}` : "COD"}</small></div></div></td>
    <td><div className="customer-cell"><strong>{row.conversation?.customer.name ?? row.city}</strong><small>{row.conversation?.customer.phoneMasked ?? "Not contacted"}</small></div></td>
    <td><Reason reason={row.reasonCode} /></td>
    <td><span className="language-pill"><Languages size={13} /> {languageName(row.language)}</span></td>
    <td><StatusBadge status={row.status} /></td>
    <td><span className="time-cell">{timeAgo(row.updatedAt)}</span></td>
    <td><button className="open-row" aria-label="Open conversation">›</button></td>
  </tr>;
}

function ConversationDrawer({ row, onClose, onRefresh, demo }: { row: Row; onClose: () => void; onRefresh: () => Promise<void>; demo?: DemoDesk }) {
  const conversation = row.conversation;
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const [tab, setTab] = useState<"chat" | "timeline">("chat");
  const [localError, setLocalError] = useState("");
  const [asCustomer, setAsCustomer] = useState(true);

  const start = async () => {
    setSending(true); setLocalError("");
    try {
      if (demo) {
        await demo.engine.start(row.awb);
        await onRefresh();
        return;
      }
      const response = await fetch("/api/ops/conversations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ awb: row.awb }) });
      if (!response.ok) throw new Error("This fixture AWB is not in the current sandbox. Sync TMS, then open a synced shipment.");
      await onRefresh();
    } catch (error) { setLocalError(String(error)); }
    finally { setSending(false); }
  };
  const busy = useRef(false);
  const submit = async (path: "takeover" | "messages" | "customer", body: object) => {
    if (!conversation || busy.current) return;
    busy.current = true;
    setSending(true);
    setLocalError("");
    try {
      if (demo) {
        if (path === "takeover") {
          await demo.engine.setTakeover(conversation.id, !conversation.humanTakeover);
          setAsCustomer(!conversation.humanTakeover);
        } else if (path === "customer") await demo.engine.receiveCustomerMessage(conversation.id, draft);
        else await demo.engine.humanMessage(conversation.id, draft);
      } else {
        const response = await fetch(`/api/ops/conversations/${conversation.id}/${path}`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error("Action rejected");
      }
      setDraft("");
      await onRefresh();
    } catch {
      setLocalError("Could not confirm the action. Check the conversation before trying again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  };
  const takeover = () => submit("takeover", { enabled: !conversation?.humanTakeover });
  const customerMode = Boolean(demo && asCustomer);
  const send = () => draft.trim() && submit(customerMode ? "customer" : "messages", { text: draft });
  const sample = row.awb.startsWith("DLVSAMPLE");
  const terminal = ["resolved", "closed", "opted_out"].includes(row.status);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [conversation?.messages.length, tab]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  return <div className="drawer-layer" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <aside className="drawer">
      <div className="drawer-head">
        <button className="back-button" aria-label="Close conversation" autoFocus onClick={onClose}><ArrowLeft size={18} /></button>
        <div><span className="mini-label">{row.brand}</span><h2>{row.awb}</h2></div>
        <StatusBadge status={row.status} />
      </div>
      <div className="shipment-summary">
        <div><UserRound size={15} /><span>{conversation?.customer.name ?? "Customer not contacted"}</span></div>
        <div><MapPin size={15} /><span>{conversation?.address.city ?? row.city}</span></div>
        <div><Languages size={15} /><span>{languageName(conversation?.language ?? row.language)}</span></div>
      </div>
      <div className="reason-banner"><Reason reason={row.reasonCode} /><span>Failed {timeAgo(row.attemptedAt)}</span></div>

      {!conversation ? <div className="start-state">
        <div className="start-illustration"><MessageCircle size={28} /><i><Sparkles size={12} /></i></div>
        <h3>{sample ? "Sample shipment · read only" : "Ready to reach the customer"}</h3><p>The opening message will match the failure reason and preferred language.</p>
        {localError && <div className="inline-error">{localError}</div>}
        <button className="primary-button" onClick={start} disabled={sending || sample}><Send size={16} /> {sending ? "Starting…" : "Start conversation"}</button>
      </div> : <>
        <div className="drawer-controls">
          <div className="tabs"><button className={tab === "chat" ? "active" : ""} onClick={() => setTab("chat")}>Conversation</button><button className={tab === "timeline" ? "active" : ""} onClick={() => setTab("timeline")}>Timeline <span>{conversation.timeline.length}</span></button></div>
          {demo ? <span className="chat-link">Simulated TMS</span> : <a className="chat-link" href={"/chat#" + conversation.id} target="_blank" rel="noreferrer">Customer chat</a>}
          {!terminal && <button className={clsx("takeover", conversation.humanTakeover && "engaged")} onClick={takeover} disabled={sending}><Headphones size={15} /> {conversation.humanTakeover ? "Release" : "Take over"}</button>}
        </div>
        {localError && <div role="alert" className="inline-error">{localError}</div>}
        {tab === "chat" ? <div className="chat-panel">
          <div className="messages">{conversation.messages.map((message) => <MessageBubble message={message} key={message.id} />)}<div ref={end} /></div>
          {demo && !terminal && <div className="demo-tools">
            <strong>{customerMode ? "Customer reply" : "Ops reply"}</strong>
            {conversation.humanTakeover && <button disabled={sending} onClick={() => { setAsCustomer(!asCustomer); setDraft(""); }}>{customerMode ? "Switch to ops" : "Switch to customer"}</button>}
            {customerMode && !conversation.humanTakeover && <button disabled={sending} onClick={() => setDraft(exampleReply(conversation))}>Use example</button>}
          </div>}
          {!terminal && (conversation.humanTakeover || customerMode) && <div className="composer"><textarea aria-label={customerMode ? "Customer message" : "Ops message"} value={draft} disabled={sending} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} maxLength={2000} placeholder={customerMode ? "Reply as the customer…" : "Reply as ops specialist…"} /><button aria-label="Send reply" onClick={send} disabled={sending || !draft.trim()}><Send size={17} /></button></div>}
          {!demo && !conversation.humanTakeover && conversation.status === "active" && <div className="automation-note"><Sparkles size={14} /> Agent is handling this conversation</div>}
          {conversation.outcome && <div className="outcome-card"><Check size={17} /><div><strong>Outcome recorded</strong><span>{conversation.outcome.summary}</span></div></div>}
        </div> : <TimelineView events={conversation.timeline} />}
      </>}
    </aside>
  </div>;
}

export function MessageBubble({ message }: { message: Message }) {
  if (message.role === "system") return <div className="system-message"><span>{message.text}</span></div>;
  return <div className={clsx("message-row", message.role)}><div className="bubble"><p>{message.role === "human" && <strong>Ops specialist · </strong>}{message.text}</p><time>{shortTime(message.at)}{message.role !== "customer" && <Check size={11} />}</time></div></div>;
}

function TimelineView({ events }: { events: Timeline[] }) {
  return <div className="timeline">{[...events].reverse().map((event, index) => <div className="timeline-event" key={event.id}><div className="timeline-line"><i className={index === 0 ? "latest" : ""} /></div><div><time>{formatDateTime(event.at)}</time><strong>{event.label}</strong>{event.detail && <p>{event.detail}</p>}</div></div>)}</div>;
}

function StatusBadge({ status }: { status: Status }) { return <span className={clsx("status", `status-${status}`)}><i />{pretty(status)}</span>; }
function Reason({ reason }: { reason: string }) {
  const icon = reason === "ADDRESS_ISSUE" ? MapPin : reason === "COD_NOT_READY" ? IndianRupee : reason === "CUSTOMER_REFUSED" ? ShieldCheck : reason === "FUTURE_DELIVERY_REQUESTED" ? Clock3 : MessageCircle;
  const Icon = icon;
  return <span className="reason"><Icon size={14} />{pretty(reason)}</span>;
}
function SkeletonRows() { return <>{Array.from({ length: 7 }).map((_, index) => <tr className="skeleton-row" key={index}><td colSpan={7}><span /></td></tr>)}</>; }
function pretty(value: string) { return value.toLowerCase().replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()); }
function languageName(value: string) { return ({ en: "English", hinglish: "Hinglish", hi: "हिन्दी", ta: "தமிழ்" } as Record<string, string>)[value] ?? value; }
function shortTime(value: string) { return new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit" }).format(new Date(value)); }
function formatDateTime(value: string) { return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value)); }
function timeAgo(value: string) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}
