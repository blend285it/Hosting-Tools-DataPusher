const { Client } = require("ssh2");
const path = require("path");
const fs = require("fs");
const { SSH_CONFIG } = require("./config");

module.exports = function registerPortForwardRoutes(app, runSshCommand) {

  var DEFAULT_TARGET_IP = "";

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

  function stripQuotes(val) {
    if ((val.startsWith("'") && val.endsWith("'")) || (val.startsWith('"') && val.endsWith('"'))) {
      return val.substring(1, val.length - 1);
    }
    return val;
  }

  // Parse /etc/config/firewall or uci show firewall output into redirect entries
  function parsePortForwards(raw) {
    var entries = [];
    var lines = raw.split("\n");
    var current = null;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line === "") continue;

      if (line.startsWith("config ")) {
        if (current) entries.push(current);
        current = null;
        if (line.startsWith("config redirect")) {
          current = {};
        }
        continue;
      }

      if (!current) continue;

      // list key 'value'  (UCI config multi-value)
      if (line.startsWith("list ")) {
        var restList = line.substring(5).trim();
        var spIdxList = restList.indexOf(" ");
        if (spIdxList > 0) {
          var keyL = restList.substring(0, spIdxList).trim();
          var valL = stripQuotes(restList.substring(spIdxList + 1).trim());
          if (current[keyL]) {
            if (Array.isArray(current[keyL])) current[keyL].push(valL);
            else current[keyL] = [current[keyL], valL];
          } else {
            current[keyL] = valL;
          }
        }
        continue;
      }

      // option key 'value'  (UCI config)
      if (line.startsWith("option ")) {
        var rest = line.substring(7).trim();
        var spIdx = rest.indexOf(" ");
        if (spIdx > 0) {
          var key = rest.substring(0, spIdx).trim();
          var val = stripQuotes(rest.substring(spIdx + 1).trim());
          current[key] = val;
        }
        continue;
      }

      // key='value'  (uci show output)
      var eqIdx = line.indexOf("=");
      if (eqIdx > 0) {
        var key = line.substring(0, eqIdx).trim();
        var val = stripQuotes(line.substring(eqIdx + 1).trim());
        var dotIdx = key.lastIndexOf(".");
        if (dotIdx > 0) key = key.substring(dotIdx + 1);
        current[key] = val;
      }
    }
    if (current) entries.push(current);
    return entries;
  }

  function readPortForwards(ip) {
    return new Promise(function(resolve) {
      var cmd = "cat /etc/config/firewall 2>/dev/null";
      sshExec(ip, cmd).then(function(result) {
        if (!result.stdout) {
          resolve({ raw: "", entries: [] });
        } else {
          resolve({ raw: result.stdout, entries: parsePortForwards(result.stdout) });
        }
      }).catch(function() {
        resolve({ raw: "", entries: [] });
      });
    });
  }

  // ── Page: Port Forwarding form ──
  app.get("/port-forward", function(req, res) {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Port Forwarding</title>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 24px 16px; background: #f4f4f9; }
          .container { max-width: 800px; margin: 0 auto; }

          .nav-bar { display: flex; gap: 0; margin-bottom: 18px; background: #fff; border-radius: 10px; overflow: hidden; border: 1px solid #e2e8f0; }
          .nav-bar a { flex: 1; padding: 12px 16px; text-align: center; text-decoration: none; font-size: 13px; font-weight: 600; color: #718096; border-bottom: 3px solid transparent; transition: all .15s; }
          .nav-bar a:hover { color: #6366f1; background: #f5f3ff; }
          .nav-bar a.active { color: #6366f1; border-bottom-color: #6366f1; background: #f5f3ff; }

          h2 { color: #1a202c; font-size: 18px; margin-bottom: 14px; }
          .btn-back { background: #6c757d; color: white; padding: 8px 18px; border: none; border-radius: 6px; cursor: pointer; margin-bottom: 14px; margin-right: 8px; font-size: 13px; text-decoration: none; display: inline-block; }

          .ip-section { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 18px; margin-bottom: 16px; }
          .ip-section .section-title { font-size: 13px; font-weight: 600; color: #4a5568; margin-bottom: 10px; text-transform: uppercase; letter-spacing: 0.3px; }
          .ip-input { width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 4px; font-size: 13px; margin-bottom: 8px; }
          .ip-input:focus { outline: none; border-color: #6366f1; }

          .config-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; margin-bottom: 16px; overflow: hidden; }
          .config-card-header { padding: 14px 18px; border-bottom: 1px solid #e2e8f0; }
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

          .pf-list { margin-bottom: 12px; }
          .pf-row { display: flex; gap: 6px; margin-bottom: 8px; align-items: center; flex-wrap: wrap; }
          .pf-row input, .pf-row select { flex: 1; min-width: 100px; }
          .pf-row .pf-name { flex: 1.2; }
          .pf-row .pf-ext-port { flex: 0.8; }
          .pf-row .pf-int-ip { flex: 1; }
          .pf-row .pf-int-port { flex: 0.8; }
          .pf-row .pf-proto { flex: 0.6; min-width: 70px; }
          .btn-pf-add { background: #007bff; color: white; padding: 8px 14px; border: none; border-radius: 4px; cursor: pointer; font-size: 13px; font-weight: 600; }
          .btn-pf-remove { background: #dc3545; color: white; padding: 8px 10px; border: none; border-radius: 4px; cursor: pointer; font-size: 13px; }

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
          .loading-box { background: #fff; border-radius: 12px; padding: 28px 36px; text-align: center; max-width: 320px; width: 90%; }
          .loading-spinner { width: 40px; height: 40px; border: 3px solid #e9ecef; border-top-color: #6366f1; border-radius: 50%; animation: spin 0.8s linear infinite; margin: 0 auto 12px; }
          .loading-text { font-size: 14px; font-weight: 600; color: #1a202c; margin-bottom: 4px; }
          .loading-subtext { font-size: 11px; color: #6c757d; }

          .toast { position: fixed; top: 20px; right: 20px; padding: 12px 20px; border-radius: 8px; font-size: 13px; font-weight: 600; color: #fff; z-index: 3000; opacity: 0; transition: opacity .3s; pointer-events: none; }
          .toast.show { opacity: 1; }
          .toast.success { background: #28a745; }
          .toast.error { background: #dc3545; }
          .toast.info { background: #007bff; }

          .btn-read-current { background: #17a2b8; color: white; padding: 8px 18px; border: none; border-radius: 6px; cursor: pointer; font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; gap: 6px; transition: background .15s; margin-top: 10px; }
          .btn-read-current:hover { background: #138496; }
          .btn-read-current:disabled { background: #a0aec0; cursor: not-allowed; }
          .btn-read-current .spinner { display: none; width: 13px; height: 13px; border: 2px solid rgba(255,255,255,0.3); border-top-color: #fff; border-radius: 50%; animation: spin 0.6s linear infinite; }
          .btn-read-current.loading .spinner { display: inline-block; }

          .unsaved-badge { display: none; background: #fff3cd; color: #856404; font-size: 11px; font-weight: 600; padding: 4px 10px; border-radius: 12px; margin-left: 8px; border: 1px solid #ffc107; }
          .unsaved-badge.show { display: inline-block; }

          .current-val { font-size: 11px; color: #a0aec0; margin-top: 3px; }
          .current-val span { color: #6366f1; font-weight: 600; }

          .modal-overlay { display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 4000; justify-content: center; align-items: center; }
          .modal-overlay.active { display: flex; }
          .modal-box { background: #fff; border-radius: 14px; padding: 28px 32px; text-align: center; max-width: 500px; width: 90%; max-height: 85vh; overflow-y: auto; }
          .modal-title { font-size: 18px; font-weight: 700; color: #1a202c; margin-bottom: 6px; }
          .modal-message { font-size: 14px; color: #4a5568; margin-bottom: 4px; line-height: 1.5; }
          .modal-detail { font-size: 12px; color: #a0aec0; margin-bottom: 14px; }
          .modal-results { text-align: left; margin: 10px 0; }
          .modal-result-item { border-radius: 8px; margin-bottom: 8px; overflow: hidden; border: 1px solid #e2e8f0; }
          .modal-result-header { padding: 8px 12px; display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
          .modal-result-header.success { background: #d4edda; color: #155724; }
          .modal-result-header.failed { background: #f8d7da; color: #721c24; }
          .modal-result-body { padding: 10px 12px; }
          .modal-rules-list { list-style: none; padding: 0; }
          .modal-rules-list li { padding: 4px 0; font-size: 12px; color: #495057; border-bottom: 1px solid #f1f3f5; display: flex; align-items: center; gap: 6px; }
          .modal-rules-list li:last-child { border-bottom: none; }
          .modal-rules-list li .rule-arrow { color: #6366f1; font-weight: 700; }
          .modal-rules-list li .check { color: #28a745; font-weight: 600; flex-shrink: 0; }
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
          .history-item .h-ports { margin-top: 4px; }
          .history-item .h-ports span { display: inline-block; background: #eef0ff; color: #6366f1; padding: 1px 6px; border-radius: 3px; margin: 2px; font-size: 10px; font-family: monospace; }
          .history-empty { text-align: center; padding: 24px; color: #adb5bd; font-size: 12px; }

          @media (max-width: 600px) {
            .pf-row { flex-direction: column; }
            .pf-row input, .pf-row select { flex: 1 1 100%; }
            .form-row-inline { flex-direction: column; gap: 14px; }
            .action-row { flex-direction: column; }
            .btn-save, .btn-unsaved { width: 100%; justify-content: center; }
          }
        </style>
      </head>
      <body>
        <div class="container">
          <a href="/" class="btn-back">&larr; Back</a>
          <h2>Port Forwarding <span class="unsaved-badge" id="unsaved-badge">Unsaved changes</span></h2>

          <div class="nav-bar">
            <a href="/network-config">Network Config</a>
            <a href="/port-forward" class="active">Port Forward</a>
          </div>

          <div class="ip-section">
            <div class="section-title">Target Device</div>
            <div id="ip-inputs">
              <input type="text" name="ip_list" id="target_ip" placeholder="192.168.X.X" class="ip-input" value="" required>
            </div>
            <button type="button" class="btn-read-current" id="btn-read-current" onclick="handleReadCurrent()">
              <span class="spinner"></span>
              <span class="btn-text">Read Current Port Forwards</span>
            </button>
          </div>

          <div class="config-card">
            <div class="config-card-header">
              <span class="title">Port Forwarding Rules</span>
            </div>
            <div class="config-card-body">

              <div class="pf-list" id="pf-list">
                <div class="pf-empty" id="pf-empty" style="text-align:center;padding:20px;color:#adb5bd;font-size:13px;">
                  No port forwarding rules. Click "+ Add Rule" to create one.
                </div>
              </div>

              <button type="button" class="btn-pf-add" onclick="addPfRow()" style="margin-top:4px;">+ Add Rule</button>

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
            <div class="loading-text" id="loading-text">Saving port forwards...</div>
            <div class="loading-subtext" id="loading-subtext">Please wait</div>
          </div>
        </div>

        <div id="toast" class="toast"></div>

        <div id="success-modal" class="modal-overlay">
          <div class="modal-box">
            <div class="modal-title" id="modal-title">Saved</div>
            <div class="modal-message" id="modal-message">Port forwarding rules have been applied.</div>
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
          var pfEntries = [];
          var currentValues = {};

          function onFieldChange() {
            hasChanges = true;
            document.getElementById("btn-save").disabled = false;
            document.getElementById("btn-unsaved").disabled = false;
            document.getElementById("unsaved-badge").classList.add("show");
          }

          function addPfRow(data) {
            var list = document.getElementById("pf-list");
            var empty = document.getElementById("pf-empty");
            if (empty) empty.style.display = "none";

            var row = document.createElement("div");
            row.className = "pf-row";
            row.innerHTML =
              '<input type="text" class="form-input pf-name" placeholder="Rule name" value="' + (data && data.name || '') + '" oninput="onFieldChange();">' +
              '<input type="text" class="form-input pf-ext-port" placeholder="Ext. Port" value="' + (data && data.src_dport || '') + '" oninput="onFieldChange();">' +
              '<input type="text" class="form-input pf-int-ip" placeholder="Internal IP" value="' + (data && data.dest_ip || '') + '" oninput="onFieldChange();">' +
              '<input type="text" class="form-input pf-int-port" placeholder="Int. Port" value="' + (data && data.dest_port || '') + '" oninput="onFieldChange();">' +
              '<select class="form-input pf-proto" onchange="onFieldChange();">' +
                '<option value="tcp"' + (data && data.proto === 'tcp' ? ' selected' : '') + '>TCP</option>' +
                '<option value="udp"' + (data && data.proto === 'udp' ? ' selected' : '') + '>UDP</option>' +
                '<option value="tcpudp"' + (data && data.proto === 'tcpudp' ? ' selected' : '') + '>TCP+UDP</option>' +
              '</select>' +
              '<button type="button" class="btn-pf-remove" onclick="removePfRow(this)">-</button>';
            list.appendChild(row);
            onFieldChange();
          }

          function removePfRow(btn) {
            btn.parentElement.remove();
            var list = document.getElementById("pf-list");
            var rows = list.querySelectorAll(".pf-row");
            if (rows.length === 0) {
              var empty = document.getElementById("pf-empty");
              if (empty) empty.style.display = "block";
            }
            onFieldChange();
          }

          function showToast(msg, type) {
            var t = document.getElementById("toast");
            t.textContent = msg;
            t.className = "toast " + type + " show";
            setTimeout(function() { t.className = "toast " + type; }, 3000);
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
            showToast("Reading port forwards from " + ip + "...", "info");
            fetch("/api/port-forward/read/" + ip)
              .then(function(r) { return r.json(); })
              .then(function(data) {
                btn.classList.remove("loading");
                btn.disabled = false;
                btn.querySelector(".btn-text").textContent = "Read Current Port Forwards";
                if (data.ok && data.entries && data.entries.length > 0) {
                  populateFromDevice(data.entries);
                  showToast("Loaded " + data.entries.length + " port forward rule(s) from " + ip, "success");
                } else if (data.ok) {
                  populateFromDevice([]);
                  showToast("No port forwarding rules found on " + ip, "info");
                } else {
                  showToast("Could not read from " + ip + (data.error ? ": " + data.error : ""), "error");
                }
              })
              .catch(function(err) {
                btn.classList.remove("loading");
                btn.disabled = false;
                btn.querySelector(".btn-text").textContent = "Read Current Port Forwards";
                showToast("Failed to read from " + ip, "error");
              });
          }

          function populateFromDevice(entries) {
            var list = document.getElementById("pf-list");
            list.innerHTML = "";
            for (var i = 0; i < entries.length; i++) {
              addPfRow({
                name: entries[i].name || "",
                src_dport: entries[i].src_dport || "",
                dest_ip: entries[i].dest_ip || "",
                dest_port: entries[i].dest_port || "",
                proto: entries[i].proto || "tcp"
              });
            }
            if (entries.length === 0) {
              list.innerHTML = '<div class="pf-empty" id="pf-empty" style="text-align:center;padding:20px;color:#adb5bd;font-size:13px;">No port forwarding rules. Click "+ Add Rule" to create one.</div>';
            }
            hasChanges = false;
            document.getElementById("btn-save").disabled = true;
            document.getElementById("btn-unsaved").disabled = true;
            document.getElementById("unsaved-badge").classList.remove("show");
          }

          function handleSave() {
            var ipInputs = document.querySelectorAll('input[name="ip_list"]');
            var ips = [];
            for (var i = 0; i < ipInputs.length; i++) { if (ipInputs[i].value.trim()) ips.push(ipInputs[i].value.trim()); }
            if (ips.length === 0) { showToast("Please enter an IP address.", "error"); return; }

            var rows = document.querySelectorAll("#pf-list .pf-row");
            var entries = [];
            for (var i = 0; i < rows.length; i++) {
              var row = rows[i];
              var name = row.querySelector(".pf-name").value.trim();
              var extPort = row.querySelector(".pf-ext-port").value.trim();
              var intIp = row.querySelector(".pf-int-ip").value.trim();
              var intPort = row.querySelector(".pf-int-port").value.trim();
              var proto = row.querySelector(".pf-proto").value;
              if (extPort || intIp) {
                entries.push({ name: name, src_dport: extPort, dest_ip: intIp, dest_port: intPort, proto: proto });
              }
            }

            // Confirm before save
            if (!confirm("Save port forwarding rules to " + ips.length + " device(s)?")) return;

            saveHistory(ips, entries);

            var btn = document.getElementById("btn-save");
            btn.classList.add("loading");
            btn.disabled = true;
            btn.querySelector(".btn-text").textContent = "Saving...";
            document.getElementById("loading-overlay").classList.add("active");
            document.getElementById("loading-text").textContent = "Saving to " + ips.length + " device(s)...";
            document.getElementById("loading-subtext").textContent = "This may take a while";

            fetch("/port-forward/submit", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ip_list: ips, entries: entries })
            })
            .then(function(r) { return r.json(); })
            .then(function(data) {
              btn.classList.remove("loading");
              btn.disabled = false;
              document.getElementById("loading-overlay").classList.remove("active");

              if (data.results) {
                showPortForwardModal(data);
                if (data.ok) {
                  hasChanges = false;
                  document.getElementById("btn-save").disabled = true;
                  document.getElementById("btn-unsaved").disabled = true;
                  document.getElementById("unsaved-badge").classList.remove("show");
                }
              } else if (data.ok) {
                showPortForwardModal({ ok: true, ips: ips, results: [{ ip: ips[0], ok: true, applied: data.applied }], entries: entries });
                hasChanges = false;
                document.getElementById("btn-save").disabled = true;
                document.getElementById("btn-unsaved").disabled = true;
                document.getElementById("unsaved-badge").classList.remove("show");
              } else {
                showToast("Failed: " + (data.error || "Unknown error"), "error");
              }
            })
            .catch(function(err) {
              btn.classList.remove("loading");
              btn.disabled = false;
              document.getElementById("loading-overlay").classList.remove("active");
              showToast("Failed to save port forwards.", "error");
            });
          }

          function showPortForwardModal(data) {
            var modal = document.getElementById("success-modal");
            var results = data.results || [];
            var entries = data.entries || [];

            var allOk = results.length > 0 && results.every(function(r) { return r.ok; });
            var anyOk = results.some(function(r) { return r.ok; });

            var title = document.getElementById("modal-title");
            var msg = document.getElementById("modal-message");
            var detail = document.getElementById("modal-detail");

            if (allOk) {
              title.textContent = "Saved";
              msg.textContent = "Port forwarding rules have been applied successfully.";
            } else if (anyOk) {
              title.textContent = "Partially Saved";
              msg.textContent = "Some devices were configured successfully. Check details below.";
            } else {
              title.textContent = "Failed";
              msg.textContent = "Failed to apply port forwarding. Check details below.";
            }

            detail.textContent = "Target: " + (data.ips || []).join(", ");

            var resultsContainer = document.getElementById("modal-results");
            resultsContainer.innerHTML = results.map(function(r) {
              var headerClass = r.ok ? "success" : "failed";
              var statusText = r.ok ? "OK" : "Failed";
              var rulesHtml = "";
              if (r.ok && entries && entries.length > 0) {
                rulesHtml = '<ul class="modal-rules-list">' +
                  entries.map(function(e) {
                    return '<li>' +
                      '<span class="check">[OK]</span>' +
                      '<span><strong>' + (e.name || '(unnamed)') + '</strong></span>' +
                      '<span>' + (e.src_dport || '*') + '</span>' +
                      '<span class="rule-arrow">-></span>' +
                      '<span>' + (e.dest_ip || '') + ':' + (e.dest_port || '') + '</span>' +
                      '<span style="color:#a0aec0;margin-left:auto;">' + (e.proto || 'tcp').toUpperCase() + '</span>' +
                      '</li>';
                  }).join("") +
                  '</ul>';
              }
              var errorHtml = r.error ? '<div class="modal-error-msg">Error: ' + r.error + '</div>' : '';
              return '<div class="modal-result-item">' +
                '<div class="modal-result-header ' + headerClass + '">' +
                  '<span>' + r.ip + '</span>' +
                  '<span style="margin-left:auto;font-size:11px;opacity:0.7;">' + statusText + '</span>' +
                '</div>' +
                '<div class="modal-result-body">' +
                  rulesHtml +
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
            window.location.href = "/port-forward";
          }

          function handleUnsaved() {
            if (!confirm("Discard changes and reload current values from device?")) return;

            var ipInputs = document.querySelectorAll('input[name="ip_list"]');
            var ips = [];
            for (var i = 0; i < ipInputs.length; i++) { if (ipInputs[i].value.trim()) ips.push(ipInputs[i].value.trim()); }
            if (ips.length === 0) {
              resetForm();
              return;
            }

            var ip = ips[0];
            showToast("Reading port forwards from " + ip + "...", "info");
            fetch("/api/port-forward/read/" + ip)
              .then(function(r) { return r.json(); })
              .then(function(data) {
                if (data.ok && data.entries) {
                  populateFromDevice(data.entries);
                  showToast("Loaded current values from " + ip, "success");
                } else {
                  showToast("Could not read from " + ip, "error");
                }
              })
              .catch(function() {
                showToast("Failed to read from " + ip, "error");
              });
          }

          function resetForm() {
            var list = document.getElementById("pf-list");
            list.innerHTML = '<div class="pf-empty" id="pf-empty" style="text-align:center;padding:20px;color:#adb5bd;font-size:13px;">No port forwarding rules. Click "+ Add Rule" to create one.</div>';
            hasChanges = false;
            document.getElementById("btn-save").disabled = true;
            document.getElementById("btn-unsaved").disabled = true;
            document.getElementById("unsaved-badge").classList.remove("show");
          }

          var HISTORY_KEY = "portforward_history";
          var MAX_HISTORY = 20;

          function saveHistory(ips, entries) {
            try {
              var history = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
              var ruleCount = entries ? entries.length : 0;
              var portDetails = (entries || []).map(function(e) {
                return (e.src_dport || '*') + ' -> ' + (e.dest_ip || '') + ':' + (e.dest_port || '');
              });
              var summary = ruleCount + " rule(s)";
              history.unshift({ time: Date.now(), ips: ips, summary: summary, portDetails: portDetails, entries: entries });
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
              var dateStr = d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
              var timeStr = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
              var ipsHtml = entry.ips.map(function(ip) { return "<span>" + ip + "</span>"; }).join("");
              var portHtml = "";
              if (entry.portDetails && entry.portDetails.length > 0) {
                portHtml = '<div class="h-ports">' +
                  entry.portDetails.map(function(p) { return "<span>" + p + "</span>"; }).join("") +
                  '</div>';
              }
              return '<div class="history-item" onclick="fillFromHistory(' + idx + ')">' +
                '<div class="h-time">' + dateStr + ' ' + timeStr + '</div>' +
                '<div class="h-summary">' + entry.summary + '</div>' +
                '<div class="h-ips">' + ipsHtml + '</div>' +
                portHtml +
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
            var list = document.getElementById("pf-list");
            list.innerHTML = "";
            if (entry.entries && entry.entries.length > 0) {
              for (var i = 0; i < entry.entries.length; i++) {
                addPfRow({
                  name: entry.entries[i].name || "",
                  src_dport: entry.entries[i].src_dport || "",
                  dest_ip: entry.entries[i].dest_ip || "",
                  dest_port: entry.entries[i].dest_port || "",
                  proto: entry.entries[i].proto || "tcp"
                });
              }
            } else {
              list.innerHTML = '<div class="pf-empty" id="pf-empty" style="text-align:center;padding:20px;color:#adb5bd;font-size:13px;">No port forwarding rules. Click "+ Add Rule" to create one.</div>';
            }
            hasChanges = false;
            document.getElementById("btn-save").disabled = true;
            document.getElementById("btn-unsaved").disabled = true;
            document.getElementById("unsaved-badge").classList.remove("show");
            window.scrollTo({ top: 0, behavior: "smooth" });
          }
          function clearHistory() {
            if (!confirm("Clear all history?")) return;
            localStorage.removeItem(HISTORY_KEY);
            renderHistory();
          }

          renderHistory();
        </script>
      </body>
      </html>
    `);
  });

  // ── Submit: Apply port forwarding rules (JSON API) ──
  app.post("/port-forward/submit", async function(req, res) {
    var rawTarget = req.body.ip_list;
    var targetIps = [].concat(rawTarget || []).map(function(ip) { return ip.trim(); }).filter(Boolean);
    if (targetIps.length === 0) targetIps = [DEFAULT_TARGET_IP];

    var entries = req.body.entries || [];
    if (typeof entries === "string") {
      try { entries = JSON.parse(entries); } catch(e) { entries = []; }
    }

    var results = [];

    try {
      for (var i = 0; i < targetIps.length; i++) {
        var targetIp = targetIps[i];
        var result = { ip: targetIp, ok: false, error: null, changes: [] };

        try {
          var existing = await readPortForwards(targetIp);
          var existingEntries = existing.entries || [];

          var uciCommands = [];

          for (var j = existingEntries.length - 1; j >= 0; j--) {
            uciCommands.push("uci delete firewall.@redirect[" + j + "]");
          }
          uciCommands.push("uci commit firewall");

          for (var k = 0; k < entries.length; k++) {
            var e = entries[k];
            uciCommands.push("uci add firewall redirect");
            if (e.name) uciCommands.push("uci set firewall.@redirect[-1].name='" + e.name + "'");
            uciCommands.push("uci set firewall.@redirect[-1].src='wan'");
            uciCommands.push("uci set firewall.@redirect[-1].dest='lan'");
            uciCommands.push("uci set firewall.@redirect[-1].proto='" + (e.proto || "tcp") + "'");
            if (e.src_dport) uciCommands.push("uci set firewall.@redirect[-1].src_dport='" + e.src_dport + "'");
            if (e.dest_ip) uciCommands.push("uci set firewall.@redirect[-1].dest_ip='" + e.dest_ip + "'");
            if (e.dest_port) uciCommands.push("uci set firewall.@redirect[-1].dest_port='" + e.dest_port + "'");
            uciCommands.push("uci set firewall.@redirect[-1].enabled='1'");
          }

          uciCommands.push("uci commit firewall");

          var fullCmd = uciCommands.join(" && ");
          await sshExec(targetIp, fullCmd, 60000);

          try {
            await sshExec(targetIp, "/etc/init.d/firewall restart", 30000);
          } catch (restartErr) {
            var restartMsg = (restartErr && restartErr.message) ? restartErr.message : "";
            if (restartMsg.includes("ECONNRESET") || restartMsg.includes("ECONNABORTED") ||
                restartMsg.includes("Socket") || restartMsg.includes("closed") ||
                restartMsg.includes("TIMEOUT") || restartMsg.includes("Timeout")) {
              console.log("[port-forward] " + targetIp + " -- connection dropped during firewall restart (expected)");
            } else {
              throw restartErr;
            }
          }

          result.changes.push("Deleted " + existingEntries.length + " existing rule(s)");
          if (entries.length > 0) {
            result.changes.push("Added " + entries.length + " new rule(s)");
          }
          result.ok = true;

        } catch (err) {
          result.ok = false;
          result.error = getFriendlyError(err);
        }

        results.push(result);
      }

      var successIps = results.filter(function(r) { return r.ok; }).map(function(r) { return r.ip; });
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
      res.json({ ok: anyOk, allOk: results.length > 0 && results.every(function(r) { return r.ok; }), ips: targetIps, results: results, entries: entries });

    } catch (err) {
      res.json({ ok: false, allOk: false, error: getFriendlyError(err) });
    }
  });

  // ── Status page ──
  app.get("/port-forward/status", function(req, res) {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    var payload = {};
    try { payload = JSON.parse(Buffer.from(req.query.data, "base64").toString("utf8")); } catch(e) { return res.redirect("/port-forward"); }

    var ips = payload.ips || [];
    var entries = payload.entries || [];
    var results = payload.results || [];

    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Port Forward Results</title>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 24px 16px; background: #f4f4f9; }
          .container { max-width: 700px; margin: 0 auto; }
          h3 { color: #1a202c; font-size: 16px; margin-bottom: 14px; }
          .result-item { margin-bottom: 12px; border-radius: 8px; overflow: hidden; background: #fff; border: 1px solid #e2e8f0; }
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
          .target-info { font-size: 11px; color: #6c757d; margin-bottom: 12px; }
          .target-info span { font-family: monospace; font-weight: 600; color: #495057; }
          .rules-list { margin-top: 8px; }
          .rules-list .rule-item { padding: 6px 10px; background: #f8f9fa; border-radius: 6px; margin-bottom: 4px; font-size: 12px; color: #495057; display: flex; align-items: center; gap: 8px; }
          .rules-list .rule-item .rule-name { font-weight: 600; color: #2d3748; min-width: 80px; }
          .rules-list .rule-item .rule-arrow { color: #6366f1; font-weight: 700; }
          @media (max-width: 480px) {
            .result-header { flex-wrap: wrap; gap: 4px; }
          }
        </style>
      </head>
      <body>
        <div class="container">
          <h3>Port Forwarding Results</h3>

          <div class="target-info">
            Target device: <span id="target-ips"></span>
          </div>

          <div id="results-container"></div>

          <button onclick="window.location.href='/port-forward'" class="btn-back">&larr; Back to Port Forwarding</button>
        </div>
        <script>
          var initialData = ${JSON.stringify({ ips: ips, entries: entries, results: results })};

          var targetIps = initialData.ips || [];
          document.getElementById("target-ips").textContent = targetIps.join(", ");

          var container = document.getElementById("results-container");
          var results = initialData.results || [];
          var entries = initialData.entries || [];

          container.innerHTML = results.map(function(r) {
            var headerClass = r.ok ? "success" : "failed";
            var statusText = r.ok ? "OK" : "Failed";
            var changesHtml = "";
            if (r.changes && r.changes.length > 0) {
              changesHtml = '<ul class="changes-list">' +
                r.changes.map(function(c) { return '<li><span class="check">[OK]</span><span>' + c + '</span></li>'; }).join("") +
                '</ul>';
            }
            var rulesHtml = "";
            if (r.ok && entries && entries.length > 0) {
              rulesHtml = '<div class="rules-list">' +
                entries.map(function(e) {
                  return '<div class="rule-item">' +
                    '<span class="rule-name">' + (e.name || '(unnamed)') + '</span>' +
                    '<span>' + (e.src_dport || '*') + '</span>' +
                    '<span class="rule-arrow">-></span>' +
                    '<span>' + (e.dest_ip || '') + ':' + (e.dest_port || '') + '</span>' +
                    '<span style="color:#a0aec0;margin-left:auto;">' + (e.proto || 'tcp').toUpperCase() + '</span>' +
                    '</div>';
                }).join("") +
                '</div>';
            }
            var errorHtml = r.error ? '<div class="error-msg">Error: ' + r.error + '</div>' : '';
            return '<div class="result-item">' +
              '<div class="result-header ' + headerClass + '">' +
                '<span class="ip">' + r.ip + '</span>' +
                '<span class="badge">' + statusText + '</span>' +
              '</div>' +
              '<div class="result-body">' +
                changesHtml +
                rulesHtml +
                errorHtml +
              '</div>' +
              '</div>';
          }).join("");
        </script>
      </body>
      </html>
    `);
  });

  // ── API: Read current port forwards from a device ──
  app.get("/api/port-forward/read/:ip", async function(req, res) {
    var ip = req.params.ip;
    try {
      var data = await readPortForwards(ip);
      res.json({ ip: ip, ok: true, entries: data.entries });
    } catch (err) {
      res.json({ ip: ip, ok: false, error: getFriendlyError(err) });
    }
  });
};
