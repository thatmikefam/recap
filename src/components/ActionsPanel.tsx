import type { ActionItem } from "../../shared/types";
import { actionsText, clock } from "../lib/format";
import { Icon } from "./Icon";
import { useMeeting } from "./MeetingView";
import { useToast } from "./Toast";

export function ActionsPanel({ onFind }: { onFind: () => void }) {
  const { m, patch, player } = useMeeting();
  const { copyText } = useToast();
  const set = (id: string, p: Partial<ActionItem>) => patch({ actions: m.actions.map((a) => (a.id === id ? { ...a, ...p } : a)) });
  const add = () =>
    patch({ actions: [...m.actions, { id: crypto.randomUUID().slice(0, 8), text: "", owner: "", due: "", done: false, manual: true }] });
  const open = m.actions.filter((a) => !a.done);
  const done = m.actions.filter((a) => a.done);

  return (
    <section className="panel panel-actions" aria-labelledby="h-actions">
      <div className="panel-head">
        <h2 id="h-actions">Action items</h2>
        <div className="panel-tools">
          <button className="tool" onClick={onFind} disabled={!m.segments.length}>
            <Icon name="refresh" size={16} /> Find more
          </button>
          <button className="tool" onClick={() => copyText(actionsText(m, false), "Action items")}>
            <Icon name="copy" size={16} /> Copy
          </button>
        </div>
      </div>
      <datalist id="owners">
        {m.speakers.map((s) => (
          <option key={s.id} value={s.name} />
        ))}
      </datalist>
      {!m.actions.length && <p className="muted">None yet.</p>}
      <ul className="actions">
        {[...open, ...done].map((a) => (
          <li key={a.id} className={a.done ? "done" : ""}>
            <input type="checkbox" checked={a.done} aria-label="Done" onChange={(e) => set(a.id, { done: e.target.checked })} />
            <div className="action-body">
              <textarea
                className="action-text"
                rows={1}
                value={a.text}
                placeholder="What needs doing"
                autoFocus={a.manual && !a.text}
                onChange={(e) => set(a.id, { text: e.target.value, manual: true })}
                onInput={(e) => {
                  const t = e.currentTarget;
                  t.style.height = "auto";
                  t.style.height = t.scrollHeight + "px";
                }}
                ref={(t) => {
                  if (t) {
                    t.style.height = "auto";
                    t.style.height = t.scrollHeight + "px";
                  }
                }}
              />
              <div className="action-meta">
                <input list="owners" placeholder="Owner" value={a.owner} onChange={(e) => set(a.id, { owner: e.target.value, manual: true })} aria-label="Owner" />
                <input placeholder="Due" value={a.due} onChange={(e) => set(a.id, { due: e.target.value, manual: true })} aria-label="Due" />
                {a.at != null && player && (
                  <button className="ts" onClick={() => player.seek(a.at!)} title="Play from here">
                    {clock(a.at)}
                  </button>
                )}
              </div>
            </div>
            <button className="icon-btn subtle" aria-label="Delete action item" onClick={() => patch({ actions: m.actions.filter((x) => x.id !== a.id) })}>
              <Icon name="x" size={15} />
            </button>
          </li>
        ))}
      </ul>
      <button className="tool add" onClick={add}>
        <Icon name="plus" size={16} /> Add action item
      </button>
    </section>
  );
}
