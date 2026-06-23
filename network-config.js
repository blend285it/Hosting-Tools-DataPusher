const { Client } = require("ssh2");
const path = require("path");
const fs = require("fs");
const { SSH_CONFIG } = require("./config");

module.exports = function registerNetworkConfigRoutes(app, runSshCommand) {

	  // ── Default IPs ──
	  var DEFAULT_TARGET_IP = "";  // SSH target device (where uci commands go)
	  var DEFAULT_NEW_IP    = "";  // WAN IP to set on device & check connectivity

  // ── SSH helper: run a command and return stdout ──
  function sshExec(ip, cmd, timeoutMs) {
    return new Promise(function(resolve, reject) {
      var conn = new Client();
      var timeout = setTimeout(function() { conn.destroy(); reject(new Error("SSH Timeout")); }, timeoutMs || 30000);
      conn.on("ready", function() {
        conn.exec(cmd, function(err, stream) {
          if (err) { clearTimeout(timeout); conn.end(); return reject(err); }
          var stdout = "", stderr = "";
          stream.on("data", function(d) { stdout += d.toString(); });
          stream.stderr.on("data", function(d) { stderr += d.toString(); });
          stream.on("close", function(code) {
            clearTimeout(timeout);
            conn.end();
            resolve({ code: code, stdout: stdout.trim(), stderr: stderr.trim() });
          });
        });
      });
      conn.on("error", function(err) { clearTimeout(timeout); reject(err); });
      conn.connect({ host: ip, port: 22, username: SSH_CONFIG.username, password: SSH_CONFIG.password, algorithms: SSH_CONFIG.algorithms, readyTimeout: 25000 });
    });
  }

  // ── Friendly error translator ──
  function getFriendlyError(err) {
    var msg = (err && err.message) ? err.message : String(err || "");
    if (!msg || msg === "null") return "Unable to connect";
    if (msg.includes("ECONNREFUSED")) return "Unable to connect -- check IP address";
    if (msg.includes("ETIMEDOUT") || msg.includes("TIMEOUT") || msg.includes("Timed out")) return "Connection timed out -- retry";
    if (msg.includes("ENOTFOUND") || msg.includes("getaddrinfo")) return "Host not found -- check IP address";
    if (msg.includes("ECONNRESET")) return "Connection reset -- retry";
    if (msg.includes("Authentication") || msg.includes("auth")) return "Authentication failed -- check credentials";
    if (msg.includes("ECONNABORTED")) return "Connection aborted";
    if (msg.includes("EHOSTUNREACH")) return "Host unreachable";
    return "Unable to connect";
  }

  // ── Parse UCI show output into key-value object ──
  function parseUciOutput(raw) {
    var obj = {};
    var lines = raw.split("\n");
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.indexOf("=") === -1) continue;
      var eqIdx = line.indexOf("=");
      var key = line.substring(0, eqIdx).trim();
      var val = line.substring(eqIdx + 1).trim();
      if ((val.startsWith("'") && val.endsWith("'")) || (val.startsWith('"') && val.endsWith('"'))) {
        val = val.substring(1, val.length - 1);
      }
      obj[key] = val;
    }
    return obj;
  }

  // ── Check connectivity to an IP via SSH (lightweight) ──
  function checkConnectivity(ip, timeoutMs) {
    return new Promise(function(resolve) {
      var conn = new Client();
      var timeout = setTimeout(function() { conn.destroy(); resolve(false); }, timeoutMs || 15000);
      conn.on("ready", function() {
        clearTimeout(timeout);
        conn.exec("echo ok", function(err, stream) {
          if (err) { conn.end(); resolve(false); return; }
          var out = "";
          stream.on("data", function(d) { out += d.toString(); });
          stream.on("close", function() { conn.end(); resolve(out.trim() === "ok"); });
        });
      });
      conn.on("error", function() { clearTimeout(timeout); resolve(false); });
      conn.connect({ host: ip, port: 22, username: SSH_CONFIG.username, password: SSH_CONFIG.password, algorithms: SSH_CONFIG.algorithms, readyTimeout: 12000 });
    });
  }

  // ── Read current WAN config from device ──
  function readWanConfig(ip) {
    return new Promise(function(resolve) {
      var cmd = "uci show network.wan 2>/dev/null";
      sshExec(ip, cmd).then(function(result) {
        if (!result.stdout) {
          resolve({ raw: "", parsed: {} });
        } else {
          resolve({ raw: result.stdout, parsed: parseUciOutput(result.stdout) });
        }
      }).catch(function() {
        resolve({ raw: "", parsed: {} });
      });
    });
  }

  // ═══════════════════════════════════════════════════════════════
  //  PAGE: WAN Configuration form
  // ═══════════════════════════════════════════════════════════════
  app.get("/network-config", function(req, res) {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <meta http-equiv="Cache-Control" content="no-store, no-cache, must-revalidate">
        <meta http-equiv="Pragma" content="no-cache">
        <title>Network Configuration</title>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 24px 16px; background: #f4f4f9; }
          .container { max-width: 700px; margin: 0 auto; }
          h2 { color: #1a202c; font-size: 18px; margin-bottom: 14px; }
          .btn-back { background: #6c757d; color: white; padding: 8px 18px; border: none; border-radius: 6px; cursor: pointer; margin-bottom: 14px; margin-right: 8px; font-size: 13px; text-decoration: none; display: inline-block; }
          .ip-section { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 18px; margin-bottom: 16px; }
          .ip-section .section-title { font-size: 13px; font-weight: 600; color: #4a5568; margin-bottom: 10px; text-transform: uppercase; letter-spacing: 0.3px; }
          .ip-input { width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 4px; font-size: 13px; margin-bottom: 8px; }
          .ip-input:focus { outline: none; border-color: #6366f1; }
          .config-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; margin-bottom: 16px; overflow: hidden; }
          .config-card-header { padding: 14px 18px; border-bottom: 1px solid #e2e8f0; display: flex; align-items: center; gap: 10px; }
          .config-card-header .icon { font-size: 20px; }
          .config-card-header .title { font-size: 14px; font-weight: 600; color: #2d3748; }
          .config-card-body { padding: 18px; }
          .form-row { margin-bottom: 14px; }
          .form-row:last-child { margin-bottom: 0; }
          .form-label { display: block; font-size: 12px; font-weight: 600; color: #4a5568; margin-bottom: 5px; text-transform: uppercase; letter-spacing: 0.3px; }
          .form-input { width: 100%; padding: 9px 12px; border: 1px solid #cbd5e0; border-radius: 6px; font-size: 14px; outline: none; transition: border-color .15s; }
          .form-input:focus { border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,.12); }
          .form-input::placeholder { color: #cbd5e0; }
          .form-hint { font-size: 11px; color: #a0aec0; margin-top: 4px; }
          .form-row-inline { display: flex; gap: 12px; }
          .form-row-inline .form-row { flex: 1; margin-bottom: 0; }
          .proto-toggle { display: flex; gap: 8px; }
          .proto-toggle label { flex: 1; padding: 10px 14px; border: 2px solid #e2e8f0; border-radius: 8px; cursor: pointer; text-align: center; font-size: 13px; font-weight: 600; color: #718096; transition: all .15s; }
          .proto-toggle label:hover { border-color: #6366f1; color: #6366f1; }
          .proto-toggle input[type="radio"] { display: none; }
          .proto-toggle input[type="radio"]:checked + label { border-color: #6366f1; background: #f5f3ff; color: #6366f1; }
          .dns-list { margin-bottom: 8px; }
          .dns-row { display: flex; gap: 6px; margin-bottom: 6px; align-items: center; }
          .dns-row input { flex: 1; }
          .btn-dns-add { background: #007bff; color: white; padding: 6px 12px; border: none; border-radius: 4px; cursor: pointer; font-size: 12px; }
          .btn-dns-remove { background: #dc3545; color: white; padding: 6px 10px; border: none; border-radius: 4px; cursor: pointer; font-size: 12px; }
          .action-row { display: flex; gap: 10px; margin-top: 20px; }
          .btn-save { background: #6366f1; color: white; padding: 12px 32px; border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600; display: inline-flex; align-items: center; gap: 8px; transition: background .15s; }
          .btn-save:hover { background: #4f46e5; }
          .btn-save:disabled { background: #a0aec0; cursor: not-allowed; }
          .btn-save .spinner { display: none; width: 14px; height: 14px; border: 2px solid rgba(255,255,255,0.3); border-top-color: #fff; border-radius: 50%; animation: spin 0.6s linear infinite; }
          .btn-save.loading .spinner { display: inline-block; }
          .btn-unsaved { background: #fff; color: #dc3545; padding: 12px 28px; border: 2px solid #dc3545; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600; display: inline-flex; align-items: center; gap: 8px; transition: all .15s; }
          .btn-unsaved:hover { background: #dc3545; color: #fff; }
          .btn-unsaved:disabled { border-color: #cbd5e0; color: #cbd5e0; cursor: not-allowed; }
          .btn-unsaved:disabled:hover { background: #fff; }
          @keyframes spin { to { transform: rotate(360deg); } }
          .loading-overlay { display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 2000; justify-content: center; align-items: center; }
          .loading-overlay.active { display: flex; }
          .loading-box { background: #fff; border-radius: 12px; padding: 28px 36px; text-align: center; box-shadow: 0 4px 24px rgba(0,0,0,0.15); max-width: 320px; width: 90%; }
          .loading-spinner { width: 40px; height: 40px; border: 3px solid #e9ecef; border-top-color: #6366f1; border-radius: 50%; animation: spin 0.8s linear infinite; margin: 0 auto 12px; }
          .loading-text { font-size: 14px; font-weight: 600; color: #1a202c; margin-bottom: 4px; }
          .loading-subtext { font-size: 11px; color: #6c757d; }
          .toast { position: fixed; top: 20px; right: 20px; padding: 12px 20px; border-radius: 8px; font-size: 13px; font-weight: 600; color: #fff; z-index: 3000; opacity: 0; transition: opacity .3s; pointer-events: none; }
          .toast.show { opacity: 1; }
          .toast.success { background: #28a745; }
          .toast.error { background: #dc3545; }
          .toast.info { background: #007bff; }
          .current-val { font-size: 11px; color: #a0aec0; margin-top: 3px; }
          .current-val span { color: #6366f1; font-weight: 600; }
          .unsaved-badge { display: none; background: #fff3cd; color: #856404; font-size: 11px; font-weight: 600; padding: 4px 10px; border-radius: 12px; margin-left: 8px; border: 1px solid #ffc107; }
          .unsaved-badge.show { display: inline-block; }
          .btn-read-current { background: #17a2b8; color: white; padding: 8px 18px; border: none; border-radius: 6px; cursor: pointer; font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; gap: 6px; transition: background .15s; margin-top: 10px; }
          .btn-read-current:hover { background: #138496; }
          .btn-read-current:disabled { background: #a0aec0; cursor: not-allowed; }
          .btn-read-current .spinner { display: none; width: 13px; height: 13px; border: 2px solid rgba(255,255,255,0.3); border-top-color: #fff; border-radius: 50%; animation: spin 0.6s linear infinite; }
          .btn-read-current.loading .spinner { display: inline-block; }
          .modal-overlay { display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 4000; justify-content: center; align-items: center; }
          .modal-overlay.active { display: flex; }
          .modal-box { background: #fff; border-radius: 14px; padding: 28px 32px; text-align: center; box-shadow: 0 8px 32px rgba(0,0,0,0.2); max-width: 500px; width: 90%; max-height: 85vh; overflow-y: auto; animation: modalIn .25s ease-out; }
          @keyframes modalIn { from { opacity: 0; transform: scale(.9) translateY(10px); } to { opacity: 1; transform: scale(1) translateY(0); } }
          .modal-icon { font-size: 48px; margin-bottom: 10px; }
          .modal-title { font-size: 18px; font-weight: 700; color: #1a202c; margin-bottom: 6px; }
          .modal-message { font-size: 14px; color: #4a5568; margin-bottom: 4px; line-height: 1.5; }
          .modal-detail { font-size: 12px; color: #a0aec0; margin-bottom: 14px; }
          .modal-conn-badge { display: inline-flex; align-items: center; gap: 6px; padding: 6px 14px; border-radius: 12px; font-size: 12px; font-weight: 700; margin: 6px 0 12px; }
          .modal-conn-badge.online { background: #d4edda; color: #155724; }
          .modal-conn-badge.offline { background: #f8d7da; color: #721c24; }
          .modal-conn-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
          .modal-conn-dot.online { background: #28a745; }
          .modal-conn-dot.offline { background: #dc3545; }
          .modal-results { text-align: left; margin: 10px 0; }
          .modal-result-item { border-radius: 8px; margin-bottom: 8px; overflow: hidden; border: 1px solid #e2e8f0; }
          .modal-result-header { padding: 8px 12px; display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
          .modal-result-header.success { background: #d4edda; color: #155724; }
          .modal-result-header.failed { background: #f8d7da; color: #721c24; }
          .modal-result-body { padding: 10px 12px; }
          .modal-changes-list { list-style: none; padding: 0; }
          .modal-changes-list li { padding: 4px 0; font-size: 12px; color: #495057; border-bottom: 1px solid #f1f3f5; display: flex; align-items: flex-start; gap: 6px; }
          .modal-changes-list li:last-child { border-bottom: none; }
          .modal-changes-list li .check { color: #28a745; font-weight: 600; flex-shrink: 0; }
          .modal-error-msg { color: #721c24; font-size: 12px; }
          .modal-btn { background: #6366f1; color: white; padding: 10px 28px; border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600; transition: background .15s; }
          .modal-btn:hover { background: #4f46e5; }
          .modal-btn-secondary { background: #e2e8f0; color: #4a5568; margin-right: 8px; }
          .modal-btn-secondary:hover { background: #cbd5e0; }
          .history-section { margin-top: 28px; border-top: 1px solid #e2e8f0; padding-top: 20px; }
          .history-title { font-size: 14px; font-weight: 600; color: #495057; margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between; }
          .history-clear { font-size: 11px; color: #dc3545; cursor: pointer; background: none; border: 1px solid #dc3545; padding: 3px 8px; border-radius: 4px; }
          .history-clear:hover { background: #dc3545; color: #fff; }
          .history-list { max-height: 360px; overflow-y: auto; }
          .history-item { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; margin-bottom: 8px; cursor: pointer; }
          .history-item:hover { border-color: #6366f1; }
          .history-item .h-time { font-size: 11px; color: #adb5bd; margin-bottom: 4px; }
          .history-item .h-summary { font-size: 12px; color: #495057; margin-bottom: 4px; }
          .history-item .h-ips { font-size: 11px; color: #6c757d; }
          .history-item .h-ips span { display: inline-block; background: #f1f3f5; padding: 1px 6px; border-radius: 3px; margin: 2px; font-size: 11px; }
          .history-empty { text-align: center; padding: 24px; color: #adb5bd; font-size: 12px; }
          @media (max-width: 480px) {
            .ip-input { flex: 1 1 100%; font-size: 16px; }
            .form-row-inline { flex-direction: column; gap: 14px; }
            .action-row { flex-direction: column; }
            .btn-save, .btn-unsaved { width: 100%; justify-content: center; }
          }
        </style>
      </head>
      <body>
        <div class="container">
          <a href="/" class="btn-back">&larr; Back</a>
          <h2>Network Configuration <span class="unsaved-badge" id="unsaved-badge">Unsaved changes</span></h2>
          <div class="nav-bar" style="display:flex;gap:0;margin-bottom:18px;background:#fff;border-radius:10px;overflow:hidden;border:1px solid #e2e8f0;">
            <a href="/network-config" style="flex:1;padding:12px 16px;text-align:center;text-decoration:none;font-size:13px;font-weight:600;color:#6366f1;border-bottom:3px solid #6366f1;background:#f5f3ff;">Network Config</a>
            <a href="/port-forward" style="flex:1;padding:12px 16px;text-align:center;text-decoration:none;font-size:13px;font-weight:600;color:#718096;border-bottom:3px solid transparent;transition:all .15s;">Port Forward</a>
          </div>
          <div class="ip-section">
            <div class="section-title">Target Device</div>
            <div id="ip-inputs">
              <input type="text" name="ip_list" id="target_ip" placeholder="192.168.X.X" class="ip-input" value="" required>
            </div>
            <button type="button" class="btn-read-current" id="btn-read-current" onclick="handleReadCurrent()">
              <span class="spinner"></span>
              <span class="btn-text">Read Current Network</span>
            </button>
          </div>
          <div class="config-card">
            <div class="config-card-header">
              <span class="icon"></span>
              <span class="title">WAN Interface Configuration</span>
            </div>
            <div class="config-card-body">
              <div class="form-row">
                <label class="form-label">Protocol</label>
                <div class="proto-toggle">
                  <input type="radio" id="proto_dhcp" name="wan_proto" value="dhcp" checked onchange="onProtoChange(); onFieldChange();">
                  <label for="proto_dhcp">DHCP</label>
                  <input type="radio" id="proto_static" name="wan_proto" value="static" onchange="onProtoChange(); onFieldChange();">
                  <label for="proto_static">Static IP</label>
                </div>
                <div class="current-val" id="current-proto"></div>
              </div>
              <div id="static-fields">
                <div class="form-row-inline">
                  <div class="form-row">
                    <label class="form-label">New IP Address</label>
                    <input type="text" class="form-input" id="wan_ipaddr" name="wan_ipaddr" placeholder="${DEFAULT_NEW_IP}" value="${DEFAULT_NEW_IP}" oninput="onFieldChange();">
                    <div class="current-val" id="current-ipaddr"></div>
                  </div>
                  <div class="form-row">
                    <label class="form-label">Subnet Mask</label>
                    <input type="text" class="form-input" id="wan_netmask" name="wan_netmask" placeholder="255.255.255.0" oninput="onFieldChange();">
                    <div class="current-val" id="current-netmask"></div>
                  </div>
                </div>
                <div class="form-row">
                  <label class="form-label">Gateway</label>
                  <input type="text" class="form-input" id="wan_gateway" name="wan_gateway" placeholder="192.168.100.1" oninput="onFieldChange();">
                  <div class="current-val" id="current-gateway"></div>
                </div>
                <div class="form-row">
                  <label class="form-label">DNS Servers</label>
                  <div class="dns-list" id="dns-list">
                    <div class="dns-row">
                      <input type="text" class="form-input dns-input" name="wan_dns" placeholder="8.8.8.8" oninput="onFieldChange();">
                      <button type="button" class="btn-dns-add" onclick="addDnsInput()">+</button>
                    </div>
                  </div>
                  <div class="form-hint">Add multiple DNS servers. Each will be set as a separate uci entry.</div>
                  <div class="current-val" id="current-dns"></div>
                </div>
              </div>
            </div>
          </div>
          <div class="action-row">
            <button type="button" class="btn-save" id="btn-save" onclick="handleSave()" disabled>
              <span class="spinner"></span>
              <span class="btn-text">Save</span>
            </button>
            <button type="button" class="btn-unsaved" id="btn-unsaved" onclick="handleUnsaved()" disabled>
              <span class="btn-text">Unsaved</span>
            </button>
          </div>
        </div>
        <div id="loading-overlay" class="loading-overlay">
          <div class="loading-box">
            <div class="loading-spinner"></div>
            <div class="loading-text" id="loading-text">Saving configuration...</div>
            <div class="loading-subtext" id="loading-subtext">Please wait</div>
          </div>
        </div>
        <div id="toast" class="toast"></div>
        <div id="success-modal" class="modal-overlay">
          <div class="modal-box">
            <div class="modal-icon" id="modal-icon"></div>
            <div class="modal-title" id="modal-title">Configuration Saved</div>
            <div class="modal-message" id="modal-message">Network configuration has been applied.</div>
            <div id="modal-conn-badge" class="modal-conn-badge" style="display:none;">
              <span class="modal-conn-dot" id="modal-conn-dot"></span>
              <span id="modal-conn-text"></span>
            </div>
            <div class="modal-detail" id="modal-detail"></div>
            <div class="modal-results" id="modal-results"></div>
            <div style="margin-top:16px;">
              <button class="modal-btn modal-btn-secondary" onclick="closeModalAndStay()">Back to Editor</button>
              <button class="modal-btn" onclick="closeModalAndRefresh()">Done</button>
            </div>
          </div>
        </div>
        <div class="history-section">
          <div class="history-title">
            <span>History</span>
            <button class="history-clear" onclick="clearHistory()">Clear all</button>
          </div>
          <div id="history-list" class="history-list"></div>
        </div>
        <script>
          var hasChanges = false;
          var currentValues = {};
          function onFieldChange() {
            hasChanges = true;
            document.getElementById("btn-save").disabled = false;
            document.getElementById("btn-unsaved").disabled = false;
            document.getElementById("unsaved-badge").classList.add("show");
          }
          function onProtoChange() {
            var isStatic = document.getElementById("proto_static").checked;
            document.getElementById("static-fields").style.display = isStatic ? "block" : "none";
          }
          function handleReadCurrent() {
            var ipInputs = document.querySelectorAll('input[name="ip_list"]');
            var ips = [];
            for (var i = 0; i < ipInputs.length; i++) { if (ipInputs[i].value.trim()) ips.push(ipInputs[i].value.trim()); }
            if (ips.length === 0) { showToast("Please enter an IP address first.", "error"); return; }
            var btn = document.getElementById("btn-read-current");
            btn.classList.add("loading");
            btn.disabled = true;
            btn.querySelector(".btn-text").textContent = "Reading...";
            var ip = ips[0];
            showToast("Reading network config from " + ip + "...", "info");
            fetch("/api/network-config/read/" + ip)
              .then(function(r) { return r.json(); })
              .then(function(data) {
                btn.classList.remove("loading");
                btn.disabled = false;
                btn.querySelector(".btn-text").innerHTML = "Read Current Network";
                if (data.ok && data.wan && data.wan.parsed) {
                  populateFromDevice(data.wan.parsed);
                  showToast("Loaded current network config from " + ip, "success");
                } else {
                  showToast("Could not read config from " + ip + (data.error ? ": " + data.error : ""), "error");
                }
              })
              .catch(function(err) {
                btn.classList.remove("loading");
                btn.disabled = false;
                btn.querySelector(".btn-text").innerHTML = "Read Current Network";
                showToast("Failed to read from " + ip, "error");
              });
          }
          function addDnsInput() {
            var list = document.getElementById("dns-list");
            var row = document.createElement("div");
            row.className = "dns-row";
            row.innerHTML = '<input type="text" class="form-input dns-input" name="wan_dns" placeholder="1.1.1.1" oninput="onFieldChange();"><button type="button" class="btn-dns-remove" onclick="removeDnsInput(this)">-</button>';
            list.appendChild(row);
            onFieldChange();
          }
          function removeDnsInput(btn) {
            btn.parentElement.remove();
            onFieldChange();
          }
          function showToast(msg, type) {
            var t = document.getElementById("toast");
            t.textContent = msg;
            t.className = "toast " + type + " show";
            setTimeout(function() { t.className = "toast " + type; }, 3000);
          }
          function handleSave() {
            var ipInputs = document.querySelectorAll('input[name="ip_list"]');
            var ips = [];
            for (var i = 0; i < ipInputs.length; i++) { if (ipInputs[i].value.trim()) ips.push(ipInputs[i].value.trim()); }
            if (ips.length === 0) { showToast("Please enter an IP address.", "error"); return; }
            var proto = document.querySelector('input[name="wan_proto"]:checked').value;
            var ipaddr = document.getElementById("wan_ipaddr").value.trim();
            var netmask = document.getElementById("wan_netmask").value.trim();
            var gateway = document.getElementById("wan_gateway").value.trim();
            var dnsInputs = document.querySelectorAll('input[name="wan_dns"]');
            var dnsList = [];
            for (var d = 0; d < dnsInputs.length; d++) {
              var dv = dnsInputs[d].value.trim();
              if (dv) dnsList.push(dv);
            }
            if (!confirm("Save network configuration to " + ips.length + " device(s)?")) return;
            saveHistory(ips, proto, ipaddr, gateway, dnsList);
            var btn = document.getElementById("btn-save");
            btn.classList.add("loading");
            btn.disabled = true;
            btn.querySelector(".btn-text").textContent = "Saving...";
            document.getElementById("loading-overlay").classList.add("active");
            document.getElementById("loading-text").textContent = "Saving to " + ips.length + " device(s)...";
            document.getElementById("loading-subtext").textContent = "This may take a while";
            fetch("/network-config/submit", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                ip_list: ips,
                wan_proto: proto,
                wan_ipaddr: ipaddr,
                wan_netmask: netmask,
                wan_gateway: gateway,
                wan_dns: dnsList
              })
            })
            .then(function(r) { return r.json(); })
            .then(function(data) {
              btn.classList.remove("loading");
              btn.disabled = false;
              document.getElementById("loading-overlay").classList.remove("active");
              if (data.results) {
                showNetworkModal(data);
                if (data.ok) {
                  hasChanges = false;
                  document.getElementById("btn-save").disabled = true;
                  document.getElementById("btn-unsaved").disabled = true;
                  document.getElementById("unsaved-badge").classList.remove("show");
                }
              } else {
                showToast("Failed: " + (data.error || "Unknown error"), "error");
              }
            })
            .catch(function(err) {
              btn.classList.remove("loading");
              btn.disabled = false;
              document.getElementById("loading-overlay").classList.remove("active");
              showToast("Failed to save network config.", "error");
            });
          }
          function showNetworkModal(data) {
            var modal = document.getElementById("success-modal");
            var results = data.results || [];
            var wanIpaddr = data.wanIpaddr || "";
            var allOk = results.length > 0 && results.every(function(r) { return r.ok; });
            var anyOk = results.some(function(r) { return r.ok; });
            var anyOnline = results.some(function(r) { return r.connectivity === "online"; });
            var anyOffline = results.some(function(r) { return r.connectivity === "offline"; });
            var icon = document.getElementById("modal-icon");
            var title = document.getElementById("modal-title");
            var msg = document.getElementById("modal-message");
            var detail = document.getElementById("modal-detail");
            if (allOk) {
              if (anyOnline) {
                title.textContent = "Configuration Saved";
                msg.textContent = "Network configuration applied and new IP is online.";
              } else if (anyOffline) {
                title.textContent = "Configuration Saved";
                msg.textContent = "Network configuration applied. New IP may take a moment to come online.";
              } else {
                title.textContent = "Configuration Saved";
                msg.textContent = "Network configuration has been applied.";
              }
            } else if (anyOk) {
              title.textContent = "Partially Saved";
              msg.textContent = "Some devices were configured successfully. Check details below.";
            } else {
              title.textContent = "Configuration Failed";
              msg.textContent = "Failed to apply network configuration. Check details below.";
            }
            var connBadge = document.getElementById("modal-conn-badge");
            var connDot = document.getElementById("modal-conn-dot");
            var connText = document.getElementById("modal-conn-text");
            if (anyOnline || anyOffline) {
              connBadge.style.display = "inline-flex";
              if (anyOnline) {
                connBadge.className = "modal-conn-badge online";
                connDot.className = "modal-conn-dot online";
                var attemptInfo = "";
                var firstWithAttempts = results.find(function(r) { return r.connectivityAttempts; });
                if (firstWithAttempts) attemptInfo = " (detected at attempt " + firstWithAttempts.connectivityAttempts + "/36)";
                connText.textContent = "New WAN IP " + wanIpaddr + " — ONLINE" + attemptInfo;
              } else {
                connBadge.className = "modal-conn-badge offline";
                connDot.className = "modal-conn-dot offline";
                connText.textContent = "New WAN IP " + wanIpaddr + " — OFFLINE (may need more time)";
              }
            } else {
              connBadge.style.display = "none";
            }
            detail.textContent = "Target devices: " + (data.ips || []).join(", ");
            var resultsContainer = document.getElementById("modal-results");
            resultsContainer.innerHTML = results.map(function(r) {
              var headerClass = r.ok ? "success" : "failed";
              var statusText = r.ok ? "OK" : "Failed";
              var changesHtml = "";
              if (r.changes && r.changes.length > 0) {
                changesHtml = '<ul class="modal-changes-list">' +
                  r.changes.map(function(c) { return '<li><span>+</span><span>' + c + '</span></li>'; }).join("") +
                  '</ul>';
              }
              var connHtml = "";
              if (r.connectivity === "online") {
                connHtml = '<div style="font-size:11px;color:#155724;margin-top:4px;">Connectivity: ONLINE</div>';
              } else if (r.connectivity === "offline") {
                connHtml = '<div style="font-size:11px;color:#856404;margin-top:4px;">Connectivity: OFFLINE — device may need more time</div>';
              }
              var errorHtml = r.error ? '<div class="modal-error-msg">Error: ' + r.error + '</div>' : '';
              return '<div class="modal-result-item">' +
                '<div class="modal-result-header ' + headerClass + '">' +
                  '<span>' + r.ip + '</span>' +
                  '<span style="margin-left:auto;font-size:11px;opacity:0.7;">' + statusText + '</span>' +
                '</div>' +
                '<div class="modal-result-body">' +
                  changesHtml +
                  connHtml +
                  errorHtml +
                '</div>' +
                '</div>';
            }).join("");
            modal.classList.add("active");
          }
          function closeModalAndStay() {
            document.getElementById("success-modal").classList.remove("active");
          }
          function closeModalAndRefresh() {
            document.getElementById("success-modal").classList.remove("active");
            window.location.href = "/network-config";
          }
          function handleUnsaved() {
            if (!confirm("Discard changes and reload current values from device?")) return;
            var ipInputs = document.querySelectorAll('input[name="ip_list"]');
            var ips = [];
            for (var i = 0; i < ipInputs.length; i++) { if (ipInputs[i].value.trim()) ips.push(ipInputs[i].value.trim()); }
            if (ips.length === 0) { resetForm(); return; }
            var ip = ips[0];
            showToast("Reading config from " + ip + "...", "info");
            fetch("/api/network-config/read/" + ip)
              .then(function(r) { return r.json(); })
              .then(function(data) {
                if (data.ok && data.wan && data.wan.parsed) {
                  populateFromDevice(data.wan.parsed);
                  showToast("Loaded current values from " + ip, "success");
                } else {
                  showToast("Could not read config from " + ip, "error");
                }
              })
              .catch(function() {
                showToast("Failed to read from " + ip, "error");
              });
          }
          function resetForm() {
            document.getElementById("proto_dhcp").checked = true;
            document.getElementById("wan_ipaddr").value = "";
            document.getElementById("wan_netmask").value = "";
            document.getElementById("wan_gateway").value = "";
            document.getElementById("dns-list").innerHTML = '<div class="dns-row"><input type="text" class="form-input dns-input" name="wan_dns" placeholder="8.8.8.8" oninput="onFieldChange();"><button type="button" class="btn-dns-add" onclick="addDnsInput()">+</button></div>';
            onProtoChange();
            hasChanges = false;
            document.getElementById("btn-save").disabled = true;
            document.getElementById("btn-unsaved").disabled = true;
            document.getElementById("unsaved-badge").classList.remove("show");
            document.getElementById("current-proto").textContent = "";
            document.getElementById("current-ipaddr").textContent = "";
            document.getElementById("current-netmask").textContent = "";
            document.getElementById("current-gateway").textContent = "";
            document.getElementById("current-dns").textContent = "";
          }
          function populateFromDevice(parsed) {
            var proto = parsed["network.wan.proto"] || "dhcp";
            if (proto === "static") {
              document.getElementById("proto_static").checked = true;
            } else {
              document.getElementById("proto_dhcp").checked = true;
            }
            document.getElementById("current-proto").textContent = "Current: " + proto;
            onProtoChange();
            var ipaddr = parsed["network.wan.ipaddr"] || "";
            document.getElementById("wan_ipaddr").value = ipaddr;
            document.getElementById("current-ipaddr").textContent = ipaddr ? "Current: " + ipaddr : "";
            var netmask = parsed["network.wan.netmask"] || "";
            document.getElementById("wan_netmask").value = netmask;
            document.getElementById("current-netmask").textContent = netmask ? "Current: " + netmask : "";
            var gateway = parsed["network.wan.gateway"] || "";
            document.getElementById("wan_gateway").value = gateway;
            document.getElementById("current-gateway").textContent = gateway ? "Current: " + gateway : "";
            var dnsList = [];
            Object.keys(parsed).forEach(function(k) {
              if (k.startsWith("network.wan.dns")) {
                dnsList.push(parsed[k]);
              }
            });
            var dnsContainer = document.getElementById("dns-list");
            dnsContainer.innerHTML = "";
            if (dnsList.length === 0) {
              dnsContainer.innerHTML = '<div class="dns-row"><input type="text" class="form-input dns-input" name="wan_dns" placeholder="8.8.8.8" oninput="onFieldChange();"><button type="button" class="btn-dns-add" onclick="addDnsInput()">+</button></div>';
            } else {
              for (var i = 0; i < dnsList.length; i++) {
                var row = document.createElement("div");
                row.className = "dns-row";
                if (i === dnsList.length - 1) {
                  row.innerHTML = '<input type="text" class="form-input dns-input" name="wan_dns" value="' + dnsList[i] + '" placeholder="8.8.8.8" oninput="onFieldChange();"><button type="button" class="btn-dns-add" onclick="addDnsInput()">+</button>';
                } else {
                  row.innerHTML = '<input type="text" class="form-input dns-input" name="wan_dns" value="' + dnsList[i] + '" placeholder="8.8.8.8" oninput="onFieldChange();"><button type="button" class="btn-dns-remove" onclick="removeDnsInput(this)">-</button>';
                }
                dnsContainer.appendChild(row);
              }
            }
            document.getElementById("current-dns").textContent = dnsList.length > 0 ? "Current: " + dnsList.join(", ") : "";
            hasChanges = false;
            document.getElementById("btn-save").disabled = true;
            document.getElementById("btn-unsaved").disabled = true;
            document.getElementById("unsaved-badge").classList.remove("show");
          }
          var HISTORY_KEY = "network_config_history";
          var MAX_HISTORY = 20;
          function saveHistory(ips, proto, ipaddr, gateway, dnsList) {
            try {
              var history = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
              var summary = proto === "static" ? "Static: " + (ipaddr || "-") : "DHCP";
              history.unshift({ time: Date.now(), ips: ips, summary: summary, proto: proto, ipaddr: ipaddr, gateway: gateway, dnsList: dnsList });
              if (history.length > MAX_HISTORY) history = history.slice(0, MAX_HISTORY);
              localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
            } catch(e) {}
          }
          function loadHistory() {
            try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]"); } catch(e) { return []; }
          }
          function renderHistory() {
            var list = document.getElementById("history-list");
            var history = loadHistory();
            if (history.length === 0) { list.innerHTML = '<div class="history-empty">No history yet.</div>'; return; }
            list.innerHTML = history.map(function(entry, idx) {
              var d = new Date(entry.time);
              var dateStr = d.toLocaleDateString("th-TH", { year: "numeric", month: "short", day: "numeric" });
              var timeStr = d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
              var ipsHtml = entry.ips.map(function(ip) { return "<span>" + ip + "</span>"; }).join("");
              return '<div class="history-item" onclick="fillFromHistory(' + idx + ')">' +
                '<div class="h-time">' + dateStr + ' ' + timeStr + '</div>' +
                '<div class="h-summary">' + entry.summary + '</div>' +
                '<div class="h-ips">' + ipsHtml + '</div>' +
                '</div>';
            }).join("");
          }
          function fillFromHistory(idx) {
            var history = loadHistory();
            var entry = history[idx];
            if (!entry) return;
            var container = document.getElementById("ip-inputs");
            var ip = entry.ips && entry.ips.length > 0 ? entry.ips[0] : "";
            container.innerHTML = '<input type="text" name="ip_list" placeholder="192.168.x.x" class="ip-input" value="' + ip + '" required>';
            if (entry.proto === "static") {
              document.getElementById("proto_static").checked = true;
            } else {
              document.getElementById("proto_dhcp").checked = true;
            }
            onProtoChange();
            if (entry.ipaddr) document.getElementById("wan_ipaddr").value = entry.ipaddr;
            if (entry.gateway) document.getElementById("wan_gateway").value = entry.gateway;
            if (entry.dnsList && entry.dnsList.length > 0) {
              var dnsContainer = document.getElementById("dns-list");
              dnsContainer.innerHTML = "";
              for (var j = 0; j < entry.dnsList.length; j++) {
                var row = document.createElement("div");
                row.className = "dns-row";
                if (j === entry.dnsList.length - 1) {
                  row.innerHTML = '<input type="text" class="form-input dns-input" name="wan_dns" value="' + entry.dnsList[j] + '" oninput="onFieldChange();"><button type="button" class="btn-dns-add" onclick="addDnsInput()">+</button>';
                } else {
                  row.innerHTML = '<input type="text" class="form-input dns-input" name="wan_dns" value="' + entry.dnsList[j] + '" oninput="onFieldChange();"><button type="button" class="btn-dns-remove" onclick="removeDnsInput(this)">-</button>';
                }
                dnsContainer.appendChild(row);
              }
            }
            hasChanges = false;
            document.getElementById("btn-save").disabled = true;
            document.getElementById("btn-unsaved").disabled = true;
            document.getElementById("unsaved-badge").classList.remove("show");
            window.scrollTo({ top: 0, behavior: "smooth" });
          }
          function clearHistory() {
            if (!confirm("Clear history?")) return;
            localStorage.removeItem(HISTORY_KEY);
            renderHistory();
          }
          onProtoChange();
          renderHistory();
        </script>
      </body>
      </html>
    `);
  });

  // ═══════════════════════════════════════════════════════════════
  //  SUBMIT: Apply WAN configuration (JSON API)
  // ═══════════════════════════════════════════════════════════════
  app.post("/network-config/submit", async function(req, res) {
    var rawTarget = req.body.ip_list;
    var targetIps = [].concat(rawTarget || []).map(function(ip) { return ip.trim(); }).filter(Boolean);
    if (targetIps.length === 0) targetIps = [DEFAULT_TARGET_IP];
    var wanProto   = (req.body.wan_proto || "static").trim();
    var wanIpaddr  = (req.body.wan_ipaddr || DEFAULT_NEW_IP).trim();
    var wanNetmask = (req.body.wan_netmask || "255.255.255.0").trim();
    var wanGateway = (req.body.wan_gateway || "").trim();
    var rawDns = req.body.wan_dns;
    var wanDnsList = [].concat(rawDns || []).map(function(s) { return s.trim(); }).filter(Boolean);
    var results = [];
    try {
      for (var i = 0; i < targetIps.length; i++) {
        var targetIp = targetIps[i];
        var result = { ip: targetIp, oldIp: targetIp, newIp: wanIpaddr, ok: false, error: null, changes: [], checkIp: wanIpaddr };
        try {
          var beforeWan = await readWanConfig(targetIp);
          var beforeParsed = beforeWan.parsed || {};
          var uciCommands = [];
          var oldProto = beforeParsed["network.wan.proto"] || "dhcp";
          uciCommands.push("uci set network.wan.proto='" + wanProto + "'");
          if (wanProto !== oldProto) result.changes.push("Protocol: " + oldProto + " → " + wanProto);
          var oldIp = beforeParsed["network.wan.ipaddr"] || "";
          uciCommands.push("uci set network.wan.ipaddr='" + wanIpaddr + "'");
          if (wanIpaddr !== oldIp) result.changes.push("IP: " + (oldIp || "(empty)") + " → " + wanIpaddr);
          var oldMask = beforeParsed["network.wan.netmask"] || "";
          uciCommands.push("uci set network.wan.netmask='" + wanNetmask + "'");
          if (wanNetmask !== oldMask) result.changes.push("Netmask: " + (oldMask || "(empty)") + " → " + wanNetmask);
          var oldGw = beforeParsed["network.wan.gateway"] || "";
          uciCommands.push("uci set network.wan.gateway='" + wanGateway + "'");
          if (wanGateway !== oldGw) result.changes.push("Gateway: " + (oldGw || "(empty)") + " → " + wanGateway);
          var oldDnsEntries = [];
          Object.keys(beforeParsed).forEach(function(k) { if (k.startsWith("network.wan.dns")) oldDnsEntries.push(k); });
          oldDnsEntries.forEach(function(k) { uciCommands.push("uci delete " + k); });
          wanDnsList.forEach(function(dns) { uciCommands.push("uci add_list network.wan.dns='" + dns + "'"); });
          var oldDnsVals = oldDnsEntries.map(function(k) { return beforeParsed[k]; }).join(", ");
          if (wanDnsList.length > 0 || oldDnsEntries.length > 0) {
            result.changes.push("DNS: " + (oldDnsVals || "(empty)") + " → " + (wanDnsList.join(", ") || "(empty)"));
          }
          uciCommands.push("uci commit network");
          var fullCmd = uciCommands.join(" && ");
          await sshExec(targetIp, fullCmd, 60000);
          try {
            await sshExec(targetIp, "/etc/init.d/network restart", 60000);
          } catch (restartErr) {
            var restartMsg = (restartErr && restartErr.message) ? restartErr.message : "";
            if (restartMsg.includes("ECONNRESET") || restartMsg.includes("ECONNABORTED") ||
                restartMsg.includes("Socket") || restartMsg.includes("closed") ||
                restartMsg.includes("TIMEOUT") || restartMsg.includes("Timeout")) {
              console.log("[network-config] " + targetIp + " — connection dropped during restart (expected)");
            } else {
              throw restartErr;
            }
          }
          result.ok = true;
        } catch (err) {
          result.ok = false;
          result.error = getFriendlyError(err);
        }
        results.push(result);
      }
      var sharedConnectivity = null;
      if (wanIpaddr) {
        await new Promise(function(r) { setTimeout(r, 15000); });
        var reachable = false;
        var connectedAttempt = 0;
        for (var attempt = 0; attempt < 36; attempt++) {
          if (attempt > 0) await new Promise(function(r) { setTimeout(r, 5000); });
          console.log("[network-config] Connectivity check attempt", attempt + 1, "/ 36 for", wanIpaddr);
          reachable = await checkConnectivity(wanIpaddr, 20000);
          if (reachable) { connectedAttempt = attempt + 1; break; }
        }
        sharedConnectivity = {
          checkIp: wanIpaddr,
          connectivityAttempts: connectedAttempt || 36,
          online: reachable
        };
        if (reachable) {
          console.log("[network-config]  " + wanIpaddr + " is ONLINE (attempt " + connectedAttempt + "/36)");
        } else {
          console.log("[network-config]  " + wanIpaddr + " is OFFLINE after 36 attempts (~3 min)");
        }
      }
      results.forEach(function(r) {
        if (sharedConnectivity) {
          r.connectivity = sharedConnectivity.online ? "online" : "offline";
          r.connectivityAttempts = sharedConnectivity.connectivityAttempts;
        } else {
          r.connectivity = "unchecked";
        }
        if (r.ok && sharedConnectivity) {
          if (sharedConnectivity.online) {
            r.changes.push("Connectivity: new IP " + wanIpaddr + " is ONLINE (attempt " + sharedConnectivity.connectivityAttempts + "/36)");
          } else {
            r.changes.push("Connectivity: new IP " + wanIpaddr + " is OFFLINE after 36 attempts (~3 min) — device may need more time");
          }
        }
      });
      var successIps = results.filter(function(r) { return r.ok; }).map(function(r) { return r.oldIp; });
      if (successIps.length > 0) {
        try {
          var existing = [];
          var ipsPath = path.join(path.dirname(process.execPath || __dirname), "ips.json");
          if (fs.existsSync(ipsPath)) existing = JSON.parse(fs.readFileSync(ipsPath, "utf8")) || [];
          var merged = existing.concat(successIps.filter(function(ip) { return existing.indexOf(ip) === -1; }));
          fs.writeFileSync(ipsPath, JSON.stringify(merged, null, 2), "utf8");
        } catch (e) {
          console.error("[ips.json] write error:", e.message);
        }
      }
      var anyOk = results.some(function(r) { return r.ok; });
      res.json({ ok: anyOk, allOk: results.length > 0 && results.every(function(r) { return r.ok; }), ips: targetIps, wanIpaddr: wanIpaddr, results: results });
    } catch (err) {
      res.json({ ok: false, allOk: false, error: getFriendlyError(err) });
    }
  });

  // ═══════════════════════════════════════════════════════════════
  //  STATUS PAGE
  // ═══════════════════════════════════════════════════════════════
  app.get("/network-config/status", function(req, res) {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    var payload = {};
    try { payload = JSON.parse(Buffer.from(req.query.data, "base64").toString("utf8")); } catch (e) { return res.redirect("/network-config"); }
    var ips = payload.ips || [];
    var wanIpaddr = payload.wanIpaddr || "";
    var results = payload.results || [];
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Network Config Results</title>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 24px 16px; background: #f4f4f9; }
          .container { max-width: 700px; margin: 0 auto; }
          h3 { color: #1a202c; font-size: 16px; margin: 0; }
          .result-item { margin-bottom: 12px; border-radius: 8px; overflow: hidden; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,0.06); }
          .result-header { padding: 10px 14px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
          .result-header.success { background: #d4edda; }
          .result-header.failed { background: #f8d7da; }
          .result-header .ip { font-weight: 600; font-size: 13px; }
          .result-header.success .ip { color: #155724; }
          .result-header.failed .ip { color: #721c24; }
          .result-header .badge { font-size: 11px; opacity: 0.7; margin-left: auto; }
          .result-body { padding: 12px 14px; }
          .result-body .error-msg { color: #721c24; font-size: 13px; line-height: 1.5; }
          .changes-list { list-style: none; padding: 0; }
          .changes-list li { padding: 6px 0; font-size: 12px; color: #495057; border-bottom: 1px solid #f1f3f5; display: flex; align-items: flex-start; gap: 6px; }
          .changes-list li:last-child { border-bottom: none; }
          .changes-list li .check { color: #28a745; font-weight: 600; flex-shrink: 0; }
          .btn-back { padding: 10px 18px; cursor: pointer; background: #6c757d; color: white; border: none; border-radius: 6px; font-size: 13px; margin-top: 16px; width: 100%; }
          .btn-back:hover { background: #5a6268; }
          .connectivity-badge { display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 12px; font-size: 11px; font-weight: 700; margin-left: 8px; }
          .connectivity-badge.online { background: #d4edda; color: #155724; }
          .connectivity-badge.offline { background: #f8d7da; color: #721c24; }
          .connectivity-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
          .connectivity-dot.online { background: #28a745; }
          .connectivity-dot.offline { background: #dc3545; }
          .new-ip-label { font-size: 11px; color: #6366f1; font-weight: 600; margin-left: 6px; }
          .summary-bar { margin-bottom: 14px; border-radius: 8px; padding: 12px 14px; display: flex; align-items: center; gap: 12px; }
          .summary-bar.online { background: #d4edda; border: 1px solid #c3e6cb; }
          .summary-bar.offline { background: #f8d7da; border: 1px solid #f5c6cb; }
          .summary-bar .sum-icon { font-size: 28px; flex-shrink: 0; }
          .summary-bar .sum-info { flex: 1; }
          .summary-bar .sum-label { font-size: 13px; font-weight: 700; }
          .summary-bar.online .sum-label { color: #155724; }
          .summary-bar.offline .sum-label { color: #721c24; }
          .summary-bar .sum-detail { font-size: 12px; color: #495057; margin-top: 2px; }
          .summary-bar .sum-ip { font-family: monospace; font-weight: 700; }
          .target-info { font-size: 11px; color: #6c757d; margin-bottom: 12px; }
          .target-info span { font-family: monospace; font-weight: 600; color: #495057; }
          .conn-status-box { margin-top: 10px; padding: 10px 14px; border-radius: 8px; display: flex; align-items: center; gap: 10px; }
          .conn-status-box.online { background: #d4edda; border: 1px solid #c3e6cb; }
          .conn-status-box.offline { background: #f8d7da; border: 1px solid #f5c6cb; }
          .conn-status-box.unchecked { background: #e2e3e5; border: 1px solid #d6d8db; }
          .conn-status-box .conn-icon { font-size: 22px; flex-shrink: 0; }
          .conn-status-box .conn-info { flex: 1; }
          .conn-status-box .conn-label { font-size: 12px; font-weight: 700; }
          .conn-status-box.online .conn-label { color: #155724; }
          .conn-status-box.offline .conn-label { color: #721c24; }
          .conn-status-box.unchecked .conn-label { color: #383d41; }
          .conn-status-box .conn-detail { font-size: 11px; color: #495057; margin-top: 2px; }
          .conn-status-box .conn-ip { font-family: monospace; font-weight: 600; }
          @media (max-width: 480px) {
            .result-header { flex-wrap: wrap; gap: 4px; }
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;flex-wrap:wrap;gap:8px;">
            <h3>Network Configuration Results</h3>
          </div>
          <div class="target-info">
            Target device: <span id="target-ips"></span>
          </div>
          <div id="summary-bar" class="summary-bar" style="display:none;">
            <span class="sum-icon" id="summary-icon"></span>
            <div class="sum-info">
              <div class="sum-label" id="summary-label"></div>
              <div class="sum-detail" id="summary-detail"></div>
            </div>
          </div>
          <button onclick="window.location.href='/network-config'" class="btn-back">&larr; Back</button>
        </div>
        <script>
          var initialData = ${JSON.stringify({ ips: ips, wanIpaddr: wanIpaddr, results: results })};
          var targetIps = initialData.ips || [];
          document.getElementById("target-ips").textContent = targetIps.join(", ");
          var anyOnline  = initialData.results.some(function(r) { return r.connectivity === "online"; });
          var anyOffline = initialData.results.some(function(r) { return r.connectivity === "offline"; });
          var firstWithAttempts = initialData.results.find(function(r) { return r.connectivityAttempts; });
          var attemptsInfo = (firstWithAttempts && firstWithAttempts.connectivityAttempts)
            ? ' (attempt ' + firstWithAttempts.connectivityAttempts + '/36)' : '';
          var summaryBar = document.getElementById("summary-bar");
          if (initialData.wanIpaddr) {
            summaryBar.style.display = "flex";
            if (anyOnline) {
              summaryBar.className = "summary-bar online";
              document.getElementById("summary-icon").textContent = "OK";
              document.getElementById("summary-label").textContent = "New WAN IP is ONLINE" + attemptsInfo;
              document.getElementById("summary-detail").innerHTML = "Successfully connected to <span class='sum-ip'>" + initialData.wanIpaddr + "</span>";
            } else if (anyOffline) {
              summaryBar.className = "summary-bar offline";
              document.getElementById("summary-icon").textContent = "FAIL";
              document.getElementById("summary-label").textContent = "New WAN IP is OFFLINE" + attemptsInfo;
              document.getElementById("summary-detail").innerHTML = "Cannot reach <span class='sum-ip'>" + initialData.wanIpaddr + "</span> — device may need more time";
            } else {
              summaryBar.className = "summary-bar offline";
              document.getElementById("summary-icon").textContent = "...";
              document.getElementById("summary-label").textContent = "Connectivity not verified";
              document.getElementById("summary-detail").innerHTML = "No connectivity check was performed for <span class='sum-ip'>" + initialData.wanIpaddr + "</span>";
            }
          }
        </script>
      </body>
      </html>
    `);
  });

  // ═══════════════════════════════════════════════════════════════
  //  API: Read current WAN config from a device
  // ═══════════════════════════════════════════════════════════════
  app.get("/api/network-config/read/:ip", async function(req, res) {
    var ip = req.params.ip;
    try {
      var wan = await readWanConfig(ip);
      res.json({ ip: ip, ok: true, wan: wan });
    } catch (err) {
      res.json({ ip: ip, ok: false, error: getFriendlyError(err) });
    }
  });
};
