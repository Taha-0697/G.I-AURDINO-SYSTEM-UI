import { Plug, PlugZap } from "lucide-react";
import type { LcdTheme, TestState } from "../types/arduino";

interface LcdDisplayProps {
  title?: string;
  lines: [string, string, string, string];
  theme: LcdTheme;
  state: TestState;
  isActive: boolean;
  isConnected?: boolean;
  isSimulating?: boolean;
  isSupported?: boolean;
  isMirroring?: boolean;
  portName?: string;
  lastSerialLine?: string;
  lastSerialLines?: string[];
  passCount?: number;
  failCount?: number;
  onConnect?: () => void;
  onDisconnect?: () => void;
}

export function LcdDisplay({
  title = "Live LCD Mirror",
  lines,
  theme,
  state,
  isActive,
  isConnected = false,
  isSimulating = false,
  isSupported = false,
  isMirroring = false,
  portName,
  lastSerialLine,
  lastSerialLines,
  passCount,
  failCount,
  onConnect,
  onDisconnect,
}: LcdDisplayProps) {
  const isGreen = theme === "green";

  return (
    <section className="panel lcd-panel">
      <div className="panel-header">
        <div className="panel-title-group">
          <span className="hardware-tag">20×4</span>
          <h2>{title}</h2>
        </div>
        <div className="lcd-controls">
          <span className={`state-pill state-${state.toLowerCase()}`}>
            {state.replace(/_/g, " ")}
          </span>
          {!isMirroring &&
            (onConnect || onDisconnect) &&
            (!isConnected ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onConnect}
                disabled={!isSupported}
                title={
                  isSupported
                    ? `Connect ${title} COM port`
                    : "Web Serial requires Chrome or Edge"
                }
              >
                <Plug size={13} />
                COM
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={onDisconnect}
                title={`Disconnect ${title}`}
              >
                <PlugZap size={13} />
                Stop
              </button>
            ))}
        </div>
      </div>

      <div
        className={`lcd-pcb ${isGreen ? "lcd-theme-green" : "lcd-theme-blue"}`}
      >
        <div className="lcd-screw lcd-screw-tl" />
        <div className="lcd-screw lcd-screw-tr" />
        <div className="lcd-screw lcd-screw-bl" />
        <div className="lcd-screw lcd-screw-br" />

        <div className="lcd-bezel">
          <div
            className={`lcd-screen ${isActive ? "lcd-backlit" : "lcd-standby"}`}
            role="region"
            aria-label={`${title} 20x4 LCD Display`}
          >
            {lines.map((line, rowIdx) => (
              <div key={rowIdx} className="lcd-row">
                {line.split("").map((char, colIdx) => (
                  <span key={colIdx} className="lcd-cell">
                    {char === " " ? "\u00A0" : char}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>

        <div className="lcd-pcb-footer">
          <span>
            {isConnected
              ? portName
                ? `COM · ${portName}`
                : "USB COM CONNECTED"
              : isSimulating
                ? "DEMO ACTIVE"
                : "STANDBY · 20×4"}
          </span>
          {passCount !== undefined && failCount !== undefined && isActive ? (
            <span className="lcd-pf-pills">
              <span className="lcd-pf-pill lcd-pf-pass">P:{passCount}</span>
              <span className="lcd-pf-pill lcd-pf-fail">F:{failCount}</span>
            </span>
          ) : (
            <span>INA219 @ 13V DC</span>
          )}
        </div>
      </div>

      {isConnected && (
        <div
          className="lcd-rx-bar"
          title={
            (lastSerialLines && lastSerialLines.length > 0
              ? lastSerialLines.join("\n")
              : lastSerialLine) || "Waiting for Arduino serial data..."
          }
        >
          <span>RX:</span>
          <div className="lcd-rx-lines">
            {lastSerialLines && lastSerialLines.length > 0 ? (
              lastSerialLines.map((rxLine, i) => <code key={i}>{rxLine}</code>)
            ) : (
              <code>{lastSerialLine || "Waiting for serial data..."}</code>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
