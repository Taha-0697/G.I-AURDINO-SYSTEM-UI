import { useState } from "react";
import {
  AlertCircle,
  Check,
  Code2,
  Cpu,
  Eye,
  LogOut,
  Play,
  Plug,
  Radio,
  Share2,
  ShieldCheck,
  Square,
  Sun,
} from "lucide-react";
import { LcdDisplay } from "./components/LcdDisplay";
import { SketchModal } from "./components/SketchModal";
import { useLiveMirror } from "./hooks/useLiveMirror";
import { useSixLcdStations } from "./hooks/useSixLcdStations";
import type { HostMode, LcdTheme, UserRole } from "./types/arduino";
import { buildLcdLines, parseSerialLine } from "./utils/serialParser";

const BAUD_RATES = [9600, 19200, 38400, 57600, 115200];
const ROLE_STORAGE_KEY = "gi_bulb_tester_role";

function getInitialRole(): { role: UserRole | null; lockedByUrl: boolean } {
  if (typeof window === "undefined") {
    return { role: null, lockedByUrl: false };
  }
  const params = new URLSearchParams(window.location.search);
  const urlRole = params.get("role")?.toLowerCase();
  if (urlRole === "admin") {
    return { role: "admin", lockedByUrl: true };
  }
  if (urlRole === "operator") {
    return { role: "operator", lockedByUrl: false };
  }
  const saved = window.localStorage.getItem(ROLE_STORAGE_KEY);
  if (saved === "operator" || saved === "admin") {
    return { role: saved, lockedByUrl: false };
  }
  return { role: null, lockedByUrl: false };
}

