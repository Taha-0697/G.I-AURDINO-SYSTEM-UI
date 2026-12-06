import { useEffect, useMemo, useRef, useState } from "react";
import mqtt, { type MqttClient } from "mqtt";
import type {
  HostMode,
  LcdSlotData,
  LcdTheme,
  MirroredSnapshot,
  SyncStatus,
} from "../types/arduino";

const MQTT_BROKER_URL = "wss://broker.hivemq.com:8884/mqtt";
const DEFAULT_ROOM = "gi-enterprises-live";
const PUBLISH_THROTTLE_MS = 200;
const HEARTBEAT_INTERVAL_MS = 3000;
const STALE_TIMEOUT_MS = 15000;

interface UseLiveMirrorOptions {
  hostMode: HostMode;
  baudRate: number;
  lcdTheme: LcdTheme;
  slots: LcdSlotData[];
}

function getRoomFromUrl(): string {
  if (typeof window === "undefined") return DEFAULT_ROOM;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("room")?.trim();
  if (!raw) return DEFAULT_ROOM;
  return raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || DEFAULT_ROOM;
}

export function useLiveMirror(options: UseLiveMirrorOptions) {
  const { hostMode, baudRate, lcdTheme, slots } = options;

  const isLocalHostActive = hostMode !== "offline";
  const [room] = useState<string>(getRoomFromUrl);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("connecting");
  const [broadcastEnabled, setBroadcastEnabled] = useState<boolean>(true);
  const [remoteSnapshot, setRemoteSnapshot] = useState<MirroredSnapshot | null>(
    null,
  );

  const clientRef = useRef<MqttClient | null>(null);
  const [selfId] = useState<string>(
    () => `gi-${Math.random().toString(36).slice(2, 10)}`,
  );
  const lastPublishAtRef = useRef<number>(0);
  const trailingTimerRef = useRef<number | null>(null);
  const prevLocalActiveRef = useRef<boolean>(false);

  const topic = useMemo(
    () => `gi-enterprises/bulb-tester/${room}/state`,
    [room],
  );

  const latestPayloadRef = useRef<Omit<MirroredSnapshot, "updatedAt">>({
    hostId: selfId,
    hostMode,
    baudRate,
    lcdTheme,
    slots,
  });

  useEffect(() => {
    latestPayloadRef.current = {
      hostId: selfId,
      hostMode,
      baudRate,
      lcdTheme,
      slots,
    };
  }, [selfId, hostMode, baudRate, lcdTheme, slots]);

  // Connect to public WSS MQTT broker for cross-network live mirroring
  useEffect(() => {
    const client = mqtt.connect(MQTT_BROKER_URL, {
      clientId: `${selfId}-${Date.now().toString(36)}`,
      clean: true,
      reconnectPeriod: 3000,
      connectTimeout: 8000,
    });
    clientRef.current = client;

    client.on("connect", () => {
      setSyncStatus("connected");
      client.subscribe(topic, { qos: 0 });
    });

    client.on("reconnect", () => {
      setSyncStatus("connecting");
    });

    client.on("error", () => {
      setSyncStatus("error");
    });

    client.on("offline", () => {
      setSyncStatus("connecting");
    });

    client.on("message", (incomingTopic, rawPayload) => {
      if (incomingTopic !== topic) return;
      try {
        const parsed = JSON.parse(
          rawPayload.toString(),
        ) as Partial<MirroredSnapshot>;
        if (!parsed || parsed.hostId === selfId) return;
        if (
          parsed.hostMode === "offline" ||
          !parsed.updatedAt ||
          !Array.isArray(parsed.slots) ||
          Date.now() - parsed.updatedAt > STALE_TIMEOUT_MS
        ) {
          setRemoteSnapshot(null);
          return;
        }
        setRemoteSnapshot(parsed as MirroredSnapshot);
      } catch {
        // Ignore malformed payloads
      }
    });

    return () => {
      if (trailingTimerRef.current !== null) {
        window.clearTimeout(trailingTimerRef.current);
        trailingTimerRef.current = null;
      }
      client.end(true);
      clientRef.current = null;
    };
  }, [topic, selfId]);

  // Publish updates when acting as local host
  useEffect(() => {
    const client = clientRef.current;
    if (!client || syncStatus !== "connected") return;

    const shouldBroadcast = isLocalHostActive && broadcastEnabled;

    if (!shouldBroadcast) {
      if (prevLocalActiveRef.current) {
        prevLocalActiveRef.current = false;
        const offlinePayload: MirroredSnapshot = {
          ...latestPayloadRef.current,
          hostMode: "offline",
          updatedAt: Date.now(),
        };
        client.publish(topic, JSON.stringify(offlinePayload), {
          retain: true,
          qos: 0,
        });
      }
      return;
    }

    prevLocalActiveRef.current = true;

    const publishNow = () => {
      lastPublishAtRef.current = Date.now();
      const payload: MirroredSnapshot = {
        ...latestPayloadRef.current,
        updatedAt: Date.now(),
      };
      client.publish(topic, JSON.stringify(payload), {
        retain: true,
        qos: 0,
      });
    };

    const elapsed = Date.now() - lastPublishAtRef.current;
    if (elapsed >= PUBLISH_THROTTLE_MS) {
      publishNow();
    } else if (trailingTimerRef.current === null) {
      trailingTimerRef.current = window.setTimeout(() => {
        trailingTimerRef.current = null;
        publishNow();
      }, PUBLISH_THROTTLE_MS - elapsed);
    }
  }, [
    isLocalHostActive,
    broadcastEnabled,
    syncStatus,
    topic,
    hostMode,
    baudRate,
    lcdTheme,
    slots,
  ]);

  // Heartbeat while broadcasting so viewers know host is still online
  useEffect(() => {
    if (!isLocalHostActive || !broadcastEnabled || syncStatus !== "connected") {
      return;
    }

    const timer = window.setInterval(() => {
      const client = clientRef.current;
      if (!client || !client.connected) return;
      const payload: MirroredSnapshot = {
        ...latestPayloadRef.current,
        updatedAt: Date.now(),
      };
      client.publish(topic, JSON.stringify(payload), {
        retain: true,
        qos: 0,
      });
    }, HEARTBEAT_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [isLocalHostActive, broadcastEnabled, syncStatus, topic]);

  // Expire stale remote snapshot if host disappears without clean disconnect
  useEffect(() => {
    if (isLocalHostActive || !remoteSnapshot) return;

    const timer = window.setInterval(() => {
      setRemoteSnapshot((prev) => {
        if (!prev) return null;
        if (Date.now() - prev.updatedAt > STALE_TIMEOUT_MS) {
          return null;
        }
        return prev;
      });
    }, 3000);

    return () => window.clearInterval(timer);
  }, [isLocalHostActive, remoteSnapshot]);

  const isBroadcasting =
    isLocalHostActive && broadcastEnabled && syncStatus === "connected";
  const isMirroring = !isLocalHostActive && remoteSnapshot !== null;

  const shareUrl = useMemo(() => {
    if (typeof window === "undefined") return "";
    return window.location.href;
  }, []);

  return {
    room,
    syncStatus,
    broadcastEnabled,
    setBroadcastEnabled,
    isBroadcasting,
    isMirroring,
    remoteSnapshot,
    shareUrl,
  };
}
