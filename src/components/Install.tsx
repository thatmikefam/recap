import { useEffect, useState } from "react";

let deferred: any = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferred = e;
  window.dispatchEvent(new Event("recap:installable"));
});

const standalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function InstallButton() {
  const [can, setCan] = useState(!!deferred);
  const [hint, setHint] = useState(false);
  useEffect(() => {
    const on = () => setCan(true);
    window.addEventListener("recap:installable", on);
    return () => window.removeEventListener("recap:installable", on);
  }, []);
  if (standalone()) return null;
  if (can)
    return (
      <button
        className="link-btn"
        onClick={async () => {
          deferred?.prompt();
          await deferred?.userChoice;
          deferred = null;
          setCan(false);
        }}
      >
        Install app
      </button>
    );
  return (
    <>
      <button className="link-btn" onClick={() => setHint((h) => !h)}>
        Install app
      </button>
      {hint && (
        <p className="install-hint">
          {isIOS()
            ? "In Safari, tap Share, then Add to Home Screen."
            : /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent)
              ? "In Safari, choose File, then Add to Dock."
              : "Open this page in Chrome or Edge and use Install in the address bar."}
        </p>
      )}
    </>
  );
}
