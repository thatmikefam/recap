import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { copy } from "../lib/format";

type Toast = { id: number; text: string; tone?: "error" };
const Ctx = createContext<{ toast: (text: string, tone?: "error") => void; copyText: (text: string, label: string) => void }>({
  toast: () => {},
  copyText: () => {},
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const n = useRef(0);
  const toast = useCallback((text: string, tone?: "error") => {
    const id = ++n.current;
    setItems((x) => [...x.slice(-2), { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), tone === "error" ? 5000 : 2200);
  }, []);
  const copyText = useCallback(
    async (text: string, label: string) => {
      if (!text.trim()) return toast(`Nothing to copy yet`, "error");
      toast((await copy(text)) ? `${label} copied` : "Couldn't reach the clipboard", undefined);
    },
    [toast],
  );
  return (
    <Ctx.Provider value={{ toast, copyText }}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.tone === "error" ? "toast-error" : ""}`}>
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
