import { execFile } from "node:child_process";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

function queryWindowsComPorts(): Promise<
  Array<{ com: string; name: string; vid: string | null; pid: string | null }>
> {
  return new Promise((resolve) => {
    const psScript = [
      "Get-CimInstance Win32_PnPEntity",
      "| Where-Object { $_.Name -match '\\(COM\\d+\\)' }",
      "| ForEach-Object { [PSCustomObject]@{ Name = $_.Name; DeviceId = $_.PNPDeviceID } }",
      "| ConvertTo-Json -Compress",
    ].join(" ");

    execFile(
      "powershell.exe",
      ["-NoProfile", "-Command", psScript],
      { timeout: 4000 },
      (err, stdout) => {
        if (err || !stdout.trim()) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          const list = Array.isArray(parsed) ? parsed : [parsed];
          const ports = list
            .map((item) => {
              const name = String(item.Name || "");
              const devId = String(item.DeviceId || "");
              const comMatch = name.match(/\((COM\d+)\)/i);
              const vidMatch = devId.match(/VID_([0-9A-F]{4})/i);
              const pidMatch = devId.match(/PID_([0-9A-F]{4})/i);
              if (!comMatch) return null;
              return {
                com: comMatch[1].toUpperCase(),
                name,
                vid: vidMatch ? vidMatch[1].toUpperCase() : null,
                pid: pidMatch ? pidMatch[1].toUpperCase() : null,
              };
            })
            .filter(
              (
                p,
              ): p is {
                com: string;
                name: string;
                vid: string | null;
                pid: string | null;
              } => p !== null,
            );
          resolve(ports);
        } catch {
          resolve([]);
        }
      },
    );
  });
}

function comPortApiPlugin(): Plugin {
  return {
    name: "com-port-api",
    configureServer(server) {
      server.middlewares.use("/api/com-ports", async (_req, res) => {
        const ports = await queryWindowsComPorts();
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ ports }));
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const isOffline = mode === "offline";
  return {
    base: isOffline ? "./" : "/",
    plugins: isOffline
      ? [react(), viteSingleFile()]
      : [react(), comPortApiPlugin()],
    build: isOffline
      ? {
          outDir: "offline",
          emptyOutDir: true,
        }
      : undefined,
  };
});
