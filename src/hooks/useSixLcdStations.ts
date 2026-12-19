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
        } else if (parsed.telemetryPatch || parsed.newState) {
          nextRawLcdLines = undefined;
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
          requestToSend: false,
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
                if (lines.length > 0) {
                  for (const line of lines) {
                    processSlotLine(slotIndex, line);
                  }
                } else if (buffer.trim()) {
                  const preview = buffer.replace(/[^\x20-\x7E]/g, "").trim();
                  if (preview) {
                    setSlots((prev) =>
                      prev.map((slot, idx) =>
                        idx === slotIndex
                          ? { ...slot, lastSerialLine: preview }
                          : slot,
                      ),
                    );
                  }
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
    [disconnectSlot, isSupported, openAndReadPort],
  );

  const connectAllSlots = useCallback(async () => {
    setError(null);
    if (!isSupported || !navigator.serial) {
      setError(
        "Web Serial API is not supported in this browser. Use Chrome or Edge on desktop.",
      );
      return;
    }

    try {
      const ports = await navigator.serial.getPorts();
      let openedCount = 0;

      for (const port of ports) {
        const alreadyOpen = runtimesRef.current.some(
          (rt) => rt.port === port && rt.keepReading,
        );
        if (alreadyOpen) continue;
        const freeIdx = runtimesRef.current.findIndex((rt) => !rt.port);
        if (freeIdx === -1) break;
        openedCount += 1;
        void openAndReadPort(freeIdx, port);
      }

      if (openedCount === 0) {
        const freeIdx = runtimesRef.current.findIndex((rt) => !rt.port);
        if (freeIdx !== -1) {
          const port = await navigator.serial.requestPort();
          await openAndReadPort(freeIdx, port);
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to connect COM ports.";
      if (!msg.toLowerCase().includes("no port selected")) {
        setError(msg);
      }
    }
  }, [isSupported, openAndReadPort]);

  const disconnectAllSlots = useCallback(async () => {
    setError(null);
    await Promise.all(
      Array.from({ length: SLOT_COUNT }, (_, idx) => disconnectSlot(idx)),
    );
  }, [disconnectSlot]);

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
      for (let i = 0; i < SLOT_COUNT; i++) {
        currentRuntimes[i].keepReading = false;
      }
    };
  }, []);

  const anyConnected = slots.some((s) => s.isConnected);
  const allConnected = slots.every((s) => s.isConnected);

  return {
    isSupported,
    baudRate,
    setBaudRate,
    slots,
    anyConnected,
    allConnected,
    error,
    connectSlot,
    disconnectSlot,
    connectAllSlots,
    disconnectAllSlots,
  };
}
