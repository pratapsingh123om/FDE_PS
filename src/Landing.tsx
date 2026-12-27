import ArrowRight from "lucide-react/dist/esm/icons/arrow-right.mjs";
import Check from "lucide-react/dist/esm/icons/check.mjs";
import PackageCheck from "lucide-react/dist/esm/icons/package-check.mjs";
import Sparkles from "lucide-react/dist/esm/icons/sparkles.mjs";
import "./landing.css";

export function Landing() {
  return <main className="landing">
    <header className="topbar">
      <div className="brand-mark"><span className="brand-glyph"><Sparkles size={17} /></span>Relay</div>
      <span className="landing-client">Dellivery · NDR rescue</span>
    </header>
    <div className="landing-body">
      <section className="landing-copy">
        <h1>Give a missed delivery a second chance.</h1>
        <p>When a cash-on-delivery attempt fails, Relay asks the customer what went wrong in English, Hindi, Hinglish or Tamil.</p>
        <p>It confirms a new slot, corrected address, prepaid request or return before updating the transport system. Ops can review the timeline and take over the chat.</p>
        <a className="landing-cta" href="/demo">Open interactive demo <ArrowRight size={19} /></a>
        <small>10 sample shipments · Simulated TMS · No sign-in</small>
      </section>
      <section className="landing-preview" aria-label="Example of a rescheduled delivery">
        <header><PackageCheck size={21} /> Wakefit <span>Customer unreachable</span></header>
        <div className="landing-chat">
          <p>We missed you today. When should we try again?</p>
          <p className="from-customer">Kal subah bhej do</p>
          <p>Kal subah dobara delivery karein? Haan ya Nahi?</p>
          <p className="from-customer">Haan, confirm</p>
        </div>
        <div className="landing-result"><Check size={18} /> <strong>Reattempt scheduled</strong><span>Tomorrow morning</span></div>
      </section>
    </div>
  </main>;
}
