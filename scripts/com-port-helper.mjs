import http from "node:http";
import { execFile } from "node:child_process";

const PORT = 4190;

function queryWindowsComPorts() {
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
            .filter(Boolean);
          resolve(ports);
        } catch {
          resolve([]);
        }
      },
    );
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.url === "/ports" && req.method === "GET") {
    const ports = await queryWindowsComPorts();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ports }));
    return;
  }

  res.writeHead(404);
  res.end("Not found");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(
    `GI Enterprises COM Port Helper running on http://127.0.0.1:${PORT}/ports`,
  );
});

