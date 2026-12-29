import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Icon } from "./Icon";
import { useToast } from "./Toast";

export function ShareSetup({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<{ ready: boolean; url: string; key: string } | null>(null);
  const [error, setError] = useState("");
  const { copyText } = useToast();

  useEffect(() => {
    api.shareInfo().then(setInfo).catch((e) => setError(e.message));
  }, []);

  return (
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <header className="sheet-head">
          <h2 id="share-title">Share from Voice Memos</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </header>
        <div className="form">
          {error && <p className="error-text">{error}</p>}
          {info && !info.ready && (
            <>
              <p>Sharing needs cloud audio switched on. Run this once on your Mac, then open this again:</p>
              <div className="copy-field">
                <code>cd ~/code/recap && npm run share-setup</code>
                <button className="btn btn-sm" onClick={() => copyText("cd ~/code/recap && npm run share-setup", "Command")}>
                  Copy
                </button>
              </div>
            </>
          )}
          {info?.ready && (
            <>
              <p className="muted">
                iPhone only lets App Store apps sit in the share sheet, so a Shortcut carries the memo to Recap. Build it once on your iPhone; it takes about two minutes.
                Recap then transcribes and summarizes in the cloud, so you don't need to open it.
              </p>
              <ol className="steps">
                <li>
                  Open <b>Shortcuts</b>, tap <b>+</b>, and name it <b>Recap</b>.
                </li>
                <li>
                  Tap the <b>i</b> button (or the shortcut's name, then Details) and turn on <b>Show in Share Sheet</b>. Set the input it receives to <b>Files</b> and <b>Media</b>.
                </li>
                <li>
                  Add the action <b>Get Contents of URL</b> and paste this as the URL:
                  <div className="copy-field">
                    <code>{info.url}</code>
                    <button className="btn btn-sm" onClick={() => copyText(info.url, "Address")}>
                      Copy
                    </button>
                  </div>
                </li>
                <li>
                  Tap the arrow on that action. Set <b>Method</b> to <b>POST</b>. Under <b>Headers</b>, add one with key <b>Authorization</b> and this value:
                  <div className="copy-field">
                    <code>Bearer {info.key}</code>
                    <button className="btn btn-sm" onClick={() => copyText(`Bearer ${info.key}`, "Key")}>
                      Copy
                    </button>
                  </div>
                </li>
                <li>
                  Add a second header with key <b>X-Title</b>. For its value, insert the <b>Shortcut Input</b> variable, tap it, and pick <b>Name</b>. That keeps the memo's title.
                </li>
                <li>
                  Set <b>Request Body</b> to <b>File</b>, and choose <b>Shortcut Input</b> as the file.
                </li>
                <li>
                  Add <b>Show Notification</b> with the text <b>Sent to Recap</b>.
                </li>
                <li>
                  In Voice Memos, open a memo, tap <b>...</b> then <b>Share</b>, and pick <b>Recap</b>. It shows up in your list within a minute or two.
                </li>
              </ol>
              <p className="muted small">The key is tied to your password. If you change the password, update the Authorization header with the new key from here.</p>
            </>
          )}
          {!info && !error && <p className="muted">Loading</p>}
        </div>
      </div>
    </div>
  );
}