export function App() {
  const [initialRoleState] = useState(getInitialRole);
  const [role, setRole] = useState<UserRole | null>(initialRoleState.role);
  const lockedByUrl = initialRoleState.lockedByUrl;

  const isOperator = role === "operator";
  const isAdmin = role === "admin";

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
  } = useSixLcdStations(isOperator);

  const [lcdTheme, setLcdTheme] = useState<LcdTheme>("green");
  const [sketchOpen, setSketchOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const localHostMode: HostMode =
    isOperator && anyConnected
      ? "com"
      : isOperator && isDemoAll
        ? "demo"
        : "offline";

  const {
    syncStatus,
    broadcastEnabled,
    setBroadcastEnabled,
    isBroadcasting,
    isMirroring,
    remoteSnapshot,
  } = useLiveMirror({
    hostMode: localHostMode,
    baudRate,
    lcdTheme,
    slots,
  });

  // Admins always mirror the live host if available; Operators see local + mirror if idle
  const effectiveMirroring =
    (isAdmin && remoteSnapshot !== null) || isMirroring;
  const rawSlots =
    effectiveMirroring && remoteSnapshot ? remoteSnapshot.slots : slots;
  const viewLcdTheme =
    effectiveMirroring && remoteSnapshot ? remoteSnapshot.lcdTheme : lcdTheme;

  // For Admin, only show LCDs that are actively connected (COM or Demo)
  const visibleSlots = isAdmin
    ? rawSlots.filter((slot) => slot.isConnected || slot.isSimulating)
    : rawSlots;

  const handleSelectRole = (nextRole: UserRole) => {
    setRole(nextRole);
    try {
      window.localStorage.setItem(ROLE_STORAGE_KEY, nextRole);
    } catch {
      // Ignore storage errors
    }
  };

  const handleSwitchRole = () => {
    if (lockedByUrl) return;
    if (isDemoAll) stopDemoAll();
    setRole(null);
    try {
      window.localStorage.removeItem(ROLE_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  const handleCopyAdminLink = async () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("role", "admin");
      await navigator.clipboard.writeText(url.toString());
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  if (!role) {
    return (
      <div className="app-shell role-gate-shell">
        <div className="role-gate-card">
          <div className="role-gate-header">
            <div className="brand-icon">
              <Cpu size={24} />
            </div>
            <div>
              <h1>GI Enterprises — Arduino Bulb Tester</h1>
              <p className="brand-sub">
                Select your role to continue to the 6× 20×4 LCD Monitor
              </p>
            </div>
          </div>

          <div className="role-options">
            <button
              type="button"
              className="role-option-btn"
              onClick={() => handleSelectRole("operator")}
            >
              <div className="role-option-icon role-icon-operator">
                <Plug size={22} />
              </div>
              <div className="role-option-body">
                <strong>Operator</strong>
                <span>
                  View all 6 LCDs, connect Arduino COM ports, run Demo, and
                  broadcast live to Admins.
                </span>
              </div>
            </button>

            <button
              type="button"
              className="role-option-btn"
              onClick={() => handleSelectRole("admin")}
            >
              <div className="role-option-icon role-icon-admin">
                <Eye size={22} />
              </div>
              <div className="role-option-body">
                <strong>Admin (View Only)</strong>
                <span>
                  Watch the live mirrored 6× 20×4 LCD screens in real time.
                  Cannot connect or stop COM ports.
                </span>
              </div>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <Cpu size={22} />
          </div>
          <div>
            <h1>GI Enterprises — Arduino Program</h1>
            <p className="brand-sub">
              6× 20×4 I2C LCD Mirror &amp; Dual-Stage Bulb Tester (18W + 5W ·
              INA219)
            </p>
          </div>
        </div>

        <div className="toolbar">
          <div
            className={`role-badge ${isOperator ? "role-badge-operator" : "role-badge-admin"}`}
          >
            {isOperator ? <Plug size={13} /> : <ShieldCheck size={13} />}
            <span>{isOperator ? "Operator" : "Admin · View Only"}</span>
          </div>

          <div className="connection-badge-wrap">
            <span
              className={`status-dot ${
                isOperator && anyConnected
                  ? "dot-online"
                  : isOperator && isDemoAll
                    ? "dot-demo"
                    : effectiveMirroring
                      ? "dot-mirror"
                      : "dot-offline"
              }`}
            />
            <span className="status-text">
              {isOperator && anyConnected
                ? `COM Active (${baudRate})`
                : isOperator && isDemoAll
                  ? "Demo Mode (6×)"
                  : effectiveMirroring && remoteSnapshot
                    ? `Mirroring Live (${remoteSnapshot.hostMode === "com" ? "COM" : "Demo"})`
                    : isAdmin
                      ? "Waiting for Operator"
                      : "Offline"}
            </span>
          </div>

          <div
            className="connection-badge-wrap"
            title="Cross-network live mirror connection"
          >
            <span
              className={`status-dot ${
                syncStatus === "connected"
                  ? "dot-mirror"
                  : syncStatus === "connecting"
                    ? "dot-demo"
                    : "dot-offline"
              }`}
            />
            <span className="status-text">
              {syncStatus === "connected"
                ? "Cloud Sync: Online"
                : syncStatus === "connecting"
                  ? "Cloud Sync: Connecting..."
                  : "Cloud Sync: Reconnecting"}
            </span>
          </div>

          {isOperator && !effectiveMirroring && (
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

          {isOperator && (anyConnected || isDemoAll) && (
            <button
              type="button"
              className={`btn ${isBroadcasting ? "btn-live" : "btn-ghost"}`}
              onClick={() => setBroadcastEnabled(!broadcastEnabled)}
              title="Broadcast your 6 LCD views to Admins"
            >
              <Radio size={15} />
              {broadcastEnabled
                ? syncStatus === "connected"
                  ? "Live Mirror ON"
                  : "Syncing..."
                : "Mirror Paused"}
            </button>
          )}

          {isOperator && (
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={handleCopyAdminLink}
                title="Copy View-Only Admin URL"
              >
                {copiedLink ? <Check size={15} /> : <Share2 size={15} />}
                {copiedLink ? "Copied!" : "Share Admin URL"}
              </button>

              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setSketchOpen(true)}
              >
                <Code2 size={16} />
                Sketch
              </button>
            </>
          )}

          {!lockedByUrl && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={handleSwitchRole}
              title="Switch between Operator and Admin"
            >
              <LogOut size={15} />
              Switch Role
            </button>
          )}
        </div>
      </header>

      {effectiveMirroring && remoteSnapshot && (
        <div className="notice-banner notice-live">
          <Radio size={16} />
          <span>
            <strong>Live View-Only Mirror:</strong> Watching real-time 6× LCD
            screen from Operator PC (
            {remoteSnapshot.hostMode === "com"
              ? `COM ${remoteSnapshot.baudRate} baud`
              : "Demo Mode"}
            ). Controls are locked.
          </span>
        </div>
      )}

      {isOperator && !isSupported && !effectiveMirroring && (
        <div className="notice-banner notice-warn">
          <AlertCircle size={16} />
          <span>
            Web Serial API is not available in this browser. Open this page in{" "}
            <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong> to
            connect COM ports, or use <strong>Run Demo (All 6)</strong>.
          </span>
        </div>
      )}

      {error && isOperator && (
        <div className="notice-banner notice-error">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {isAdmin && visibleSlots.length === 0 ? (
        <main className="admin-waiting-state">
          <div className="admin-waiting-card">
            <Radio size={28} />
            <h2>Waiting for Operator</h2>
            <p>
              No LCDs are connected yet. Once the Operator connects a COM port
              or starts Demo Mode, the active 20×4 LCD display(s) will appear
              here automatically.
            </p>
          </div>
        </main>
      ) : (
        <main
          className={`lcd-grid-6 ${
            visibleSlots.length === 1
              ? "lcd-grid-single"
              : visibleSlots.length === 2
                ? "lcd-grid-two"
                : ""
          }`}
        >
          {visibleSlots.map((slot, idx) => {
            let lines = slot.rawLcdLines;
            let effectiveCounters = slot.counters;
            if (!lines && slot.lastSerialLine) {
              const fallback = parseSerialLine(slot.lastSerialLine);
              if (fallback.countersPatch) {
                effectiveCounters = {
                  ...effectiveCounters,
                  ...fallback.countersPatch,
                };
              }
              if (fallback.lcdRowUpdate) {
                const base = buildLcdLines(
                  slot.telemetry,
                  effectiveCounters,
                  slot.failMessage,
                  slot.isConnected,
                  slot.isSimulating,
                );
                base[fallback.lcdRowUpdate.row] = fallback.lcdRowUpdate.text;
                lines = base;
              }
            }
            const finalLines =
              lines ??
              buildLcdLines(
                slot.telemetry,
                effectiveCounters,
                slot.failMessage,
                slot.isConnected,
                slot.isSimulating,
              );
            return (
              <LcdDisplay
                key={slot.id}
                title={slot.label}
                lines={finalLines}
                theme={viewLcdTheme}
                state={slot.telemetry.state}
                isActive={slot.isConnected || slot.isSimulating}
                isConnected={slot.isConnected}
                isSimulating={slot.isSimulating}
                isSupported={isSupported}
                isMirroring={isAdmin || effectiveMirroring}
                lastSerialLine={slot.lastSerialLine}
                lastSerialLines={slot.lastSerialLines}
                onConnect={isOperator ? () => connectSlot(idx) : undefined}
                onDisconnect={
                  isOperator ? () => disconnectSlot(idx) : undefined
                }
              />
            );
          })}
        </main>
      )}

      {isOperator && (
        <SketchModal isOpen={sketchOpen} onClose={() => setSketchOpen(false)} />
      )}
    </div>
  );
}

export default App;
