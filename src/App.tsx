import { useState } from "react";
import {
  AlertCircle,
  Code2,
  Cpu,
  Play,
  Plug,
  PlugZap,
  ShieldAlert,
  Square,
} from "lucide-react";
import { LcdDisplay } from "./components/LcdDisplay";
import { PowerChart } from "./components/PowerChart";
import { SerialConsole } from "./components/SerialConsole";
import { SketchModal } from "./components/SketchModal";
import { TelemetryPanel } from "./components/TelemetryPanel";
import { useArduinoSerial } from "./hooks/useArduinoSerial";
import type { LcdTheme } from "./types/arduino";
import { buildLcdLines } from "./utils/serialParser";

const BAUD_RATES = [9600, 19200, 38400, 57600, 115200];

export function App() {
  const {
    isSupported,
    isConnected,
    isSimulating,
    baudRate,
    setBaudRate,
    error,
    telemetry,
    counters,
    failMessage,
    logs,
    samples,
    connect,
    disconnect,
    startDemo,
    stopDemo,
    triggerDemoFault,
    resetCounters,
    clearLogs,
  } = useArduinoSerial();

  const [lcdTheme, setLcdTheme] = useState<LcdTheme>("green");
  const [sketchOpen, setSketchOpen] = useState(false);

  const lcdLines = buildLcdLines(
    telemetry,
    counters,
    failMessage,
    isConnected,
    isSimulating,
  );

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
              20×4 I2C LCD Mirror &amp; Dual-Stage Bulb Tester (18W + 5W ·
              INA219)
            </p>
          </div>
        </div>

        <div className="toolbar">
          <div className="connection-badge-wrap">
            <span
              className={`status-dot ${
                isConnected
                  ? "dot-online"
                  : isSimulating
                    ? "dot-demo"
                    : "dot-offline"
              }`}
            />
            <span className="status-text">
              {isConnected
                ? `COM Connected (${baudRate})`
                : isSimulating
                  ? "Demo Mode"
                  : "Offline"}
            </span>
          </div>

          <label className="baud-select-wrap">
            <span className="sr-only">Baud Rate</span>
            <select
              value={baudRate}
              onChange={(e) => setBaudRate(Number(e.target.value))}
              disabled={isConnected}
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

          {!isConnected ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={connect}
              disabled={!isSupported}
              title={
                isSupported
                  ? "Select Arduino COM port via USB"
                  : "Web Serial requires Chrome or Edge on desktop"
              }
            >
              <Plug size={16} />
              Connect COM Port
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-danger"
              onClick={disconnect}
            >
              <PlugZap size={16} />
              Disconnect
            </button>
          )}

          {!isSimulating ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={startDemo}
              disabled={isConnected}
            >
              <Play size={15} />
              Run Demo
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-warning"
                onClick={triggerDemoFault}
              >
                <ShieldAlert size={15} />
                Sim Fault
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={stopDemo}
              >
                <Square size={14} />
                Stop Demo
              </button>
            </>
          )}

          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setSketchOpen(true)}
          >
            <Code2 size={16} />
            Sketch
          </button>
        </div>
      </header>

      {!isSupported && (
        <div className="notice-banner notice-warn">
          <AlertCircle size={16} />
          <span>
            Web Serial API is not available in this browser. Open this page in{" "}
            <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong> to
            connect a physical COM port, or use <strong>Run Demo</strong> to
            preview the LCD &amp; telemetry.
          </span>
        </div>
      )}

      {error && (
        <div className="notice-banner notice-error">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      <main className="dashboard-grid">
        <div className="col-left">
          <LcdDisplay
            lines={lcdLines}
            theme={lcdTheme}
            onToggleTheme={() =>
              setLcdTheme((prev) => (prev === "green" ? "blue" : "green"))
            }
            state={telemetry.state}
            isActive={isConnected || isSimulating}
          />
          <PowerChart samples={samples} />
        </div>

        <div className="col-right">
          <TelemetryPanel
            telemetry={telemetry}
            counters={counters}
            failMessage={failMessage}
            onResetCounters={resetCounters}
          />
          <SerialConsole logs={logs} onClear={clearLogs} />
        </div>
      </main>

      <SketchModal isOpen={sketchOpen} onClose={() => setSketchOpen(false)} />
    </div>
  );
}

export default App;
