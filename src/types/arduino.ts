export type TestState =
  | "IDLE"
  | "TEST_18W_FLICKER"
  | "TEST_18W_STEADY"
  | "TEST_5W_STEADY"
  | "TEST_COMBINED"
  | "PASS"
  | "FAIL";

export interface TelemetryData {
  state: TestState;
  voltage: number;
  current: number;
  watts: number;
  relay1: boolean;
  relay2: boolean;
  passRelay: boolean;
  failRelay: boolean;
  alarmRelay: boolean;
}

export interface Counters {
  passCount: number;
  failCount: number;
  pass18W: number;
  fail18W: number;
  pass5W: number;
  fail5W: number;
}

export interface SerialLogEntry {
  id: number;
  timestamp: string;
  raw: string;
  level: "state" | "info" | "test" | "fail" | "error" | "init";
}

export interface PowerSample {
  time: string;
  watts: number;
  voltage: number;
  current: number;
}

export type LcdTheme = "green" | "blue";

export type TesterProfile = "18w+5w" | "10w+5w" | "10w";

export type UserRole = "operator" | "admin";

export type HostMode = "com" | "demo" | "offline";

export type SyncStatus = "connecting" | "connected" | "offline" | "error";

export interface LcdSlotData {
  id: number;
  label: string;
  isConnected: boolean;
  isSimulating: boolean;
  portName?: string;
  comNumber?: string;
  testerProfile?: TesterProfile;
  telemetry: TelemetryData;
  counters: Counters;
  failMessage: string | null;
  lastSerialLine?: string;
  lastSerialLines?: string[];
  rawLcdLines?: [string, string, string, string];
}

export interface MirroredSnapshot {
  hostId: string;
  hostMode: HostMode;
  baudRate: number;
  lcdTheme: LcdTheme;
  slots: LcdSlotData[];
  updatedAt: number;
}
