import type {
  Counters,
  SerialLogEntry,
  TelemetryData,
  TestState,
} from "../types/arduino";

const STATE_REGEX =
  /\[STATE:\s*([A-Z0-9_]+)\]\s*Voltage:\s*([\d.-]+)V\s*\|\s*Current:\s*([\d.-]+)A\s*\|\s*Power:\s*([\d.-]+)W(?:\s*\|\s*R1:\s*(ON|OFF)\s*\|\s*R2:\s*(ON|OFF))?/i;

const LCD_ROW_REGEX = /LCD([0-3]):(.*)$/i;

const VALID_STATES = new Set<TestState>([
  "IDLE",
  "TEST_18W_FLICKER",
  "TEST_18W_STEADY",
  "TEST_5W_STEADY",
  "TEST_COMBINED",
  "PASS",
  "FAIL",
]);

export const ARDUINO_LIMITS = {
  MIN_W_18: 16.8,
  MAX_W_18: 19.0,
  MIN_W_5: 4.4,
  MAX_W_5: 6.5,
  SHORT_LIMIT_A: 4.5,
} as const;

export function classifyLogLevel(line: string): SerialLogEntry["level"] {
  if (line.startsWith("[STATE:")) return "state";
  if (line.startsWith("[FAIL]")) return "fail";
  if (line.startsWith("[ERROR]")) return "error";
  if (line.startsWith("[TEST]")) return "test";
  if (line.startsWith("[INIT]")) return "init";
  return "info";
}

export interface ParsedLineResult {
  telemetryPatch?: Partial<TelemetryData>;
  countersPatch?: Partial<Counters>;
  newState?: TestState;
  failMessage?: string;
  countersReset?: boolean;
  alarmCleared?: boolean;
  lcdRowUpdate?: { row: 0 | 1 | 2 | 3; text: string };
}

export function parseSerialLine(line: string): ParsedLineResult {
  const trimmed = line.replace(/[^\x20-\x7E]/g, "").trim();

  const lcdMatch = trimmed.match(LCD_ROW_REGEX);
  if (lcdMatch) {
    const row = Number.parseInt(lcdMatch[1], 10) as 0 | 1 | 2 | 3;
    const rawText = lcdMatch[2].trim();
    const text = lcdMatch[2].slice(0, 20).padEnd(20, " ");
    const pfMatch = rawText.match(/\bP:(\d+)\s+F:(\d+)/i);
    return {
      lcdRowUpdate: { row, text },
      countersPatch: pfMatch
        ? {
            passCount: Number.parseInt(pfMatch[1], 10),
            failCount: Number.parseInt(pfMatch[2], 10),
          }
        : undefined,
    };
  }

  const match = trimmed.match(STATE_REGEX);

  if (match) {
    const rawState = match[1].toUpperCase() as TestState;
    const state: TestState = VALID_STATES.has(rawState) ? rawState : "IDLE";
    const voltage = Number.parseFloat(match[2]) || 0;
    const current = Number.parseFloat(match[3]) || 0;
    const watts = Number.parseFloat(match[4]) || 0;
    const relay1 = (match[5] ?? "OFF").toUpperCase() === "ON";
    const relay2 = (match[6] ?? "OFF").toUpperCase() === "ON";

    return {
      newState: state,
      telemetryPatch: {
        state,
        voltage,
        current,
        watts,
        relay1,
        relay2,
        passRelay: state === "PASS",
        failRelay: state === "FAIL",
        alarmRelay: state === "FAIL",
      },
    };
  }

  if (trimmed.startsWith("[FAIL]")) {
    const msg = trimmed.replace(/^\[FAIL\]\s*/, "");
    if (!msg.startsWith("Power at fault:")) {
      return {
        failMessage: msg,
        telemetryPatch: {
          state: "FAIL",
          failRelay: true,
          passRelay: false,
          alarmRelay: true,
          relay1: false,
          relay2: false,
        },
      };
    }
  }

  if (trimmed.includes("Counters reset to 0")) {
    return { countersReset: true };
  }

  if (trimmed.includes("Alarm cleared")) {
    return {
      alarmCleared: true,
      telemetryPatch: {
        state: "IDLE",
        passRelay: false,
        failRelay: false,
        alarmRelay: false,
        relay1: false,
        relay2: false,
      },
    };
  }

  return {};
}

export function updateCountersFromTransition(
  prevState: TestState,
  nextState: TestState,
  counters: Counters,
  failMessage: string | null,
): Counters {
  if (prevState === nextState) return counters;

  const updated = { ...counters };

  if (prevState === "TEST_18W_STEADY" && nextState === "TEST_5W_STEADY") {
    updated.pass18W += 1;
  } else if (prevState === "TEST_5W_STEADY" && nextState === "TEST_COMBINED") {
    updated.pass5W += 1;
  } else if (prevState === "TEST_COMBINED" && nextState === "PASS") {
    updated.passCount += 1;
  } else if (nextState === "FAIL") {
    updated.failCount += 1;
    const msg = (failMessage ?? "").toUpperCase();
    if (msg.includes("18W")) {
      updated.fail18W += 1;
    } else if (msg.includes("5W")) {
      updated.fail5W += 1;
    } else if (
      prevState === "TEST_18W_FLICKER" ||
      prevState === "TEST_18W_STEADY"
    ) {
      updated.fail18W += 1;
    } else if (prevState === "TEST_5W_STEADY") {
      updated.fail5W += 1;
    } else {
      updated.fail18W += 1;
      updated.fail5W += 1;
    }
  }

  return updated;
}

function pad20(text: string): string {
  return text.slice(0, 20).padEnd(20, " ");
}

export function buildLcdLines(
  telemetry: TelemetryData,
  counters: Counters,
  failMessage: string | null,
  isConnected: boolean,
  isSimulating: boolean,
): [string, string, string, string] {
  if (!isConnected && !isSimulating) {
    return [
      pad20("BULB TESTER READY"),
      pad20("13V DC INPUT"),
      pad20(""),
      pad20(""),
    ];
  }

  const vStr = telemetry.voltage.toFixed(2);
  const iStr = telemetry.current.toFixed(2);
  const wStr = telemetry.watts.toFixed(2);

  const row0 = `V:${vStr}V I:${iStr}A`;
  const row1 = `POWER:${wStr}W`;
  const row2 = `18:P${counters.pass18W}/F${counters.fail18W} 5:P${counters.pass5W}/F${counters.fail5W}`;
  const row3 = `P:${counters.passCount} F:${counters.failCount} V:${vStr}V`;

  if (telemetry.state === "TEST_18W_FLICKER") {
    return [pad20("TEST 18W START..."), pad20(""), pad20(""), pad20("")];
  }

  if (telemetry.state === "TEST_COMBINED") {
    return [pad20("BOTH CUMULATIVE"), pad20(`W:${wStr}`), pad20(""), pad20("")];
  }

  if (telemetry.state === "FAIL") {
    return [
      pad20(failMessage || "FAULT DETECTED!"),
      pad20(`P:${wStr}W`),
      pad20(row2),
      pad20(row3),
    ];
  }

  // IDLE, TEST_18W_STEADY, TEST_5W_STEADY, PASS -> showValues()
  return [pad20(row0), pad20(row1), pad20(row2), pad20(row3)];
}
