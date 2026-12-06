import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  Zap,
} from "lucide-react";
import type { Counters, TelemetryData, TestState } from "../types/arduino";
import { ARDUINO_LIMITS } from "../utils/serialParser";

interface TelemetryPanelProps {
  telemetry: TelemetryData;
  counters: Counters;
  failMessage: string | null;
  onResetCounters: () => void;
}

const PIPELINE_STAGES: { id: TestState; label: string }[] = [
  { id: "IDLE", label: "IDLE" },
  { id: "TEST_18W_FLICKER", label: "18W FLICKER" },
  { id: "TEST_18W_STEADY", label: "18W STEADY" },
  { id: "TEST_5W_STEADY", label: "5W STEADY" },
  { id: "TEST_COMBINED", label: "COMBINED" },
];

export function TelemetryPanel({
  telemetry,
  counters,
  failMessage,
  onResetCounters,
}: TelemetryPanelProps) {
  const totalTested = counters.passCount + counters.failCount;
  const passRate =
    totalTested > 0
      ? ((counters.passCount / totalTested) * 100).toFixed(1)
      : "0.0";
  const isOverCurrent = telemetry.current > ARDUINO_LIMITS.SHORT_LIMIT_A;

  return (
    <div className="telemetry-stack">
      {/* Live Sensor Metrics */}
      <section className="panel">
        <div className="panel-header">
          <div className="panel-title-group">
            <Zap size={16} className="icon-accent" />
            <h2>INA219 Sensor Telemetry</h2>
          </div>
          <span className="muted-caption">
            Limits: 18W (16.8–19.0W) · 5W (4.4–6.5W)
          </span>
        </div>

        <div className="metrics-grid">
          <div className="metric-card">
            <span className="metric-label">Bus Voltage</span>
            <div className="metric-value">
              {telemetry.voltage.toFixed(2)}
              <span className="metric-unit">V</span>
            </div>
            <span className="metric-sub">Nominal 13.00V DC</span>
          </div>

          <div className={`metric-card ${isOverCurrent ? "metric-alert" : ""}`}>
            <span className="metric-label">Load Current</span>
            <div className="metric-value">
              {telemetry.current.toFixed(3)}
              <span className="metric-unit">A</span>
            </div>
            <span className="metric-sub">
              {isOverCurrent
                ? "SHORT LIMIT EXCEEDED (>4.5A)"
                : "Short Trip: 4.50A"}
            </span>
          </div>

          <div className="metric-card metric-highlight">
            <span className="metric-label">Active Power</span>
            <div className="metric-value">
              {telemetry.watts.toFixed(2)}
              <span className="metric-unit">W</span>
            </div>
            <span className="metric-sub">V × I Real-time</span>
          </div>
        </div>

        {/* Stage Pipeline */}
        <div className="pipeline-wrapper">
          <div className="pipeline-label">Test Sequence State Machine</div>
          <div className="pipeline-steps">
            {PIPELINE_STAGES.map((stage) => {
              const isCurrent = telemetry.state === stage.id;
              return (
                <div
                  key={stage.id}
                  className={`pipeline-step ${isCurrent ? "pipeline-step-active" : ""}`}
                >
                  {stage.label}
                </div>
              );
            })}
            <div
              className={`pipeline-step ${
                telemetry.state === "PASS"
                  ? "pipeline-step-pass"
                  : telemetry.state === "FAIL"
                    ? "pipeline-step-fail"
                    : ""
              }`}
            >
              {telemetry.state === "FAIL" ? "FAIL" : "PASS"}
            </div>
          </div>
        </div>

        {failMessage && telemetry.state === "FAIL" && (
          <div className="fault-banner" role="alert">
            <AlertTriangle size={16} />
            <span>
              <strong>Fault Active:</strong> {failMessage}
            </span>
          </div>
        )}
      </section>

      {/* Relays & Counters */}
      <div className="split-grid">
        <section className="panel">
          <div className="panel-header">
            <div className="panel-title-group">
              <Activity size={16} className="icon-accent" />
              <h2>Relay Outputs</h2>
            </div>
          </div>
          <div className="relay-list">
            <RelayItem
              label="TEST RELAY 1 (18W)"
              pin="D7"
              active={telemetry.relay1}
              tone="amber"
            />
            <RelayItem
              label="TEST RELAY 2 (5W)"
              pin="D3"
              active={telemetry.relay2}
              tone="amber"
            />
            <RelayItem
              label="PASS RELAY"
              pin="D6"
              active={telemetry.passRelay}
              tone="green"
            />
            <RelayItem
              label="FAIL RELAY"
              pin="D9"
              active={telemetry.failRelay}
              tone="red"
            />
            <RelayItem
              label="ALARM RELAY"
              pin="D8"
              active={telemetry.alarmRelay}
              tone="red"
            />
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <div className="panel-title-group">
              <CheckCircle2 size={16} className="icon-accent" />
              <h2>Production Counters</h2>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onResetCounters}
              title="Reset local dashboard counters"
            >
              <RotateCcw size={13} />
              Reset
            </button>
          </div>

          <div className="counters-grid">
            <div className="counter-box counter-pass">
              <span className="counter-label">Total Pass</span>
              <span className="counter-num">{counters.passCount}</span>
            </div>
            <div className="counter-box counter-fail">
              <span className="counter-label">Total Fail</span>
              <span className="counter-num">{counters.failCount}</span>
            </div>
            <div className="counter-box">
              <span className="counter-label">18W Stage (P / F)</span>
              <span className="counter-num-sm">
                <span className="text-pass">{counters.pass18W}</span> /{" "}
                <span className="text-fail">{counters.fail18W}</span>
              </span>
            </div>
            <div className="counter-box">
              <span className="counter-label">5W Stage (P / F)</span>
              <span className="counter-num-sm">
                <span className="text-pass">{counters.pass5W}</span> /{" "}
                <span className="text-fail">{counters.fail5W}</span>
              </span>
            </div>
          </div>

          <div className="pass-rate-bar">
            <span>Yield Rate: {passRate}%</span>
            <span>Total Units: {totalTested}</span>
          </div>
        </section>
      </div>
    </div>
  );
}

interface RelayItemProps {
  label: string;
  pin: string;
  active: boolean;
  tone: "amber" | "green" | "red";
}

function RelayItem({ label, pin, active, tone }: RelayItemProps) {
  return (
    <div className={`relay-row ${active ? `relay-active relay-${tone}` : ""}`}>
      <div className="relay-info">
        <span className={`led-dot ${active ? `led-${tone}` : ""}`} />
        <span className="relay-name">{label}</span>
      </div>
      <div className="relay-meta">
        <span className="pin-badge">{pin}</span>
        <span className="relay-state">{active ? "ON" : "OFF"}</span>
      </div>
    </div>
  );
}
