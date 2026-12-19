import { useEffect, useMemo, useRef, useState } from "react";
import mqtt, { type MqttClient } from "mqtt";
import type {
  HostMode,
  LcdSlotData,
  LcdTheme,
  MirroredSnapshot,
  SyncStatus,
} from "../types/arduino";

const MQTT_BROKERS = [
  "wss://broker.hivemq.com:8884/mqtt",
  "wss://broker.emqx.io:8084/mqtt",
];
const DEFAULT_ROOM = "gi-enterprises-live";
const PUBLISH_THROTTLE_MS = 200;
const HEARTBEAT_INTERVAL_MS = 3000;
const STALE_TIMEOUT_MS = 20000;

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
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() =>
    typeof navigator !== "undefined" && !navigator.onLine
      ? "offline"
      : "connecting",
  );
  const [brokerIndex, setBrokerIndex] = useState<number>(0);
  const [broadcastEnabled, setBroadcastEnabled] = useState<boolean>(true);
  const [remoteSnapshot, setRemoteSnapshot] = useState<MirroredSnapshot | null>(
    null,
  );

  const clientRef = useRef<MqttClient | null>(null);
  const [selfId] = useState<string>(
    () => `gi-${Math.random().toString(36).slice(2, 10)}`,
  );
  const lastPublishAtRef = useRef<number>(0);
  const lastReceivedAtRef = useRef<number>(0);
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

  // Track browser online/offline transitions
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setSyncStatus("connecting");
    };
    const handleOffline = () => {
      setIsOnline(false);
      setSyncStatus("offline");
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Connect to public WSS MQTT broker for cross-network live mirroring when online
  useEffect(() => {
    if (!isOnline) {
      return;
    }

    const brokerUrl = MQTT_BROKERS[brokerIndex % MQTT_BROKERS.length];
    const client = mqtt.connect(brokerUrl, {
      clientId: `${selfId}-${Date.now().toString(36)}`,
      clean: true,
      keepalive: 30,
      reconnectPeriod: 3000,
      connectTimeout: 7000,
    });
    clientRef.current = client;

    let connectedOnce = false;
    const fallbackTimer = window.setTimeout(() => {
      if (!connectedOnce) {
        setBrokerIndex((prev) => (prev + 1) % MQTT_BROKERS.length);
      }
    }, 8000);

    client.on("connect", () => {
      connectedOnce = true;
      window.clearTimeout(fallbackTimer);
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
        if (parsed.hostMode === "offline" || !Array.isArray(parsed.slots)) {
          setRemoteSnapshot(null);
          return;
        }
        // Use local clock for staleness so PC clock differences never drop frames
        lastReceivedAtRef.current = Date.now();
        setRemoteSnapshot(parsed as MirroredSnapshot);
      } catch {
        // Ignore malformed payloads
      }
    });

    return () => {
      window.clearTimeout(fallbackTimer);
      if (trailingTimerRef.current !== null) {
        window.clearTimeout(trailingTimerRef.current);
        trailingTimerRef.current = null;
      }
      client.end(true);
      clientRef.current = null;
    };
  }, [topic, selfId, brokerIndex, isOnline]);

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

  // Expire stale remote snapshot using local receive timestamp
  useEffect(() => {
    if (isLocalHostActive || !remoteSnapshot) return;

    const timer = window.setInterval(() => {
      if (Date.now() - lastReceivedAtRef.current > STALE_TIMEOUT_MS) {
        setRemoteSnapshot(null);
      }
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
