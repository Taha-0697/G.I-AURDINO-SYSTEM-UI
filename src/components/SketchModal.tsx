import { useState } from "react";
import { Check, Code2, Copy, X } from "lucide-react";
import { ARDUINO_SKETCH } from "../utils/arduinoSketch";

interface SketchModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function SketchModal({ isOpen, onClose }: SketchModalProps) {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(ARDUINO_SKETCH);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Arduino Sketch"
    >
      <div className="modal-card">
        <div className="modal-header">
          <div className="panel-title-group">
            <Code2 size={18} className="icon-accent" />
            <h3>Arduino UNO Firmware Reference (9600 Baud)</h3>
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleCopy}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? "Copied" : "Copy Sketch"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
        </div>
        <p className="modal-note">
          Your existing Arduino UNO sketch already outputs compatible telemetry
          at <code>9600 baud</code>. Connect via USB, click{" "}
          <strong>Connect COM Port</strong> in Chrome or Edge, and select your
          Arduino COM port.
        </p>
        <pre className="sketch-pre">
          <code>{ARDUINO_SKETCH}</code>
        </pre>
      </div>
    </div>
  );
}
