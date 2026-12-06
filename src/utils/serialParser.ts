import type {
  Counters,
  SerialLogEntry,
  TelemetryData,
  TestState,
} from "../types/arduino";

const STATE_REGEX =
  /^\[STATE:\s*([A-Z0-9_]+)\]\s*Voltage:\s*([\d.-]+)V\s*\|\s*Current:\s*([\d.-]+)A\s*\|\s*Power:\s*([\d.-]+)W\s*\|\s*R1:\s*(ON|OFF)\s*\|\s*R2:\s*(ON|OFF)/i;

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
  newState?: TestState;
  failMessage?: string;
  countersReset?: boolean;
  alarmCleared?: boolean;
}

export function parseSerialLine(line: string): ParsedLineResult {
  const trimmed = line.trim();
  const match = trimmed.match(STATE_REGEX);

  if (match) {
    const rawState = match[1].toUpperCase() as TestState;
    const state: TestState = VALID_STATES.has(rawState) ? rawState : "IDLE";
    const voltage = Number.parseFloat(match[2]) || 0;
    const current = Number.parseFloat(match[3]) || 0;
    const watts = Number.parseFloat(match[4]) || 0;
    const relay1 = match[5].toUpperCase() === "ON";
    const relay2 = match[6].toUpperCase() === "ON";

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
      pad20("GI ENTERPRISES"),
      pad20("ARDUINO BULB TESTER"),
      pad20("CONNECT COM PORT OR"),
      pad20("START DEMO MODE"),
    ];
  }

  const vStr = telemetry.voltage.toFixed(2);
  const iStr = telemetry.current.toFixed(2);
  const wStr = telemetry.watts.toFixed(2);

  const row2 = `18:P${counters.pass18W}/F${counters.fail18W} 5:P${counters.pass5W}/F${counters.fail5W}`;
  const row3 = `P:${counters.passCount} F:${counters.failCount} V:${vStr}V`;

  if (telemetry.state === "TEST_18W_FLICKER") {
    return [
      pad20("TEST 18W START..."),
      pad20(`POWER:${wStr}W`),
      pad20(row2),
      pad20(row3),
    ];
  }

  if (telemetry.state === "TEST_18W_STEADY") {
    return [
      pad20("18W STEADY TEST"),
      pad20(`POWER:${wStr}W`),
      pad20(row2),
      pad20(row3),
    ];
  }

  if (telemetry.state === "TEST_5W_STEADY") {
    return [
      pad20("5W STEADY TEST"),
      pad20(`POWER:${wStr}W`),
      pad20(row2),
      pad20(row3),
    ];
  }

  if (telemetry.state === "TEST_COMBINED") {
    return [
      pad20("BOTH CUMULATIVE"),
      pad20(`W:${wStr}`),
      pad20(row2),
      pad20(row3),
    ];
  }

  if (telemetry.state === "PASS") {
    return [
      pad20("ALL TESTS COMPLETED"),
      pad20(`TOTAL W: ${wStr}`),
      pad20(row2),
      pad20(row3),
    ];
  }

  if (telemetry.state === "FAIL") {
    return [
      pad20(failMessage || "FAULT DETECTED!"),
      pad20(`P:${wStr}W I:${iStr}A`),
      pad20(row2),
      pad20(row3),
    ];
  }

  return [
    pad20(`V:${vStr}V I:${iStr}A`),
    pad20(`POWER:${wStr}W`),
    pad20(row2),
    pad20(row3),
  ];
}
