import { useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Cpu,
  Eye,
  Loader2,
  LogOut,
  Plug,
  PlugZap,
  Radio,
  Share2,
  ShieldCheck,
  Sun,
  XCircle,
} from "lucide-react";
import { LcdDisplay } from "./components/LcdDisplay";
import { useLiveMirror } from "./hooks/useLiveMirror";
import { useSixLcdStations } from "./hooks/useSixLcdStations";
import type {
  HostMode,
  LcdSlotData,
  LcdTheme,
  UserRole,
} from "./types/arduino";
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

function getSlotPassFail(slot: LcdSlotData): { pass: number; fail: number } {
  let pass = slot.counters.passCount;
  let fail = slot.counters.failCount;

  if (slot.lastSerialLine) {
    const parsed = parseSerialLine(slot.lastSerialLine);
    if (parsed.countersPatch) {
      if (parsed.countersPatch.passCount !== undefined) {
        pass = parsed.countersPatch.passCount;
      }
      if (parsed.countersPatch.failCount !== undefined) {
        fail = parsed.countersPatch.failCount;
      }
    }
  }

  if (slot.rawLcdLines) {
    for (const row of slot.rawLcdLines) {
      const m = row.match(/\bP:(\d+)\s+F:(\d+)/i);
      if (m) {
        pass = Number.parseInt(m[1], 10);
        fail = Number.parseInt(m[2], 10);
        break;
      }
    }
  }

  return { pass, fail };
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
    isConnectingAll,
    connectProgress,
    anyConnected,
    allConnected,
    error,
    connectSlot,
    disconnectSlot,
    connectAllSlots,
    disconnectAllSlots,
    setSlotComNumber,
  } = useSixLcdStations();

  const [lcdTheme, setLcdTheme] = useState<LcdTheme>("green");
  const [copiedLink, setCopiedLink] = useState(false);
  const [pfFilter, setPfFilter] = useState<"all" | "pass" | "fail">("all");

  const localHostMode: HostMode =
    isOperator && anyConnected ? "com" : "offline";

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

  const effectiveMirroring =
    (isAdmin && remoteSnapshot !== null) || isMirroring;
  const rawSlots =
    effectiveMirroring && remoteSnapshot ? remoteSnapshot.slots : slots;
  const viewLcdTheme =
    effectiveMirroring && remoteSnapshot ? remoteSnapshot.lcdTheme : lcdTheme;

  const baseSlots = isAdmin
    ? rawSlots.filter((slot) => slot.isConnected || slot.isSimulating)
    : rawSlots;

  const visibleSlots =
    pfFilter === "all"
      ? baseSlots
      : baseSlots.filter((slot) => {
          const { pass, fail } = getSlotPassFail(slot);
          return pfFilter === "pass" ? pass > 0 : fail > 0;
        });

  const connectedCount = rawSlots.filter(
    (s) => s.isConnected || s.isSimulating,
  ).length;

  const cumulativeTotals = rawSlots.reduce(
    (acc, slot) => {
      const { pass, fail } = getSlotPassFail(slot);
      return {
        pass: acc.pass + pass,
        fail: acc.fail + fail,
      };
    },
    { pass: 0, fail: 0 },
  );
  const totalTested = cumulativeTotals.pass + cumulativeTotals.fail;
  const passRate =
    totalTested > 0
      ? ((cumulativeTotals.pass / totalTested) * 100).toFixed(1)
      : "0.0";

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
                  View all 6 LCDs, connect Arduino COM ports, and broadcast live
                  to Admins.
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
                  Watch the live mirrored 20×4 LCD screens and cumulative totals
                  in real time.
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
                  : effectiveMirroring
                    ? "dot-mirror"
                    : "dot-offline"
              }`}
            />
            <span className="status-text">
              {isOperator && anyConnected
                ? `COM Active (${baudRate})`
                : effectiveMirroring && remoteSnapshot
                  ? "Mirroring Live (COM)"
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

              <button
                type="button"
                className="btn btn-primary"
                onClick={connectAllSlots}
                disabled={!isSupported || allConnected || isConnectingAll}
                title="Connect all authorized Arduino COM ports (or add a new COM port)"
              >
                {isConnectingAll ? (
                  <Loader2 size={15} className="spin-icon" />
                ) : (
                  <Plug size={15} />
                )}
                {isConnectingAll
                  ? `Connecting (${connectProgress.connected}/${connectProgress.total})`
                  : "Connect All"}
              </button>

              {anyConnected && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={disconnectAllSlots}
                  title="Disconnect all active COM ports"
                >
                  <PlugZap size={15} />
                  Disconnect All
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

          {isOperator && anyConnected && (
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
            <button
              type="button"
              className="btn btn-ghost"
              onClick={handleCopyAdminLink}
              title="Copy View-Only Admin URL"
            >
              {copiedLink ? <Check size={15} /> : <Share2 size={15} />}
              {copiedLink ? "Copied!" : "Share Admin URL"}
            </button>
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
            <strong>Live View-Only Mirror:</strong> Watching real-time LCD
            screen from Operator PC (COM {remoteSnapshot.baudRate} baud).
            Controls are locked.
          </span>
        </div>
      )}

      {isOperator && !isSupported && !effectiveMirroring && (
        <div className="notice-banner notice-warn">
          <AlertCircle size={16} />
          <span>
            Web Serial API is not available in this browser. Open this page in{" "}
            <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong> to
            connect COM ports.
          </span>
        </div>
      )}

      {error && isOperator && (
        <div className="notice-banner notice-error">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      <section
        className="cumulative-section"
        aria-label="Cumulative Totals Across All LCDs"
      >
        <div className="cumulative-bar">
          <button
            type="button"
            className={`cumulative-card cumulative-interactive ${
              pfFilter === "all" ? "cumulative-active" : ""
            }`}
            onClick={() => setPfFilter("all")}
            title="Show all LCDs"
          >
            <span className="cumulative-label">Connected LCDs</span>
            <strong className="cumulative-value">
              {connectedCount}
              <span className="cumulative-unit"> / 6</span>
            </strong>
          </button>

          <button
            type="button"
            className={`cumulative-card cumulative-pass cumulative-interactive ${
              pfFilter === "pass" ? "cumulative-active-pass" : ""
            }`}
            onClick={() =>
              setPfFilter((prev) => (prev === "pass" ? "all" : "pass"))
            }
            title="Filter LCDs with Pass counts"
          >
            <span className="cumulative-label">
              <CheckCircle2 size={14} /> Total Pass (All LCDs)
            </span>
            <strong className="cumulative-value">
              {cumulativeTotals.pass}
            </strong>
          </button>

          <button
            type="button"
            className={`cumulative-card cumulative-fail cumulative-interactive ${
              pfFilter === "fail" ? "cumulative-active-fail" : ""
            }`}
            onClick={() =>
              setPfFilter((prev) => (prev === "fail" ? "all" : "fail"))
            }
            title="Filter LCDs with Fail counts"
          >
            <span className="cumulative-label">
              <XCircle size={14} /> Total Fail (All LCDs)
            </span>
            <strong className="cumulative-value">
              {cumulativeTotals.fail}
            </strong>
          </button>

          <button
            type="button"
            className="cumulative-card cumulative-interactive"
            onClick={() => setPfFilter("all")}
            title="Reset filter to show all LCDs"
          >
            <span className="cumulative-label">Total Tested &amp; Yield</span>
            <strong className="cumulative-value">
              {totalTested}
              <span className="cumulative-unit"> ({passRate}%)</span>
            </strong>
          </button>
        </div>

        <div className="yield-progress-wrap" title={`Pass Rate: ${passRate}%`}>
          <div className="yield-progress-track">
            <div
              className="yield-progress-pass"
              style={{
                width: `${totalTested > 0 ? (cumulativeTotals.pass / totalTested) * 100 : 0}%`,
              }}
            />
            <div
              className="yield-progress-fail"
              style={{
                width: `${totalTested > 0 ? (cumulativeTotals.fail / totalTested) * 100 : 0}%`,
              }}
            />
          </div>
          {pfFilter !== "all" && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setPfFilter("all")}
            >
              Filter: {pfFilter.toUpperCase()} (Clear)
            </button>
          )}
        </div>
      </section>

      {isConnectingAll ? (
        <main className="admin-waiting-state">
          <div className="admin-waiting-card">
            <Loader2 size={32} className="spin-icon" />
            <h2>Connecting All COM Ports...</h2>
            <p className="connect-counter-text">
              <strong>
                {connectProgress.connected} / {connectProgress.total}
              </strong>{" "}
              COM ports opened ·{" "}
              <strong>
                {connectProgress.receiving} / {connectProgress.total}
              </strong>{" "}
              receiving serial data
            </p>
            <div className="connect-progress-track">
              <div
                className="connect-progress-fill"
                style={{
                  width: `${
                    connectProgress.total > 0
                      ? (connectProgress.receiving / connectProgress.total) *
                        100
                      : 0
                  }%`,
                }}
              />
            </div>
            <p>
              Waiting for all Arduinos to initialize so all LCD displays appear
              together...
            </p>
          </div>
        </main>
      ) : isAdmin && visibleSlots.length === 0 ? (
        <main className="admin-waiting-state">
          <div className="admin-waiting-card">
            <Radio size={28} />
            <h2>Waiting for Operator</h2>
            <p>
              No LCDs are connected yet. Once the Operator connects a COM port,
              the active 20×4 LCD display(s) will appear here automatically.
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
          {visibleSlots.map((slot) => {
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
                  fallback.testerProfile ?? slot.testerProfile,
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
                slot.testerProfile,
              );
            const { pass: slotPass, fail: slotFail } = getSlotPassFail(slot);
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
                portName={slot.portName}
                comNumber={slot.comNumber}
                lastSerialLine={slot.lastSerialLine}
                lastSerialLines={slot.lastSerialLines}
                passCount={slotPass}
                failCount={slotFail}
                onConnect={
                  isOperator ? () => connectSlot(slot.id - 1) : undefined
                }
                onDisconnect={
                  isOperator ? () => disconnectSlot(slot.id - 1) : undefined
                }
                onSetComNumber={
                  isOperator
                    ? (com) => setSlotComNumber(slot.id - 1, com)
                    : undefined
                }
              />
            );
          })}
        </main>
      )}
    </div>
  );
}

export default App;
