import { useApp } from "../App";

export function Empty() {
  const { list, openNew } = useApp();
  return (
    <div className="empty">
      <div className="empty-inner">
        <h1>{list.length ? "Pick a recording, or start a new one." : "Record a conversation, or drop in audio you already have."}</h1>
        <p className="muted">
          You get a transcript with speakers, a summary and action items. Everything is editable, and every part copies straight into Claude.
        </p>
        <div className="empty-actions">
          <button className="btn btn-record btn-lg" onClick={() => openNew("record")}>
            <span className="rec-dot" /> Start recording
          </button>
          <button className="btn btn-lg" onClick={() => openNew("upload")}>
            Upload audio or video
          </button>
        </div>
      </div>
    </div>
  );
}
