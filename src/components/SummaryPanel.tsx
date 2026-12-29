import { useMemo, useState } from "react";
import { renderMarkdown } from "../lib/markdown";
import { summaryText } from "../lib/format";
import { Icon } from "./Icon";
import { useMeeting } from "./MeetingView";
import { useToast } from "./Toast";

export function SummaryPanel({ onRewrite, busy }: { onRewrite: () => void; busy: boolean }) {
  const { m, patch } = useMeeting();
  const { copyText } = useToast();
  const [editing, setEditing] = useState(false);
  const html = useMemo(() => renderMarkdown(m.summary), [m.summary]);

  return (
    <section className="panel panel-summary" aria-labelledby="h-summary">
      <div className="panel-head">
        <h2 id="h-summary">Summary</h2>
        <div className="panel-tools">
          <button className="tool" onClick={() => setEditing(!editing)} disabled={!m.summary && busy}>
            {editing ? <Icon name="check" size={16} /> : <Icon name="edit" size={16} />} {editing ? "Done" : "Edit"}
          </button>
          <button className="tool" onClick={onRewrite} disabled={!m.segments.length || busy}>
            <Icon name="refresh" size={16} /> Rewrite
          </button>
          <button className="tool" onClick={() => copyText(summaryText(m), "Summary")}>
            <Icon name="copy" size={16} /> Copy
          </button>
        </div>
      </div>

      {editing ? (
        <textarea
          className="md-edit"
          value={m.summary}
          onChange={(e) => patch({ summary: e.target.value })}
          spellCheck
          aria-label="Summary in Markdown"
          style={{ minHeight: `${Math.min(900, 160 + m.summary.split("\n").length * 24)}px` }}
        />
      ) : m.summary ? (
        <div className="prose" dangerouslySetInnerHTML={{ __html: html }} onDoubleClick={() => setEditing(true)} />
      ) : (
        <p className="muted">{busy ? "The summary appears here when the transcript is done." : "No summary yet."}</p>
      )}

      <details className="my-notes" open={!!m.notes}>
        <summary>Your notes</summary>
        <textarea
          rows={3}
          placeholder="Context the AI should know, or your own thoughts. Rewrite uses these."
          value={m.notes}
          onChange={(e) => patch({ notes: e.target.value })}
        />
      </details>
    </section>
  );
}
