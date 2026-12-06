import { useState } from "react";
import {
  AlertCircle,
  Check,
  Code2,
  Cpu,
  Play,
  Radio,
  Share2,
  Square,
  Sun,
} from "lucide-react";
import { LcdDisplay } from "./components/LcdDisplay";
import { SketchModal } from "./components/SketchModal";
import { useLiveMirror } from "./hooks/useLiveMirror";
import { useSixLcdStations } from "./hooks/useSixLcdStations";
import type { HostMode, LcdTheme } from "./types/arduino";
import { buildLcdLines } from "./utils/serialParser";

const BAUD_RATES = [9600, 19200, 38400, 57600, 115200];

export function App() {
  const {
    isSupported,
    baudRate,
    setBaudRate,
    slots,
    isDemoAll,
    anyConnected,
    error,
    connectSlot,
    disconnectSlot,
    startDemoAll,
    stopDemoAll,
  } = useSixLcdStations();

  const [lcdTheme, setLcdTheme] = useState<LcdTheme>("green");
  const [sketchOpen, setSketchOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const localHostMode: HostMode = anyConnected
    ? "com"
    : isDemoAll
      ? "demo"
      : "offline";

  const {
    syncStatus,
    broadcastEnabled,
    setBroadcastEnabled,
    isBroadcasting,
    isMirroring,
    remoteSnapshot,
    shareUrl,
  } = useLiveMirror({
    hostMode: localHostMode,
    baudRate,
    lcdTheme,
    slots,
  });

  const viewSlots =
    isMirroring && remoteSnapshot ? remoteSnapshot.slots : slots;
  const viewLcdTheme =
    isMirroring && remoteSnapshot ? remoteSnapshot.lcdTheme : lcdTheme;

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <Cpu size={22} />
          </div>
          <div>
            <h1>GI Enterprises — 6× LCD Monitor</h1>
            <p className="brand-sub">
              6× 20×4 I2C LCD Views · Dual-Stage Bulb Tester (18W + 5W · INA219)
            </p>
          </div>
        </div>

        <div className="toolbar">
          <div className="connection-badge-wrap">
            <span
              className={`status-dot ${
                anyConnected
                  ? "dot-online"
                  : isDemoAll
                    ? "dot-demo"
                    : isMirroring
                      ? "dot-mirror"
                      : "dot-offline"
              }`}
            />
            <span className="status-text">
              {anyConnected
                ? `COM Active (${baudRate})`
                : isDemoAll
                  ? "Demo Mode (6×)"
                  : isMirroring && remoteSnapshot
                    ? `Mirroring Live (${remoteSnapshot.hostMode === "com" ? "COM" : "Demo"})`
                    : "Offline"}
            </span>
          </div>

          {!isMirroring && (
            <>
              <label className="baud-select-wrap">
                <span className="sr-only">Baud Rate</span>
                <select
                  value={baudRate}
                  onChange={(e) => setBaudRate(Number(e.target.value))}
                  disabled={anyConnected}
                  className="baud-select"
                  aria-label="Serial Baud Rate"
                >
                  {BAUD_RATES.map((rate) => (
                    <option key={rate} value={rate}>
                      {rate} baud
                    </option>
                  ))}
                </select>
              </label>

              {!isDemoAll ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={startDemoAll}
                  disabled={anyConnected}
                >
                  <Play size={15} />
                  Run Demo (All 6)
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={stopDemoAll}
                >
                  <Square size={14} />
                  Stop Demo
                </button>
              )}

              <button
                type="button"
                className="btn btn-ghost"
                onClick={() =>
                  setLcdTheme((prev) => (prev === "green" ? "blue" : "green"))
                }
                title="Switch LCD Backlight Color"
              >
                <Sun size={15} />
                {viewLcdTheme === "green" ? "Green LCD" : "Blue LCD"}
              </button>
            </>
          )}

          {(anyConnected || isDemoAll) && (
            <button
              type="button"
              className={`btn ${isBroadcasting ? "btn-live" : "btn-ghost"}`}
              onClick={() => setBroadcastEnabled(!broadcastEnabled)}
              title="Broadcast your 6 LCD views to anyone opening this URL"
            >
              <Radio size={15} />
              {broadcastEnabled
                ? syncStatus === "connected"
                  ? "Live Mirror ON"
                  : "Syncing..."
                : "Mirror Paused"}
            </button>
          )}

          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleCopyShareLink}
            title="Copy URL to share live 6-LCD view"
          >
            {copiedLink ? <Check size={15} /> : <Share2 size={15} />}
            {copiedLink ? "Copied!" : "Share URL"}
          </button>

          {!isMirroring && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setSketchOpen(true)}
            >
              <Code2 size={16} />
              Sketch
            </button>
          )}
        </div>
      </header>

      {isMirroring && remoteSnapshot && (
        <div className="notice-banner notice-live">
          <Radio size={16} />
          <span>
            <strong>Live View-Only Mirror:</strong> Watching real-time 6× LCD
            screen from Host PC (
            {remoteSnapshot.hostMode === "com"
              ? `COM ${remoteSnapshot.baudRate} baud`
              : "Demo Mode"}
            ). Controls are locked to the host.
          </span>
        </div>
      )}

      {!isSupported && !isMirroring && (
        <div className="notice-banner notice-warn">
          <AlertCircle size={16} />
          <span>
            Web Serial API is not available in this browser. Open this page in{" "}
            <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong> to
            connect COM ports, or use <strong>Run Demo (All 6)</strong>.
          </span>
        </div>
      )}

      {error && (
        <div className="notice-banner notice-error">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      <main className="lcd-grid-6">
        {viewSlots.map((slot, idx) => {
          const lines = buildLcdLines(
            slot.telemetry,
            slot.counters,
            slot.failMessage,
            slot.isConnected,
            slot.isSimulating,
          );
          return (
            <LcdDisplay
              key={slot.id}
              title={slot.label}
              lines={lines}
              theme={viewLcdTheme}
              state={slot.telemetry.state}
              isActive={slot.isConnected || slot.isSimulating}
              isConnected={slot.isConnected}
              isSupported={isSupported}
              isMirroring={isMirroring}
              onConnect={() => connectSlot(idx)}
              onDisconnect={() => disconnectSlot(idx)}
            />
          );
        })}
      </main>

      <SketchModal isOpen={sketchOpen} onClose={() => setSketchOpen(false)} />
    </div>
  );
}

export default App;
