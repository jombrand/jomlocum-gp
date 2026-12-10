import { useCallback, useEffect, useRef, useState } from "react";
import { api, token, BOT, type Me } from "./api";
import { useRoute, Notice } from "./ui";
import Jobs from "./screens/Jobs";
import Job from "./screens/Job";
import Post from "./screens/Post";
import My from "./screens/My";
import Alerts from "./screens/Alerts";
import Events from "./screens/Events";
import Profile from "./screens/Profile";
import Privacy from "./screens/Privacy";
import Details from "./screens/Details";

declare global { interface Window { Telegram?: any; onTelegramAuth?: (u: any) => void } }
export const tgApp = () => window.Telegram?.WebApp?.initData ? window.Telegram.WebApp : null;

export interface Session { me: Me | null; loading: boolean; refresh: () => Promise<void>; signOut: () => void }

export default function App() {
  const [route, go] = useRoute();
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  const refresh = useCallback(async () => {
    if (!token.get()) { setMe(null); return; }
    try { setMe(await api<Me>("/me")); } catch { setMe(null); }
  }, []);

  useEffect(() => {
    const tg = tgApp();
    if (tg) { tg.ready(); tg.expand(); document.documentElement.classList.add("in-tg"); }
    (async () => {
      try {
        if (tg && !token.get()) {
          const r = await api<{ token: string; profile: Me }>("/auth", { method: "POST", body: { initData: tg.initData } });
          token.set(r.token);
        }
        await refresh();
      } catch (e) { setErr((e as Error).message); }
      setLoading(false);
    })();
  }, [refresh]);

  const signOut = () => { token.clear(); setMe(null); };
  const s: Session = { me, loading, refresh, signOut };
  const path = route.split("?")[0];
  const parts = path.split("/").filter(Boolean);

  // D-28: signed-in members must submit verification details before private screens (browsing jobs/events stays public)
  const needsDetails = me && !me.details_complete && !["privacy", "jobs", "job", "events"].includes(parts[0]);

  let screen;
  if (needsDetails) screen = <Details s={s} first />;
  else switch (parts[0]) {
    case "job": screen = <Job ref_={parts[1]} date={/^\d{4}-\d{2}-\d{2}$/.test(parts[2] ?? "") ? parts[2] : undefined} s={s} />; break;
    case "post": screen = <Gate s={s}><Post s={s} /></Gate>; break;
    case "my": screen = <Gate s={s}><My s={s} /></Gate>; break;
    case "alerts": screen = <Gate s={s}><Alerts s={s} /></Gate>; break;
    case "events": screen = parts[1] === "new" ? <Gate s={s}><Events s={s} create /></Gate> : <Events s={s} />; break;
    case "profile": screen = <Gate s={s}><Profile s={s} /></Gate>; break;
    case "details": screen = <Gate s={s}><Details s={s} /></Gate>; break;
    case "privacy": screen = <Privacy s={s} />; break;
    default: screen = <Jobs s={s} />;
  }

  const tab = (to: string, icon: string, label: string) => (
    <a href={`#${to}`} className={`tab ${parts[0] === to.slice(1).split("/")[0] ? "on" : ""}`} aria-current={parts[0] === to.slice(1) ? "page" : undefined}>
      <span aria-hidden>{icon}</span>{label}
    </a>
  );

  return (
    <div className="app">
      <header className="top">
        <a href="#/jobs" className="brand" aria-label="GP LocumJom home"><span aria-hidden>🩺</span> GP LocumJom</a>
        <nav className="toplinks">
          <a href="#/events">Events</a>
          {me ? <a href="#/profile" className="avatar" title="Profile">{(me.display_name ?? "?").slice(0, 1).toUpperCase()}</a> : <a href="#/profile">Sign in</a>}
        </nav>
      </header>
      {err && <Notice kind="error">{err}</Notice>}
      <main>{loading ? <div className="spinner" aria-label="Loading" /> : screen}</main>
      <nav className="tabs" aria-label="Main">
        {tab("/jobs", "🔎", "Jobs")}
        {tab("/post", "✍️", "Post")}
        {tab("/my", "📋", "My jobs")}
        {tab("/alerts", "🔔", "Alerts")}
      </nav>
      <span hidden>{go.length}</span>
    </div>
  );
}

/** Sign-in gate: inside Telegram we auto-auth; in a browser we show the Telegram Login Widget. */
function Gate({ s, children }: { s: Session; children: React.ReactNode }) {
  if (s.me) return <>{children}</>;
  return <SignIn s={s} />;
}

export function SignIn({ s }: { s: Session }) {
  const box = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    window.onTelegramAuth = async (u) => {
      try {
        const r = await api<{ token: string }>("/auth", { method: "POST", body: { widget: u } });
        token.set(r.token);
        await s.refresh();
      } catch (e) { setErr((e as Error).message); }
    };
    const sc = document.createElement("script");
    sc.src = "https://telegram.org/js/telegram-widget.js?22";
    sc.async = true;
    sc.setAttribute("data-telegram-login", BOT);
    sc.setAttribute("data-size", "large");
    sc.setAttribute("data-onauth", "onTelegramAuth(user)");
    sc.setAttribute("data-request-access", "write");
    box.current?.replaceChildren(sc);
  }, [s]);
  return (
    <section className="card signin">
      <h2>Sign in with Telegram</h2>
      <p className="muted">One account for the Telegram group, the bot and this app. Free for doctors, medical assistants, clinic assistants and clinics.</p>
      <div ref={box} className="widget" />
      <p className="small muted">Prefer Telegram? Open <a href={`https://t.me/${BOT}?start=onb`}>@{BOT}</a> and tap <b>📱 Open GP LocumJom</b>.</p>
      {err && <Notice kind="error">{err}</Notice>}
    </section>
  );
}
