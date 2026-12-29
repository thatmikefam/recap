import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { MeetingListItem, SessionInfo, Usage } from "../shared/types";
import { api } from "./lib/api";
import { Login } from "./components/Login";
import { Sidebar } from "./components/Sidebar";
import { MeetingView } from "./components/MeetingView";
import { NewSheet } from "./components/NewSheet";
import { TodosView } from "./components/TodosView";
import { Empty } from "./components/Empty";
import { ToastProvider } from "./components/Toast";

export type Route = { name: "home" } | { name: "meeting"; id: string } | { name: "todos" };

function parseRoute(): Route {
  const h = location.hash.replace(/^#\/?/, "");
  const [a, b] = h.split("/");
  if (a === "m" && b) return { name: "meeting", id: b };
  if (a === "todos") return { name: "todos" };
  return { name: "home" };
}

export const go = (path: string) => {
  location.hash = path;
};

interface AppCtx {
  session: SessionInfo;
  usage?: Usage;
  list: MeetingListItem[];
  refresh: () => Promise<void>;
  refreshUsage: () => Promise<void>;
  openNew: (mode: "record" | "upload") => void;
}
const Ctx = createContext<AppCtx>(null as unknown as AppCtx);
export const useApp = () => useContext(Ctx);

export default function App() {
  const [session, setSession] = useState<(SessionInfo & { setupNeeded?: boolean }) | null>(null);
  const [route, setRoute] = useState<Route>(parseRoute());
  const [list, setList] = useState<MeetingListItem[]>([]);
  const [usage, setUsage] = useState<Usage>();
  const [sheet, setSheet] = useState<null | "record" | "upload">(null);

  const loadSession = useCallback(async () => {
    try {
      const s = await api.session();
      setSession(s);
      setUsage(s.usage);
    } catch {
      setSession({ authed: false });
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      setList(await api.list());
    } catch {
      /* signed out or offline */
    }
  }, []);
  const refreshUsage = useCallback(async () => {
    try {
      setUsage(await api.usage());
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    loadSession();
    const onHash = () => setRoute(parseRoute());
    const onOut = () => setSession({ authed: false });
    window.addEventListener("hashchange", onHash);
    window.addEventListener("recap:signed-out", onOut);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("recap:signed-out", onOut);
    };
  }, [loadSession]);

  useEffect(() => {
    if (!session?.authed) return;
    refresh();
    const onFocus = () => {
      refresh();
      refreshUsage();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [session?.authed, refresh, refreshUsage]);

  if (!session) return <div className="boot" />;
  if (!session.authed) return <Login setupNeeded={!!session.setupNeeded} onDone={loadSession} />;

  const detail = route.name !== "home";
  return (
    <ToastProvider>
      <Ctx.Provider value={{ session, usage, list, refresh, refreshUsage, openNew: setSheet }}>
        <div className={`shell ${detail ? "shell-detail" : "shell-home"}`}>
          <Sidebar route={route} />
          <main className="main">
            {route.name === "meeting" && <MeetingView key={route.id} id={route.id} />}
            {route.name === "todos" && <TodosView />}
            {route.name === "home" && <Empty />}
          </main>
        </div>
        {sheet && <NewSheet mode={sheet} onClose={() => setSheet(null)} />}
      </Ctx.Provider>
    </ToastProvider>
  );
}
