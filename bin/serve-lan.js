#!/usr/bin/env node
// `npm run start:lan`: the same dev server as `npm start`, but reachable from
// other devices on the same network (e.g. reading a draft on a phone).
//
//     npm run start:lan
//     npm run start:lan -- --port 4001       # extra flags go to jekyll serve
//     LAN_IP=192.168.1.20 npm run start:lan  # if the wrong address is picked
//
// Binds to this machine's LAN address rather than 0.0.0.0, because Jekyll builds
// site.url from the host, and http://0.0.0.0:4000 links do not work on a phone.
// It also keeps the server off other interfaces such as a VPN. The catch is that
// http://localhost:4000 does not work in this mode, on this machine either.

const path = require("path");
const { spawnSync } = require("child_process");
const { findLanIp } = require("./lan-ip");

const repoRoot = path.resolve(__dirname, "..");
const ip = findLanIp();
if (!ip) {
  console.error("No local network address found. Check that Wi-Fi or Ethernet is connected, or set LAN_IP yourself.");
  process.exit(1);
}

const args = process.argv.slice(2);
const portFlag = args.findIndex((arg) => arg === "--port" || arg === "-P");
const portEquals = args.find((arg) => arg.startsWith("--port="));
const port = portFlag !== -1 ? args[portFlag + 1] : portEquals ? portEquals.split("=")[1] : "4000";

console.log(`\nOn any device on this network, open:\n\n    http://${ip}:${port}/blog/\n`);
console.log("Anyone on this network can read your drafts while this is running. Ctrl+C to stop.\n");

// `ruby -S bundle` instead of `bundle`, which on Windows is a .bat file that
// Node will not spawn without a shell.
const result = spawnSync(
  "ruby",
  ["-S", "bundle", "exec", "jekyll", "serve", "--config", "_config.yml,_config_dev.yml", "--incremental", "--host", ip, ...args],
  { stdio: "inherit", cwd: repoRoot }
);

if (result.error) console.error(`Could not start Jekyll: ${result.error.message}`);
process.exit(result.status === null ? 1 : result.status);
