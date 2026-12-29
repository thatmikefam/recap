import { useEffect, useState } from "react";
import type { ActionItem } from "../../shared/types";
import { go, useApp } from "../App";
import { api } from "../lib/api";
import { day } from "../lib/format";
import { Icon } from "./Icon";
import { useToast } from "./Toast";

type Group = { id: string; title: string; created_at: number; actions: ActionItem[] };

export function TodosView() {
  const { refresh } = useApp();
  const { copyText, toast } = useToast();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [showDone, setShowDone] = useState(false);

  useEffect(() => {
    api.allActions().then(setGroups).catch((e) => toast(e.message, "error"));
  }, [toast]);

  const toggle = async (g: Group, a: ActionItem) => {
    const actions = g.actions.map((x) => (x.id === a.id ? { ...x, done: !x.done } : x));
    setGroups((gs) => gs!.map((x) => (x.id === g.id ? { ...x, actions } : x)));
    try {
      await api.update(g.id, { actions });
      refresh();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const visible = (groups || []).map((g) => ({ ...g, shown: g.actions.filter((a) => (showDone ? a.done : !a.done)) })).filter((g) => g.shown.length);
  const asText = visible
    .map((g) => `## ${g.title}\n${g.shown.map((a) => `- [${a.done ? "x" : " "}] ${a.text}${a.owner ? ` (${a.owner}${a.due ? `, due ${a.due}` : ""})` : a.due ? ` (due ${a.due})` : ""}`).join("\n")}`)
    .join("\n\n");

  return (
    <div className="todos">
      <header className="m-head">
        <button className="icon-btn back" aria-label="All recordings" onClick={() => go("/")}>
          <Icon name="back" />
        </button>
        <div className="m-title-wrap">
          <h1 className="m-title static">Action items</h1>
          <p className="m-meta">From every recording, newest first.</p>
        </div>
        <div className="m-actions">
          <div className="seg-control" role="tablist">
            <button role="tab" aria-selected={!showDone} className={!showDone ? "on" : ""} onClick={() => setShowDone(false)}>
              Open
            </button>
            <button role="tab" aria-selected={showDone} className={showDone ? "on" : ""} onClick={() => setShowDone(true)}>
              Done
            </button>
          </div>
          <button className="btn btn-sm" onClick={() => copyText(asText, "Action items")}>
            <Icon name="copy" size={16} /> Copy
          </button>
        </div>
      </header>
      <div className="todos-body">
        {groups && !visible.length && <p className="muted">{showDone ? "Nothing checked off yet." : "You're clear. Nothing open."}</p>}
        {visible.map((g) => (
          <section key={g.id} className="todo-group">
            <button className="todo-source" onClick={() => go(`/m/${g.id}`)}>
              <strong>{g.title}</strong>
              <span className="muted">{day(g.created_at)}</span>
            </button>
            <ul className="actions">
              {g.shown.map((a) => (
                <li key={a.id} className={a.done ? "done" : ""}>
                  <input type="checkbox" checked={a.done} onChange={() => toggle(g, a)} aria-label="Done" />
                  <div className="action-body">
                    <span className="action-text static">{a.text}</span>
                    {(a.owner || a.due) && <span className="action-meta static">{[a.owner, a.due && `Due ${a.due}`].filter(Boolean).join(", ")}</span>}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
