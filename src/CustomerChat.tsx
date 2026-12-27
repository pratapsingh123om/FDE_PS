import { useEffect, useRef, useState } from "react";
import { MessageBubble } from "./App";
import type { Message } from "../server/domain";

interface Chat {
  brand: string;
  status: string;
  messages: Message[];
}

export function CustomerChat() {
  const path = "/api/chat/" + encodeURIComponent(location.hash.slice(1));
  const [chat, setChat] = useState<Chat>();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const response = await fetch(path);
        if (!response.ok) throw new Error();
        const next = await response.json();
        if (!cancelled) setChat(next);
      } catch {
        if (!cancelled) setError("Chat unavailable. Check your link or connection.");
      } finally {
        if (!cancelled) timer = setTimeout(refresh, 2000);
      }
    };
    void refresh();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [path]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [chat?.messages.length]);
  const send = async () => {
    if (sending || !draft.trim()) return;
    setSending(true);
    setError("");
    try {
      const response = await fetch(path + "/messages", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: draft }),
      });
      if (!response.ok) throw new Error();
      setDraft("");
    } catch {
      setError("Could not confirm delivery of your reply. Check the chat before retrying.");
    } finally {
      setSending(false);
    }
  };
  const closed = chat && ["closed", "resolved", "opted_out"].includes(chat.status);
  return <main className="customer-chat">
    <header>{chat?.brand ?? "Dellivery"} · Delivery support</header>
    <div className="messages" aria-live="polite">
      {chat?.messages.map(message => <MessageBubble key={message.id} message={message} />)}
      <div ref={end} />
    </div>
    {error && <p role="alert" className="inline-error">{error}</p>}
    {closed ? <div className="automation-note">Conversation ended</div> : chat && <form className="composer" onSubmit={event => { event.preventDefault(); void send(); }}>
      <textarea aria-label="Your message" placeholder="Type a message" value={draft} maxLength={2000}
        onChange={event => setDraft(event.target.value)} disabled={sending}
        onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} />
      <button disabled={sending || !draft.trim()} aria-label="Send message">➤</button>
    </form>}
  </main>;
}
