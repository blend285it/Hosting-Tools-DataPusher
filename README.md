# Hosting Tools

A web-based management tool for remote device administration via SSH. Bundled as a standalone Windows executable (`.exe`) using Node.js SEA (Single Executable Application).

## Overview

Hosting Tools provides a browser-based UI to manage remote Linux-based devices (running OpenWrt/Node-RED) by SSH-ing into them and modifying their configuration files. It runs a local Express web server on **port 4548** and auto-opens the browser on launch.

## Features

### 1. Change Username & Password (`/userpass`)

- Update login credentials on remote Node-RED devices
- Reads the existing encrypted credential file (`/./flows_FriendlyWrt_cred.json`), decrypts it with AES-256-CTR using the `_credentialSecret` from `runtime.json`, writes new encrypted credentials, and triggers a Node-RED flow reload via the REST API
- Supports multiple devices in a single batch
- CSV import for bulk device entry (format: `ip,username,password`)
- Before/after comparison table on the results page
- LocalStorage-based history for quick re-use

### 2. Change API Endpoint (`/endpoint`)

- Update the API endpoint URL on remote devices by writing a JSON config to `/api.txt` via SSH
- Supports multiple target IPs
- CSV import for bulk IP entry (one IP per line)
- Before/after comparison on the results page
- LocalStorage-based history

### 3. Response Monitor (`/response-monitor`)

- Monitor device availability by reading `/apiresponse` and `/xwebresponse.txt` from remote devices via SSH
- Add/remove multiple IP addresses with status indicators (online/offline/checking)
- Auto-polling at 60-second intervals with start/stop toggle
- JSON response formatting with color-coded status fields (2xx = OK, 4xx+ = ERROR)
- Manual refresh and clear controls

### 4. Network Configuration (`/network-config`)

- Configure WAN interface settings on remote OpenWrt devices via UCI commands
- Supports **DHCP** and **Static IP** protocols
- Configurable fields: IP address, subnet mask, gateway, DNS servers (multiple)
- "Read Current Network" button to pull existing config from the device and populate the form
- After saving, automatically restarts the network service and checks connectivity to the new IP (up to 36 attempts / ~3 minutes)
- Success modal with per-device results and connectivity status
- LocalStorage-based history

### 5. Port Forwarding (`/port-forward`)

- Manage firewall port forwarding rules on remote OpenWrt devices
- Add/remove multiple forwarding rules with: name, external port, internal IP, internal port, protocol (TCP/UDP/TCP+UDP)
- "Read Current Port Forwards" button to load existing rules from `/etc/config/firewall`
- Replaces all existing redirect rules with the new set on save
- Automatically restarts the firewall service after applying
- Success modal with per-device results and applied rules list
- LocalStorage-based history

### 6. Dixell Settings (`/dixell-settings`)

- Trigger an unblock operation on remote devices via the Node-RED REST API (`POST /dixell/unblock`)
- Supports multiple target devices
- Displays per-device success/failure results

## Architecture

```
hosting-tools/
├── index.js              # Main entry point: Express server, SSH credential logic, firewall auto-setup
├── config.js             # Shared SSH configuration (username, password, algorithms)
├── endpoint.js           # Change API Endpoint routes
├── userpass-status.js    # Username/Password results page
├── network-config.js     # Network Configuration routes (UCI-based WAN config)
├── port-forward.js       # Port Forwarding routes (firewall redirect management)
├── response-monitor.js   # Response Monitor routes (file reading via SSH)
├── dixell-settings.js    # Dixell Settings routes (unblock via REST API)
├── ips.json              # Persistent list of successfully configured device IPs
├── sea-config.json       # Node.js SEA build configuration
├── build.bat             # Build script (esbuild bundle + SEA inject)
├── check-dependencies.bat # Pre-flight check: VC++ redistributable + firewall rule
├── setup-firewall.bat    # Open Windows Firewall port 4548 + set network to Private
├── add-defender-exclusion.bat  # Add Windows Defender exclusion for the exe
├── sign-exe.bat          # Code signing script (PFX or Windows Certificate Store)
├── package.json          # Project metadata and dependencies
├── dist/                 # Bundled output (esbuild)
│   ├── index.js          # Bundled application code
│   └── ips.json          # Copied IPs data
└── hosting-tools.exe     # Compiled standalone executable (SEA)
```

### SSH Communication

All device communication uses the `ssh2` library. The default SSH credentials are:

- **Username:** `root`
- **Password:** `pwd`(configurable via`SSH_PASSWORD` environment variable)

### Credential Encryption (Userpass feature)

The userpass feature uses AES-256-CTR encryption:

1. Reads `/./.config.runtime.json` to get `_credentialSecret`
2. Hashes the secret with SHA-256 to derive the encryption key
3. Generates a random 16-byte IV
4. Encrypts the credential payload and stores as `{ $: <iv_hex><ciphertext_base64> }`
5. Decrypts the old credential file for before/after comparison

## Building

### Prerequisites

- Node.js (v22+)
- npm dependencies: `npm install`
- Windows SDK (for code signing, optional)

### Build Steps

1. **Bundle:** `npm run build` — uses esbuild to bundle `index.js` into `dist/index.js`
2. **Generate SEA blob:** `node --experimental-sea-config sea-config.json`
3. **Copy Node.js binary:** Copies `node.exe` to `hosting-tools.exe`
4. **Inject blob:** Uses `postject` to inject the SEA blob into the executable

Or simply run:

```bat
build.bat
```

### Output

- `hosting-tools.exe` — standalone executable that can run on any Windows machine without Node.js installed

## Running

### As a developer

```bat
npm start        # Uses nodemon for auto-reload
```

### As a compiled executable

```bat
hosting-tools.exe
```

The server starts on `http://0.0.0.0:4548` and automatically opens the browser.

### Pre-flight checks

```bat
check-dependencies.bat    # Verifies VC++ redistributable and firewall rule
setup-firewall.bat        # Opens port 4548 in Windows Firewall (requires Admin)
add-defender-exclusion.bat  # Adds Defender exclusion (requires Admin)
```

## Code Signing

To sign the executable and avoid SmartScreen warnings:

```bat
sign-exe.bat
```

Supports:

- PFX file (`codesign.pfx` in project directory)
- Windows Certificate Store (interactive selection)

## Dependencies

| Package    | Purpose                                    |
| ---------- | ------------------------------------------ |
| `express`  | Web server framework                       |
| `ssh2`     | SSH client for remote device communication |
| `axios`    | HTTP client for Node-RED REST API calls    |
| `open`     | Auto-open browser on launch                |
| `esbuild`  | JavaScript bundler (devDependency)         |
| `postject` | SEA blob injection (devDependency)         |

## Target Devices

This tool is designed to manage remote devices running:

- **OpenWrt** (for network configuration and port forwarding via UCI)
- **Node-RED** (for credential management, endpoint configuration, and Dixell unblock via REST API on port 1880)

## Security Notes

- SSH credentials are embedded in the source code and compiled into the executable. For production use, set the `SSH_PASSWORD` environment variable to override the default.
- The tool auto-configures Windows Firewall on startup (requests UAC elevation if needed).
- All web interface traffic is unencrypted HTTP on localhost/port 4548.
