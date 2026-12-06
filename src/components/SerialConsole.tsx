import { useEffect, useRef } from "react";
import { Download, Terminal, Trash2 } from "lucide-react";
import type { SerialLogEntry } from "../types/arduino";

interface SerialConsoleProps {
  logs: SerialLogEntry[];
  onClear: () => void;
}

export function SerialConsole({ logs, onClear }: SerialConsoleProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logs]);

  const handleExport = () => {
    if (logs.length === 0) return;
    const text = logs.map((l) => `[${l.timestamp}] ${l.raw}`).join("\n");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gi-enterprises-serial-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="panel console-panel">
      <div className="panel-header">
        <div className="panel-title-group">
          <Terminal size={16} className="icon-accent" />
          <h2>Serial Monitor Output</h2>
          <span className="count-pill">{logs.length} lines</span>
        </div>
        <div className="console-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleExport}
            disabled={logs.length === 0}
          >
            <Download size={13} />
            Export Log
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClear}
            disabled={logs.length === 0}
          >
            <Trash2 size={13} />
            Clear
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="console-body"
        role="log"
        aria-live="polite"
      >
        {logs.length === 0 ? (
          <div className="console-empty">
            No serial data yet. Click <strong>Connect COM Port</strong>{" "}
            (Chrome/Edge) or <strong>Run Demo</strong> to stream live data.
          </div>
        ) : (
          logs.map((entry) => (
            <div key={entry.id} className={`log-line log-${entry.level}`}>
              <span className="log-time">{entry.timestamp}</span>
              <span className="log-text">{entry.raw}</span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
