import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Counters,
  LcdSlotData,
  TelemetryData,
  TestState,
} from "../types/arduino";
import {
  buildLcdLines,
  parseSerialLine,
  updateCountersFromTransition,
} from "../utils/serialParser";

const SLOT_COUNT = 6;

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

function createInitialSlots(): LcdSlotData[] {
  return Array.from({ length: SLOT_COUNT }, (_, idx) => ({
    id: idx + 1,
    label: `LCD #${idx + 1}`,
    isConnected: false,
    isSimulating: false,
    telemetry: { ...INITIAL_TELEMETRY },
    counters: { ...INITIAL_COUNTERS },
    failMessage: null,
  }));
}

interface PortRuntime {
  port: SerialPort | null;
  reader: ReadableStreamDefaultReader<Uint8Array> | null;
  keepReading: boolean;
  prevState: TestState;
  failMessage: string | null;
}

export function useSixLcdStations(autoConnect = false) {
  const [isSupported] = useState<boolean>(
    () => typeof navigator !== "undefined" && "serial" in navigator,
  );
  const [baudRate, setBaudRate] = useState<number>(9600);
  const [slots, setSlots] = useState<LcdSlotData[]>(createInitialSlots);
  const [isDemoAll, setIsDemoAll] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const runtimesRef = useRef<PortRuntime[]>(
    Array.from({ length: SLOT_COUNT }, () => ({
      port: null,
      reader: null,
      keepReading: false,
      prevState: "IDLE" as TestState,
      failMessage: null,
    })),
  );
  const demoTimerRef = useRef<number | null>(null);
  const demoTickRef = useRef<number>(0);

  const processSlotLine = useCallback((slotIndex: number, line: string) => {
    const trimmed = line.replace(/[^\x20-\x7E]/g, "").trim();
    if (!trimmed) return;

    const parsed = parseSerialLine(trimmed);
    const rt = runtimesRef.current[slotIndex];

    if (parsed.failMessage) {
      rt.failMessage = parsed.failMessage;
    }
    if (parsed.alarmCleared) {
      rt.failMessage = null;
    }

    setSlots((prev) =>
      prev.map((slot, idx) => {
        if (idx !== slotIndex) return slot;

        let nextCounters = slot.counters;
        if (parsed.countersReset) {
          nextCounters = { ...INITIAL_COUNTERS };
        }
        if (parsed.countersPatch) {
          nextCounters = { ...nextCounters, ...parsed.countersPatch };
        }

        let nextFailMsg = slot.failMessage;
        if (parsed.failMessage) nextFailMsg = parsed.failMessage;
        if (parsed.alarmCleared) nextFailMsg = null;

        if (parsed.newState) {
          const prevState = rt.prevState;
          const nextState = parsed.newState;
          if (prevState !== nextState) {
            if (nextState === "TEST_18W_FLICKER") {
              rt.failMessage = null;
              nextFailMsg = null;
            }
            nextCounters = updateCountersFromTransition(
              prevState,
              nextState,
              nextCounters,
              rt.failMessage,
            );
            rt.prevState = nextState;
          }
        }

        const nextTelemetry = parsed.telemetryPatch
          ? { ...slot.telemetry, ...parsed.telemetryPatch }
          : slot.telemetry;

        let nextRawLcdLines = slot.rawLcdLines;
        if (parsed.lcdRowUpdate) {
          const base: [string, string, string, string] = slot.rawLcdLines
            ? [...slot.rawLcdLines]
            : buildLcdLines(
                nextTelemetry,
                nextCounters,
                nextFailMsg,
                slot.isConnected,
                slot.isSimulating,
              );
          base[parsed.lcdRowUpdate.row] = parsed.lcdRowUpdate.text;
          nextRawLcdLines = base;
        }

        const nextLastSerialLines = [
          ...(slot.lastSerialLines ?? []).slice(-3),
          trimmed,
        ];

        return {
          ...slot,
          counters: nextCounters,
          failMessage: nextFailMsg,
          telemetry: nextTelemetry,
          lastSerialLine: trimmed,
          lastSerialLines: nextLastSerialLines,
          rawLcdLines: nextRawLcdLines,
        };
      }),
    );
  }, []);

  const disconnectSlot = useCallback(async (slotIndex: number) => {
    const rt = runtimesRef.current[slotIndex];
    rt.keepReading = false;
    try {
      if (rt.reader) {
        await rt.reader.cancel();
        rt.reader.releaseLock();
        rt.reader = null;
      }
      if (rt.port) {
        await rt.port.close();
        rt.port = null;
      }
    } catch {
      // Ignore close errors
    }
    setSlots((prev) =>
      prev.map((slot, idx) =>
        idx === slotIndex
          ? {
              ...slot,
              isConnected: false,
              lastSerialLine: undefined,
              lastSerialLines: undefined,
              rawLcdLines: undefined,
            }
          : slot,
      ),
    );
  }, []);

  const stopDemoAll = useCallback(() => {
    if (demoTimerRef.current !== null) {
      window.clearInterval(demoTimerRef.current);
      demoTimerRef.current = null;
    }
    setIsDemoAll(false);
    setSlots((prev) =>
      prev.map((slot) =>
        slot.isSimulating
          ? {
              ...slot,
              isSimulating: false,
              failMessage: null,
              telemetry: { ...INITIAL_TELEMETRY },
            }
          : slot,
      ),
    );
  }, []);

  const openAndReadPort = useCallback(
    async (slotIndex: number, port: SerialPort) => {
      const rt = runtimesRef.current[slotIndex];
      if (rt.port === port && rt.keepReading) return;

      if (!port.readable) {
        await port.open({ baudRate });
      }
      try {
        await port.setSignals({
          dataTerminalReady: true,
          requestToSend: true,
        });
      } catch {
        // Ignore if adapter does not support setSignals
      }

      rt.port = port;
      rt.keepReading = true;
      rt.prevState = "IDLE";
      rt.failMessage = null;

      setSlots((prev) =>
        prev.map((slot, idx) =>
          idx === slotIndex
            ? { ...slot, isConnected: true, isSimulating: false }
            : slot,
        ),
      );

      const decoder = new TextDecoder();
      let buffer = "";

      try {
        while (port.readable && rt.keepReading) {
          const reader = port.readable.getReader();
          rt.reader = reader;
          try {
            while (rt.keepReading) {
              const { value, done } = await reader.read();
              if (done) break;
              if (value) {
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split(/\r?\n|\r/);
                buffer = lines.pop() ?? "";
                for (const line of lines) {
                  processSlotLine(slotIndex, line);
                }
              }
            }
          } finally {
            reader.releaseLock();
            rt.reader = null;
          }
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Serial connection lost.";
        setError(msg);
      } finally {
        await disconnectSlot(slotIndex);
      }
    },
    [baudRate, disconnectSlot, processSlotLine],
  );

  const connectSlot = useCallback(
    async (slotIndex: number) => {
      setError(null);
      if (!isSupported || !navigator.serial) {
        setError(
          "Web Serial API is not supported in this browser. Use Chrome or Edge on desktop.",
        );
        return;
      }

      if (isDemoAll) {
        stopDemoAll();
      }

      try {
        const port = await navigator.serial.requestPort();
        await openAndReadPort(slotIndex, port);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Failed to open serial port.";
        if (!msg.toLowerCase().includes("no port selected")) {
          setError(msg);
        }
        await disconnectSlot(slotIndex);
      }
    },
    [disconnectSlot, isDemoAll, isSupported, openAndReadPort, stopDemoAll],
  );

  const startDemoAll = useCallback(() => {
    setError(null);
    if (demoTimerRef.current !== null) {
      window.clearInterval(demoTimerRef.current);
    }
    demoTickRef.current = 0;
    setIsDemoAll(true);

    setSlots((prev) =>
      prev.map((slot, idx) => {
        if (slot.isConnected) return slot;
        runtimesRef.current[idx].prevState = "IDLE";
        runtimesRef.current[idx].failMessage = null;
        return {
          ...slot,
          isSimulating: true,
          failMessage: null,
          telemetry: { ...INITIAL_TELEMETRY, voltage: 13.02 },
        };
      }),
    );

    const runStep = () => {
      const tick = demoTickRef.current++;

      for (let i = 0; i < SLOT_COUNT; i++) {
        if (runtimesRef.current[i].port) continue;
        // Stagger each LCD by 3 steps so all 6 views look alive and varied
        const phase = (tick + i * 3) % 18;
        const v = (12.96 + (i % 3) * 0.04 + Math.random() * 0.06).toFixed(2);
        let line = "";

        if (phase === 0 || phase === 1) {
          line = `[STATE: IDLE] Voltage: ${v}V | Current: 0.000A | Power: 0.00W | R1: OFF | R2: OFF`;
        } else if (phase >= 2 && phase <= 5) {
          const on = phase % 2 === 0;
          const c = on ? (1.36 + Math.random() * 0.04).toFixed(3) : "0.000";
          const w = on ? (Number(v) * Number(c)).toFixed(2) : "0.00";
          line = `[STATE: TEST_18W_FLICKER] Voltage: ${v}V | Current: ${c}A | Power: ${w}W | R1: ${on ? "ON" : "OFF"} | R2: OFF`;
        } else if (phase >= 6 && phase <= 9) {
          const c = (1.37 + Math.random() * 0.04).toFixed(3);
          const w = (Number(v) * Number(c)).toFixed(2);
          line = `[STATE: TEST_18W_STEADY] Voltage: ${v}V | Current: ${c}A | Power: ${w}W | R1: ON | R2: OFF`;
        } else if (phase >= 10 && phase <= 12) {
          const c = (0.4 + Math.random() * 0.03).toFixed(3);
          const w = (Number(v) * Number(c)).toFixed(2);
          line = `[STATE: TEST_5W_STEADY] Voltage: ${v}V | Current: ${c}A | Power: ${w}W | R1: OFF | R2: ON`;
        } else if (phase >= 13 && phase <= 15) {
          const c = (1.78 + Math.random() * 0.05).toFixed(3);
          const w = (Number(v) * Number(c)).toFixed(2);
          line = `[STATE: TEST_COMBINED] Voltage: ${v}V | Current: ${c}A | Power: ${w}W | R1: ON | R2: ON`;
        } else {
          line = `[STATE: PASS] Voltage: ${v}V | Current: 0.000A | Power: 23.15W | R1: OFF | R2: OFF`;
        }

        processSlotLine(i, line);
      }
    };

    runStep();
    demoTimerRef.current = window.setInterval(runStep, 900);
  }, [processSlotLine]);

  // Auto-connect to previously authorized COM ports when Operator is active
  useEffect(() => {
    if (!autoConnect || !isSupported || !navigator.serial) return;

    const serial = navigator.serial;
    let cancelled = false;

    const tryAutoConnect = async () => {
      try {
        const ports = await serial.getPorts();
        if (cancelled) return;
        for (const port of ports) {
          const alreadyOpen = runtimesRef.current.some(
            (rt) => rt.port === port && rt.keepReading,
          );
          if (alreadyOpen) continue;
          const freeIdx = runtimesRef.current.findIndex((rt) => !rt.port);
          if (freeIdx === -1) break;
          void openAndReadPort(freeIdx, port);
        }
      } catch {
        // Ignore auto-connect errors
      }
    };

    void tryAutoConnect();
    serial.addEventListener("connect", tryAutoConnect);
    return () => {
      cancelled = true;
      serial.removeEventListener("connect", tryAutoConnect);
    };
  }, [autoConnect, isSupported, openAndReadPort]);

  useEffect(() => {
    const currentRuntimes = runtimesRef.current;
    return () => {
      if (demoTimerRef.current !== null) {
        window.clearInterval(demoTimerRef.current);
      }
      for (let i = 0; i < SLOT_COUNT; i++) {
        currentRuntimes[i].keepReading = false;
      }
    };
  }, []);

  const anyConnected = slots.some((s) => s.isConnected);

  return {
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
  };
}
