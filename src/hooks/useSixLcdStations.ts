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
  hasReceivedData: boolean;
  prevState: TestState;
  failMessage: string | null;
}

export interface ConnectAllProgress {
  connected: number;
  receiving: number;
  total: number;
}

const USB_VENDOR_NAMES: Record<number, string> = {
  0x2341: "Arduino",
  0x2a03: "Arduino",
  0x1a86: "CH340",
  0x10c4: "CP210x",
  0x0403: "FTDI",
  0x067b: "Prolific",
};

function formatPortLabel(port: SerialPort): string {
  try {
    const info = port.getInfo?.();
    if (info?.usbVendorId !== undefined) {
      const vid = info.usbVendorId.toString(16).toUpperCase().padStart(4, "0");
      const pid =
        info.usbProductId !== undefined
          ? info.usbProductId.toString(16).toUpperCase().padStart(4, "0")
          : "0000";
      const vendor = USB_VENDOR_NAMES[info.usbVendorId] ?? "USB Serial";
      return `${vendor} (${vid}:${pid})`;
    }
  } catch {
    // Ignore getInfo errors
  }
  return "USB Serial Port";
}

const COM_STORAGE_PREFIX = "gi_com_label_";

function getPortStorageKey(port: SerialPort | null, slotIndex: number): string {
  try {
    const info = port?.getInfo?.();
    if (info?.usbVendorId !== undefined) {
      const vid = info.usbVendorId.toString(16).toUpperCase().padStart(4, "0");
      const pid =
        info.usbProductId !== undefined
          ? info.usbProductId.toString(16).toUpperCase().padStart(4, "0")
          : "0000";
      return `${COM_STORAGE_PREFIX}${vid}_${pid}_slot${slotIndex}`;
    }
  } catch {
    // Ignore getInfo errors
  }
  return `${COM_STORAGE_PREFIX}slot${slotIndex}`;
}

function normalizeComNumber(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (!cleaned) return "";
  if (/^\d+$/.test(cleaned)) return `COM${cleaned}`;
  if (/^COM\d+$/.test(cleaned)) return cleaned;
  return cleaned.slice(0, 10);
}

interface HelperPortInfo {
  com: string;
  name: string;
  vid: string | null;
  pid: string | null;
}

let cachedPortsPromise: Promise<HelperPortInfo[]> | null = null;
let cachedPortsAt = 0;

async function fetchSystemComPorts(): Promise<HelperPortInfo[]> {
  if (cachedPortsPromise && Date.now() - cachedPortsAt < 4000) {
    return cachedPortsPromise;
  }

  cachedPortsAt = Date.now();
  cachedPortsPromise = (async () => {
    const endpoints = ["/api/com-ports", "http://127.0.0.1:4190/ports"];
    for (const url of endpoints) {
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 1500);
        const res = await fetch(url, { signal: controller.signal });
        window.clearTimeout(timer);
        if (!res.ok) continue;
        const contentType = res.headers.get("content-type") ?? "";
        if (!contentType.includes("application/json")) continue;
        const data = (await res.json()) as { ports?: HelperPortInfo[] };
        if (Array.isArray(data.ports) && data.ports.length > 0) {
          return data.ports;
        }
      } catch {
        // Endpoint unavailable; try next
      }
    }
    return [];
  })();

  return cachedPortsPromise;
}

async function detectWindowsComNumber(
  port: SerialPort,
  usedComNumbers: Set<string>,
): Promise<string | undefined> {
  try {
    const info = port.getInfo?.();
    if (info?.usbVendorId === undefined) return undefined;
    const vid = info.usbVendorId.toString(16).toUpperCase().padStart(4, "0");
    const pid =
      info.usbProductId !== undefined
        ? info.usbProductId.toString(16).toUpperCase().padStart(4, "0")
        : null;

    const systemPorts = await fetchSystemComPorts();
    const matches = systemPorts.filter(
      (p) => p.vid === vid && (!pid || p.pid === pid),
    );
    const available = matches.find((m) => !usedComNumbers.has(m.com));
    if (available) {
      return available.com;
    }
    if (matches.length > 0) {
      return matches[0].com;
    }
  } catch {
    // Ignore detection errors
  }
  return undefined;
}

