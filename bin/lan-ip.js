// Finds this machine's address on the local network, for `npm run start:lan`
// (which serves on it) and `npm run pdf` (which looks for a server there).
// Set the LAN_IP environment variable to override it.

const os = require("os");

const PRIVATE_IP = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/;
const VIRTUAL_ADAPTER = /vethernet|wsl|docker|virtualbox|vmware|vmnet|hyper-v|^br-|^veth|^virbr|^tun|^tap|^utun/i;

function findLanIp() {
  if (process.env.LAN_IP) return process.env.LAN_IP;
  const candidates = [];
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL_ADAPTER.test(name)) continue;
    for (const { address, family, internal, netmask } of addresses) {
      // A /32 netmask means a point-to-point link, i.e. a VPN.
      if (family !== "IPv4" || internal || netmask === "255.255.255.255" || !PRIVATE_IP.test(address)) continue;
      candidates.push(address);
    }
  }
  // Home routers nearly always hand out 192.168.x.x, so prefer that.
  return candidates.find((address) => address.startsWith("192.168.")) || candidates[0];
}

module.exports = { findLanIp };
