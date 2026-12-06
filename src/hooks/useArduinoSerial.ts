import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Counters,
  PowerSample,
  SerialLogEntry,
  TelemetryData,
  TestState,
} from "../types/arduino";
import {
  classifyLogLevel,
  parseSerialLine,
  updateCountersFromTransition,
} from "../utils/serialParser";

const INITIAL_TELEMETRY: TelemetryData = {
  state: "IDLE",
  voltage: 0,
  current: 0,
  watts: 0,
  relay1: false,
  relay2: false,
  passRelay: false,
  failRelay: false,
  alarmRelay: false,
};

const INITIAL_COUNTERS: Counters = {
  passCount: 0,
  failCount: 0,
  pass18W: 0,
  fail18W: 0,
  pass5W: 0,
  fail5W: 0,
};

function formatTime(): string {
  return new Date().toLocaleTimeString("en-US", { hour12: false });
}

export function useArduinoSerial() {
  const [isSupported] = useState<boolean>(
    () => typeof navigator !== "undefined" && "serial" in navigator,
  );
  const [isConnected, setIsConnected] = useState(false);
  const [isSimulating, setIsSimulating] = useState(false);
  const [baudRate, setBaudRate] = useState<number>(9600);
  const [error, setError] = useState<string | null>(null);

  const [telemetry, setTelemetry] = useState<TelemetryData>(INITIAL_TELEMETRY);
  const [counters, setCounters] = useState<Counters>(INITIAL_COUNTERS);
  const [failMessage, setFailMessage] = useState<string | null>(null);
  const [logs, setLogs] = useState<SerialLogEntry[]>([]);
  const [samples, setSamples] = useState<PowerSample[]>([]);

  const portRef = useRef<SerialPort | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(
    null,
  );
  const keepReadingRef = useRef<boolean>(false);
  const logIdRef = useRef<number>(1);
  const prevStateRef = useRef<TestState>("IDLE");
  const failMessageRef = useRef<string | null>(null);
  const demoTimerRef = useRef<number | null>(null);
  const demoStepRef = useRef<number>(0);

  const appendLog = useCallback((raw: string) => {
    const entry: SerialLogEntry = {
      id: logIdRef.current++,
      timestamp: formatTime(),
      raw,
      level: classifyLogLevel(raw),
    };
    setLogs((prev) => [...prev.slice(-249), entry]);
  }, []);

  const processLine = useCallback(
    (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;

      appendLog(trimmed);
      const parsed = parseSerialLine(trimmed);

      if (parsed.failMessage) {
        failMessageRef.current = parsed.failMessage;
        setFailMessage(parsed.failMessage);
      }

      if (parsed.alarmCleared) {
        failMessageRef.current = null;
        setFailMessage(null);
      }

      if (parsed.countersReset) {
        setCounters(INITIAL_COUNTERS);
      }

      if (parsed.newState) {
        const prevState = prevStateRef.current;
        const nextState = parsed.newState;
        if (prevState !== nextState) {
          if (nextState === "TEST_18W_FLICKER") {
            failMessageRef.current = null;
            setFailMessage(null);
          }
          setCounters((prevCounters) =>
            updateCountersFromTransition(
              prevState,
              nextState,
              prevCounters,
              failMessageRef.current,
            ),
          );
          prevStateRef.current = nextState;
        }
      }

      if (parsed.telemetryPatch) {
        setTelemetry((prev) => {
          const next = { ...prev, ...parsed.telemetryPatch };
          if (parsed.newState !== undefined) {
            setSamples((prevSamples) => [
              ...prevSamples.slice(-59),
              {
                time: formatTime(),
                watts: next.watts,
                voltage: next.voltage,
                current: next.current,
              },
            ]);
          }
          return next;
        });
      }
    },
    [appendLog],
  );

  const disconnect = useCallback(async () => {
    keepReadingRef.current = false;
    try {
      if (readerRef.current) {
        await readerRef.current.cancel();
        readerRef.current.releaseLock();
        readerRef.current = null;
      }
      if (portRef.current) {
        await portRef.current.close();
        portRef.current = null;
      }
    } catch {
      // Port may already be closed physically
    } finally {
      setIsConnected(false);
    }
  }, []);

  const stopDemo = useCallback(() => {
    if (demoTimerRef.current !== null) {
      window.clearInterval(demoTimerRef.current);
      demoTimerRef.current = null;
    }
    setIsSimulating(false);
  }, []);

  const connect = useCallback(async () => {
    setError(null);
    if (!navigator.serial) {
      setError(
        "Web Serial API is not supported in this browser. Use Chrome or Edge.",
      );
      return;
    }

    stopDemo();

    try {
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate });
      portRef.current = port;
      setIsConnected(true);
      keepReadingRef.current = true;
      prevStateRef.current = "IDLE";

      appendLog(`[INFO] Connected to COM port at ${baudRate} baud.`);

      const decoder = new TextDecoder();
      let buffer = "";

      while (port.readable && keepReadingRef.current) {
        const reader = port.readable.getReader();
        readerRef.current = reader;

        try {
          while (keepReadingRef.current) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split(/\r?\n/);
              buffer = lines.pop() ?? "";
              for (const l of lines) {
                processLine(l);
              }
            }
          }
        } finally {
          reader.releaseLock();
          readerRef.current = null;
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to open COM port.";
      if (!msg.toLowerCase().includes("no port selected")) {
        setError(msg);
        appendLog(`[ERROR] ${msg}`);
      }
      await disconnect();
    }
  }, [appendLog, baudRate, disconnect, processLine, stopDemo]);

  const startDemo = useCallback(() => {
    setError(null);
    if (isConnected) {
      void disconnect();
    }
    stopDemo();
    setIsSimulating(true);
    prevStateRef.current = "IDLE";
    demoStepRef.current = 0;

    processLine("[INIT] Bulb Tester Booting Up...");
    processLine("[INFO] LCD found at address: 0x27");
    processLine("[INFO] INA219 found and initialized at address: 0x40");
    processLine("[INFO] Setup complete. Ready for testing.");

    demoTimerRef.current = window.setInterval(() => {
      const step = demoStepRef.current++;
      const jitter = (Math.random() - 0.5) * 0.14;
      const v = 13.02 + (Math.random() - 0.5) * 0.06;

      if (step < 3) {
        processLine(
          `[STATE: IDLE] Voltage: ${v.toFixed(2)}V | Current: 0.000A | Power: 0.00W | R1: OFF | R2: OFF`,
        );
      } else if (step === 3) {
        processLine("[TEST] Starting Test Sequence: 18W Flicker Stage...");
        processLine(
          `[STATE: TEST_18W_FLICKER] Voltage: ${v.toFixed(2)}V | Current: 1.380A | Power: ${(v * 1.38).toFixed(2)}W | R1: ON | R2: OFF`,
        );
      } else if (step < 10) {
        const r1On = step % 2 === 1;
        const c = r1On ? 1.38 + jitter * 0.15 : 0;
        processLine(
          `[STATE: TEST_18W_FLICKER] Voltage: ${v.toFixed(2)}V | Current: ${c.toFixed(3)}A | Power: ${(v * c).toFixed(2)}W | R1: ${r1On ? "ON" : "OFF"} | R2: OFF`,
        );
      } else if (step < 18) {
        const c = 1.38 + jitter * 0.12;
        processLine(
          `[STATE: TEST_18W_STEADY] Voltage: ${v.toFixed(2)}V | Current: ${c.toFixed(3)}A | Power: ${(v * c).toFixed(2)}W | R1: ON | R2: OFF`,
        );
      } else if (step < 26) {
        const c = 0.41 + jitter * 0.05;
        processLine(
          `[STATE: TEST_5W_STEADY] Voltage: ${v.toFixed(2)}V | Current: ${c.toFixed(3)}A | Power: ${(v * c).toFixed(2)}W | R1: OFF | R2: ON`,
        );
      } else if (step < 34) {
        const c = 1.79 + jitter * 0.15;
        processLine(
          `[STATE: TEST_COMBINED] Voltage: ${v.toFixed(2)}V | Current: ${c.toFixed(3)}A | Power: ${(v * c).toFixed(2)}W | R1: ON | R2: ON`,
        );
      } else if (step < 40) {
        processLine(
          `[STATE: PASS] Voltage: ${v.toFixed(2)}V | Current: 0.000A | Power: 0.00W | R1: OFF | R2: OFF`,
        );
      } else {
        demoStepRef.current = 0;
      }
    }, 500);
  }, [disconnect, isConnected, processLine, stopDemo]);

  const triggerDemoFault = useCallback(() => {
    if (!isSimulating) return;
    processLine("[FAIL] 18W POWER LOW");
    processLine("[FAIL] Power at fault: 11.40 W");
    processLine(
      "[STATE: FAIL] Voltage: 13.00V | Current: 0.877A | Power: 11.40W | R1: OFF | R2: OFF",
    );
    demoStepRef.current = 35;
  }, [isSimulating, processLine]);

  const resetCounters = useCallback(() => {
    setCounters(INITIAL_COUNTERS);
    appendLog("[INFO] Dashboard counters reset to 0.");
  }, [appendLog]);

  const clearLogs = useCallback(() => {
    setLogs([]);
  }, []);

  useEffect(() => {
    return () => {
      stopDemo();
      void disconnect();
    };
  }, [disconnect, stopDemo]);

  return {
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
  };
}