export function useSixLcdStations(autoDetect = false) {
  const [isSupported] = useState<boolean>(
    () => typeof navigator !== "undefined" && "serial" in navigator,
  );
  const [baudRate, setBaudRate] = useState<number>(9600);
  const [slots, setSlots] = useState<LcdSlotData[]>(createInitialSlots);
  const [isConnectingAll, setIsConnectingAll] = useState<boolean>(false);
  const [connectProgress, setConnectProgress] = useState<ConnectAllProgress>({
    connected: 0,
    receiving: 0,
    total: 0,
  });
  const [error, setError] = useState<string | null>(null);

  const runtimesRef = useRef<PortRuntime[]>(
    Array.from({ length: SLOT_COUNT }, () => ({
      port: null,
      reader: null,
      keepReading: false,
      hasReceivedData: false,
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

        const nextProfile = parsed.testerProfile ?? slot.testerProfile;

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
                nextProfile,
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
          testerProfile: nextProfile,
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
    rt.hasReceivedData = false;
    try {
      if (rt.reader) {
        try {
          await rt.reader.cancel();
        } catch {
          // Ignore cancel error
        }
        try {
          rt.reader.releaseLock();
        } catch {
          // Ignore releaseLock error
        }
        rt.reader = null;
      }
      if (rt.port) {
        try {
          await rt.port.close();
        } catch {
          // Ignore close error
        }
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
              portName: undefined,
              comNumber: undefined,
              testerProfile: undefined,
              lastSerialLine: undefined,
              lastSerialLines: undefined,
              rawLcdLines: undefined,
            }
          : slot,
      ),
    );
  }, []);

  const openAndReadPort = useCallback(
    async (slotIndex: number, port: SerialPort, onPortOpened?: () => void) => {
      const existingIdx = runtimesRef.current.findIndex(
        (item) => item.port === port,
      );
      if (existingIdx !== -1 && existingIdx !== slotIndex) {
        setError(
          `This COM port is already connected to LCD #${existingIdx + 1}.`,
        );
        onPortOpened?.();
        return;
      }

      const rt = runtimesRef.current[slotIndex];
      if (rt.port === port && rt.keepReading) {
        onPortOpened?.();
        return;
      }

      // Reserve slot synchronously before any await so Connect All never collides
      rt.port = port;
      rt.keepReading = true;
      rt.hasReceivedData = false;
      rt.prevState = "IDLE";
      rt.failMessage = null;

      try {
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

        if (port.readable?.locked) {
          setError(
            `COM port for LCD #${slotIndex + 1} is already locked by another reader.`,
          );
          rt.port = null;
          rt.keepReading = false;
          onPortOpened?.();
          return;
        }

        const portLabel = formatPortLabel(port);
        let savedCom: string | undefined;
        try {
          const stored = window.localStorage.getItem(
            getPortStorageKey(port, slotIndex),
          );
          if (stored) savedCom = stored;
        } catch {
          // Ignore storage errors
        }

        const usedComs = new Set<string>();
        setSlots((prev) => {
          for (const s of prev) {
            if (s.isConnected && s.comNumber) usedComs.add(s.comNumber);
          }
          return prev.map((slot, idx) =>
            idx === slotIndex
              ? {
                  ...slot,
                  isConnected: true,
                  isSimulating: false,
                  portName: portLabel,
                  comNumber: savedCom,
                }
              : slot,
          );
        });

        onPortOpened?.();

        void detectWindowsComNumber(port, usedComs).then((detected) => {
          if (!detected || rt.port !== port) return;
          try {
            window.localStorage.setItem(
              getPortStorageKey(port, slotIndex),
              detected,
            );
          } catch {
            // Ignore storage errors
          }
          setSlots((prev) =>
            prev.map((slot, idx) =>
              idx === slotIndex ? { ...slot, comNumber: detected } : slot,
            ),
          );
        });

        const decoder = new TextDecoder();
        let buffer = "";

        while (port.readable && rt.keepReading) {
          if (port.readable.locked) break;
          const reader = port.readable.getReader();
          rt.reader = reader;
          try {
            while (rt.keepReading) {
              const { value, done } = await reader.read();
              if (done) break;
              if (value) {
                rt.hasReceivedData = true;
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
            try {
              reader.releaseLock();
            } catch {
              // Ignore releaseLock if already released
            }
            rt.reader = null;
          }
        }
      } catch (err) {
        onPortOpened?.();
        const msg =
          err instanceof Error ? err.message : "Serial connection lost.";
        setError(msg);
      } finally {
        if (rt.port === port) {
          await disconnectSlot(slotIndex);
        }
      }
    },
    [baudRate, disconnectSlot, processSlotLine],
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
      const allPorts = await navigator.serial.getPorts();
      const targetPorts = allPorts.filter(
        (port) =>
          !runtimesRef.current.some((rt) => rt.port === port && rt.keepReading),
      );

      if (targetPorts.length === 0) {
        const freeIdx = runtimesRef.current.findIndex((rt) => !rt.port);
        if (freeIdx !== -1) {
          const port = await navigator.serial.requestPort();
          await openAndReadPort(freeIdx, port);
        }
        return;
      }

      const freeIndices: number[] = [];
      for (let i = 0; i < SLOT_COUNT; i++) {
        if (!runtimesRef.current[i].port) freeIndices.push(i);
      }

      const count = Math.min(targetPorts.length, freeIndices.length);
      if (count === 0) return;

      setIsConnectingAll(true);
      setConnectProgress({ connected: 0, receiving: 0, total: count });

      const assignedSlots: Array<{ slotIdx: number; port: SerialPort }> = [];
      for (let i = 0; i < count; i++) {
        const slotIdx = freeIndices[i];
        const port = targetPorts[i];
        assignedSlots.push({ slotIdx, port });

        // Wait for each port.open() to finish before opening the next one
        await new Promise<void>((resolve) => {
          const fallback = window.setTimeout(resolve, 1500);
          void openAndReadPort(slotIdx, port, () => {
            window.clearTimeout(fallback);
            resolve();
          });
        });

        setConnectProgress({
          connected: i + 1,
          receiving: assignedSlots.filter(
            (a) => runtimesRef.current[a.slotIdx].hasReceivedData,
          ).length,
          total: count,
        });

        if (i < count - 1) {
          await new Promise((r) => window.setTimeout(r, 250));
        }
      }

      // Wait for serial data; if any port is still silent after 4.5s, auto-reopen it once
      let retriedSilent = false;
      const waitStart = Date.now();
      while (Date.now() - waitStart < 12000) {
        const connectedNow = assignedSlots.filter(
          (a) => runtimesRef.current[a.slotIdx].port !== null,
        ).length;
        const receivingNow = assignedSlots.filter(
          (a) => runtimesRef.current[a.slotIdx].hasReceivedData,
        ).length;

        setConnectProgress({
          connected: connectedNow,
          receiving: receivingNow,
          total: count,
        });

        if (receivingNow >= count || connectedNow === 0) {
          break;
        }

        if (!retriedSilent && Date.now() - waitStart >= 4500) {
          retriedSilent = true;
          const silentOnes = assignedSlots.filter(
            (a) =>
              runtimesRef.current[a.slotIdx].port !== null &&
              !runtimesRef.current[a.slotIdx].hasReceivedData,
          );
          for (const item of silentOnes) {
            await disconnectSlot(item.slotIdx);
            await new Promise((r) => window.setTimeout(r, 250));
            await new Promise<void>((resolve) => {
              const fallback = window.setTimeout(resolve, 1500);
              void openAndReadPort(item.slotIdx, item.port, () => {
                window.clearTimeout(fallback);
                resolve();
              });
            });
          }
        }

        await new Promise((r) => window.setTimeout(r, 250));
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to connect COM ports.";
      if (!msg.toLowerCase().includes("no port selected")) {
        setError(msg);
      }
    } finally {
      setIsConnectingAll(false);
    }
  }, [disconnectSlot, isSupported, openAndReadPort]);

  const setSlotComNumber = useCallback((slotIndex: number, rawCom: string) => {
    const normalized = normalizeComNumber(rawCom);
    const rt = runtimesRef.current[slotIndex];
    try {
      const key = getPortStorageKey(rt.port, slotIndex);
      if (normalized) {
        window.localStorage.setItem(key, normalized);
      } else {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage errors
    }
    setSlots((prev) =>
      prev.map((slot, idx) =>
        idx === slotIndex
          ? { ...slot, comNumber: normalized || undefined }
          : slot,
      ),
    );
  }, []);

  const pairNewArduino = useCallback(async () => {
    setError(null);
    if (!isSupported || !navigator.serial) {
      setError(
        "Web Serial API is not supported in this browser. Use Chrome or Edge on desktop.",
      );
      return;
    }

    try {
      const port = await navigator.serial.requestPort();
      const alreadyOpen = runtimesRef.current.some(
        (rt) => rt.port === port && rt.keepReading,
      );
      if (alreadyOpen) return;
      const freeIdx = runtimesRef.current.findIndex((rt) => !rt.port);
      if (freeIdx !== -1) {
        await openAndReadPort(freeIdx, port);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to pair USB Arduino.";
      if (!msg.toLowerCase().includes("no port selected")) {
        setError(msg);
      }
    }
  }, [isSupported, openAndReadPort]);

  // Auto-detect and connect all authorized Arduinos on mount & USB plug/unplug
  useEffect(() => {
    if (!autoDetect || !isSupported || !navigator.serial) return;

    const serial = navigator.serial;
    let cancelled = false;

    const syncAuthorizedPorts = async () => {
      if (cancelled) return;
      try {
        const ports = await serial.getPorts();
        if (cancelled || ports.length === 0) return;
        const hasNewPort = ports.some(
          (port) =>
            !runtimesRef.current.some(
              (rt) => rt.port === port && rt.keepReading,
            ),
        );
        if (hasNewPort) {
          await connectAllSlots();
        }
      } catch {
        // Ignore auto-detect errors
      }
    };

    const handleUsbDisconnect = (event: Event) => {
      const targetPort = (event as Event & { target?: SerialPort }).target;
      if (!targetPort) return;
      const idx = runtimesRef.current.findIndex((rt) => rt.port === targetPort);
      if (idx !== -1) {
        void disconnectSlot(idx);
      }
    };

    void syncAuthorizedPorts();
    serial.addEventListener("connect", syncAuthorizedPorts);
    serial.addEventListener("disconnect", handleUsbDisconnect);

    return () => {
      cancelled = true;
      serial.removeEventListener("connect", syncAuthorizedPorts);
      serial.removeEventListener("disconnect", handleUsbDisconnect);
    };
  }, [autoDetect, isSupported, connectAllSlots, disconnectSlot]);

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
    isConnectingAll,
    connectProgress,
    anyConnected,
    allConnected,
    error,
    pairNewArduino,
    setSlotComNumber,
  };
}
