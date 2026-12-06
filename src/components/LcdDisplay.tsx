import type { LcdTheme, TestState } from "../types/arduino";

interface LcdDisplayProps {
  lines: [string, string, string, string];
  theme: LcdTheme;
  onToggleTheme: () => void;
  state: TestState;
  isActive: boolean;
}

export function LcdDisplay({
  lines,
  theme,
  onToggleTheme,
  state,
  isActive,
}: LcdDisplayProps) {
  const isGreen = theme === "green";

  return (
    <section className="panel lcd-panel">
      <div className="panel-header">
        <div className="panel-title-group">
          <span className="hardware-tag">I2C 20×4</span>
          <h2>Live LCD Mirror</h2>
        </div>
        <div className="lcd-controls">
          <span className={`state-pill state-${state.toLowerCase()}`}>
            {state.replace(/_/g, " ")}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onToggleTheme}
            title="Switch LCD Backlight Color"
          >
            {isGreen ? "Green Backlight" : "Blue Backlight"}
          </button>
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
            aria-label="Arduino 20x4 LCD Display"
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
          <span>HD44780 · 0x27 / 0x3F</span>
          <span>INA219 @ 13V DC</span>
        </div>
      </div>
    </section>
  );
}
