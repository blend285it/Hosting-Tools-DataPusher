const { SSH_CONFIG } = require("./config");

module.exports = function registerEndpointRoutes(app, runSshCommand) {
  const { Client } = require("ssh2");
  function getFriendlyError(err) {
    var msg = (err && err.message) ? err.message : String(err || "");
    if (!msg || msg === "null") return "Unable to connect";
    if (msg.includes("ECONNREFUSED")) return "Unable to connect -- check IP address";
    if (msg.includes("ETIMEDOUT") || msg.includes("TIMEOUT") || msg.includes("Timed out")) return "Connection timed out -- retry";
    if (msg.includes("ENOTFOUND") || msg.includes("getaddrinfo")) return "Host not found -- check IP address";
    if (msg.includes("ECONNRESET")) return "Connection reset -- retry";
    if (msg.includes("127") || msg.includes("SFTP") || msg.includes("sftp")) return "Device does not support file write";
    if (msg.includes("Overall Timeout") || msg.includes("overall")) return "Connection timed out -- retry";
    if (msg.includes("Authentication") || msg.includes("auth")) return "Authentication failed -- check credentials";
    if (msg.includes("ECONNABORTED")) return "Connection aborted";
    if (msg.includes("EHOSTUNREACH")) return "Host unreachable";
    if (msg.indexOf("check") >= 0 || msg.indexOf("retry") >= 0) return msg;
    return "Unable to connect";
  }

  function escapeHtml(text) {
    var map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" };
    return text.replace(/[&<>"']/g, function(m) { return map[m]; });
  }

  function readRemoteFile(ip, remotePath) {
    return new Promise(function(resolve, reject) {
      var conn = new Client();
      var timeout = setTimeout(function() { conn.destroy(); reject(new Error("Read timeout")); }, 30000);
      conn.on("ready", function() {
        conn.exec("cat '" + remotePath + "' 2>/dev/null", function(err, stream) {
          if (err) { clearTimeout(timeout); conn.end(); return reject(err); }
          var output = "";
          stream.on("data", function(d) { output += d.toString(); });
          stream.stderr.on("data", function() {});
          stream.on("close", function(code) { clearTimeout(timeout); conn.end(); if (code !== 0 || !output.trim()) reject(new Error("not found")); else resolve(output.trim()); });
        });
      });
      conn.on("error", function(err) { clearTimeout(timeout); reject(err); });
      conn.connect({ host: ip, port: 22, username: SSH_CONFIG.username, password: SSH_CONFIG.password, readyTimeout: 25000 });
    });
  }

  app.get("/endpoint", (req, res) => {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    res.send(`
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <meta http-equiv="Cache-Control" content="no-store, no-cache, must-revalidate">
        <meta http-equiv="Pragma" content="no-cache">
        <meta http-equiv="Expires" content="0">
        <title>Change API Endpoint</title>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 24px 16px; background: #f4f4f9; }
          .container { max-width: 700px; margin: 0 auto; }
          h2 { color: #1a202c; font-size: 18px; margin-bottom: 14px; }
          .ip-input-group { display: flex; gap: 6px; margin-bottom: 8px; align-items: center; }
          .ip-input { flex: 1; min-width: 0; padding: 8px; border: 1px solid #ccc; border-radius: 4px; font-size: 13px; }
          .ip-input:focus { outline: none; border-color: #6366f1; }
          .btn-add, .btn-remove { padding: 8px 12px; background: #007bff; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 13px; }
          .btn-remove { background: #dc3545; }
          .btn-submit { background: #007bff; color: white; padding: 8px 18px; border: none; border-radius: 4px; cursor: pointer; font-size: 13px; display: inline-flex; align-items: center; gap: 8px; }
          .btn-submit:disabled { background: #6c757d; cursor: not-allowed; }
          .btn-submit .spinner { display: none; width: 14px; height: 14px; border: 2px solid rgba(255,255,255,0.3); border-top-color: #fff; border-radius: 50%; animation: spin 0.6s linear infinite; }
          .btn-submit.loading .spinner { display: inline-block; }
          .btn-back { background: #6c757d; color: white; padding: 8px 18px; border: none; border-radius: 4px; cursor: pointer; margin-bottom: 14px; margin-right: 8px; font-size: 13px; text-decoration: none; display: inline-block; }
          .input-container { max-width: 100%; margin: 16px 0; }
          label { display: block; margin-bottom: 6px; font-weight: 500; color: #4a5568; font-size: 13px; }
          .input-wrapper { display: flex; align-items: center; background: #fff; border: 1px solid #e2e8f0; border-radius: 6px; padding: 4px 8px; }
          .input-wrapper input { width: 100%; min-width: 0; padding: 8px 10px; border: none; outline: none; font-size: 14px; color: #1a202c; background: transparent; }
          .button-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
          .btn-csv { background: #28a745; color: white; padding: 8px 18px; border: none; border-radius: 4px; cursor: pointer; font-size: 13px; }
          .popup-overlay { display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 1000; justify-content: center; align-items: center; padding: 16px; }
          .popup-overlay.active { display: flex; }
          .popup-box { background: #fff; border-radius: 8px; padding: 24px; max-width: 500px; width: 100%; box-shadow: 0 4px 24px rgba(0,0,0,0.15); position: relative; max-height: 90vh; overflow-y: auto; }
          .popup-box h3 { margin: 0 0 8px; color: #1a202c; font-size: 16px; }
          .popup-box .close-btn { position: absolute; top: 10px; right: 14px; background: none; border: none; font-size: 24px; cursor: pointer; color: #999; line-height: 1; }
          .popup-box p { color: #666; font-size: 12px; margin-bottom: 10px; }
          .popup-box .format-hint { background: #f8f9fa; border: 1px solid #e2e8f0; border-radius: 4px; padding: 8px 10px; font-family: monospace; font-size: 11px; color: #495057; margin-bottom: 12px; }
          .popup-box .file-drop-zone { border: 2px dashed #ccc; border-radius: 6px; padding: 20px; text-align: center; cursor: pointer; background: #fafafa; margin-bottom: 10px; }
          .popup-box .file-drop-zone:hover, .popup-box .file-drop-zone.dragover { border-color: #6366f1; background: #f0f0ff; }
          .popup-box .file-drop-zone .drop-text { color: #666; font-size: 12px; }
          .popup-box .file-drop-zone .file-name { margin-top: 6px; font-size: 12px; color: #28a745; font-weight: 600; }
          .popup-box input[type="file"] { display: none; }
          .popup-box .btn-upload { background: #6366f1; color: white; padding: 8px 20px; border: none; border-radius: 4px; cursor: pointer; font-size: 13px; width: 100%; }
          .popup-box .btn-upload:disabled { background: #ccc; cursor: not-allowed; }
          .popup-box .upload-status { margin-top: 8px; font-size: 12px; }
          .popup-box .upload-status.success { color: #28a745; }
          .popup-box .upload-status.error { color: #dc3545; }
          .history-section { margin-top: 28px; border-top: 1px solid #e2e8f0; padding-top: 20px; }
          .history-title { font-size: 14px; font-weight: 600; color: #495057; margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between; }
          .history-clear { font-size: 11px; color: #dc3545; cursor: pointer; background: none; border: 1px solid #dc3545; padding: 3px 8px; border-radius: 4px; }
          .history-clear:hover { background: #dc3545; color: #fff; }
          .history-list { max-height: 360px; overflow-y: auto; }
          .history-item { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; margin-bottom: 8px; cursor: pointer; }
          .history-item:hover { border-color: #6366f1; }
          .history-item .h-time { font-size: 11px; color: #adb5bd; margin-bottom: 4px; }
          .history-item .h-endpoint { font-size: 12px; color: #495057; font-weight: 500; margin-bottom: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .history-item .h-ips { font-size: 11px; color: #6c757d; }
          .history-item .h-ips span { display: inline-block; background: #f1f3f5; padding: 1px 6px; border-radius: 3px; margin: 2px; font-size: 11px; }
          .history-empty { text-align: center; padding: 24px; color: #adb5bd; font-size: 12px; }
          .loading-overlay { display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 2000; justify-content: center; align-items: center; }
          .loading-overlay.active { display: flex; }
          .loading-box { background: #fff; border-radius: 12px; padding: 28px 36px; text-align: center; box-shadow: 0 4px 24px rgba(0,0,0,0.15); max-width: 300px; width: 90%; }
          .loading-spinner { width: 40px; height: 40px; border: 3px solid #e9ecef; border-top-color: #6366f1; border-radius: 50%; animation: spin 0.8s linear infinite; margin: 0 auto 12px; }
          .loading-text { font-size: 14px; font-weight: 600; color: #1a202c; margin-bottom: 4px; }
          .loading-subtext { font-size: 11px; color: #6c757d; }
          .loading-progress { font-size: 12px; color: #6366f1; font-weight: 600; margin-top: 6px; }
          @keyframes spin { to { transform: rotate(360deg); } }
          @media (max-width: 480px) {
            .button-row { flex-direction: column; align-items: stretch; }
            .btn-add, .btn-submit { width: 100%; text-align: center; }
          }
        </style>
      </head>
      <body>
        <div class="container">
          <a href="/" class="btn-back">&larr; Back</a>
          <h2>Change API Endpoint</h2>
          <form id="endpoint-form" action="/endpoint/submit" method="POST" onkeydown="return event.key != 'Enter';" onsubmit="return handleEndpointSubmit(event);">
            <p style="margin-bottom:10px; color:#555; font-size:13px;">Target hosts:</p>
            <div id="ip-inputs">
              <div class="ip-input-group">
                <input type="text" name="ip_list" placeholder="192.168.x.x" class="ip-input" required>
                <button type="button" onclick="addIpInput()" class="btn-add">+</button>
              </div>
            </div>
            <div style="margin-top: 6px;">
              <button type="button" onclick="openCsvPopup()" class="btn-csv">Import CSV</button>
            </div>
            <br>
            <div class="input-container">
              <label for="endpoint">API Endpoint</label>
              <div class="input-wrapper">
                <input type="text" id="endpoint" name="endpoint" placeholder="https://your-api-endpoint.com/v1/data" autocomplete="off" required>
              </div>
            </div>
            <div class="button-row">
              <button type="submit" class="btn-submit" id="btn-endpoint-submit"><span class="spinner"></span><span class="btn-text">Process IPs</span></button>
            </div>
          </form>

          <div id="endpoint-loading-overlay" class="loading-overlay">
            <div class="loading-box">
              <div class="loading-spinner"></div>
              <div class="loading-text" id="endpoint-loading-text">Writing config...</div>
              <div class="loading-subtext" id="endpoint-loading-subtext">Please wait</div>
              <div class="loading-progress" id="endpoint-loading-progress"></div>
            </div>
          </div>

          <div id="csv-popup" class="popup-overlay" onclick="closeCsvPopupOutside(event)">
            <div class="popup-box" onclick="event.stopPropagation()">
              <button class="close-btn" onclick="closeCsvPopup()">&times;</button>
              <h3>Import CSV File</h3>
              <p>Select a CSV file to auto-fill IP addresses.</p>
              <div class="format-hint">
                <strong>Format:</strong> one IP per line<br>
                <strong>Example:</strong><br>
                192.168.1.1<br>
                192.168.1.2<br>
                192.168.1.3
              </div>
              <div class="file-drop-zone" id="endpoint-drop-zone" onclick="document.getElementById('endpoint-csv-file').click()">
                <div class="drop-text">
                  <strong>Click to select</strong> or drag a CSV file here
                </div>
                <div class="file-name" id="endpoint-file-name"></div>
              </div>
              <input type="file" id="endpoint-csv-file" accept=".csv,.txt" onchange="handleEndpointFileSelect(event)">
              <button class="btn-upload" id="endpoint-btn-upload" onclick="parseEndpointCsv()" disabled>Upload &amp; Fill</button>
              <div id="endpoint-upload-status" class="upload-status"></div>
            </div>
          </div>

          <div class="history-section">
            <div class="history-title">
              <span>History</span>
              <button class="history-clear" onclick="clearHistory()">Clear all</button>
            </div>
            <div id="history-list" class="history-list"></div>
          </div>
        </div>
        <script>
          function openCsvPopup(){
            document.getElementById("csv-popup").classList.add("active");
            document.getElementById("endpoint-upload-status").textContent = "";
            document.getElementById("endpoint-upload-status").className = "upload-status";
            document.getElementById("endpoint-btn-upload").disabled = true;
            document.getElementById("endpoint-file-name").textContent = "";
            document.getElementById("endpoint-csv-file").value = "";
          }
          function closeCsvPopup(){
            document.getElementById("csv-popup").classList.remove("active");
          }
          function closeCsvPopupOutside(event){
            if (event.target === document.getElementById("csv-popup")) closeCsvPopup();
          }
          function handleEndpointFileSelect(event){
            var file = event.target.files[0];
            if (file) {
              document.getElementById("endpoint-file-name").textContent = file.name;
              document.getElementById("endpoint-btn-upload").disabled = false;
            }
          }
          function parseEndpointCsv(){
            var fileInput = document.getElementById("endpoint-csv-file");
            var file = fileInput.files[0];
            if (!file) return;
            var reader = new FileReader();
            reader.onload = function(e) {
              var text = e.target.result;
              var lines = text.split(/\\r?\\n/);
              var ips = [];
              for (var i = 0; i < lines.length; i++) {
                var ip = lines[i].trim();
                if (ip && ip.match(/^\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$/)) ips.push(ip);
              }
              if (ips.length === 0) {
                var statusEl = document.getElementById("endpoint-upload-status");
                statusEl.textContent = "No valid IP addresses found in file.";
                statusEl.className = "upload-status error";
                return;
              }
              var container = document.getElementById("ip-inputs");
              container.innerHTML = "";
              for (var j = 0; j < ips.length; j++) {
                var g = document.createElement("div");
                g.className = "ip-input-group";
                if (j === 0) {
                  g.innerHTML = '<input type="text" name="ip_list" placeholder="192.168.x.x" class="ip-input" value="' + ips[j] + '" required><button type="button" onclick="addIpInput()" class="btn-add">+</button>';
                } else {
                  g.innerHTML = '<input type="text" name="ip_list" placeholder="192.168.x.x" class="ip-input" value="' + ips[j] + '"><button type="button" onclick="removeIpInput(this)" class="btn-remove">-</button>';
                }
                container.appendChild(g);
              }
              var statusEl2 = document.getElementById("endpoint-upload-status");
              statusEl2.textContent = "Imported " + ips.length + " IP address" + (ips.length > 1 ? "es" : "") + ".";
              statusEl2.className = "upload-status success";
              closeCsvPopup();
            };
            reader.readAsText(file);
          }

          function addIpInput(){
            const c = document.getElementById("ip-inputs");
            const g = document.createElement("div");
            g.className = "ip-input-group";
            g.innerHTML = '<input type="text" name="ip_list" placeholder="192.168.x.x" class="ip-input"><button type="button" onclick="removeIpInput(this)" class="btn-remove">-</button>';
            c.appendChild(g);
          }
          function removeIpInput(b){ b.parentElement.remove(); }

          const HISTORY_KEY = "endpoint_history";
          const MAX_HISTORY = 20;

          function saveHistory(endpoint, ips) {
            try {
              let history = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
              history.unshift({ time: Date.now(), endpoint: endpoint, ips: ips });
              if (history.length > MAX_HISTORY) history = history.slice(0, MAX_HISTORY);
              localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
            } catch(e) {}
          }
          function loadHistory() {
            try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]"); } catch(e) { return []; }
          }
          function renderHistory() {
            const list = document.getElementById("history-list");
            const history = loadHistory();
            if (history.length === 0) { list.innerHTML = '<div class="history-empty">No history yet.</div>'; return; }
            list.innerHTML = history.map(function(entry, idx) {
              var d = new Date(entry.time);
              var dateStr = d.toLocaleDateString("th-TH", { year: "numeric", month: "short", day: "numeric" });
              var timeStr = d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
              var ipsHtml = entry.ips.map(function(ip) { return "<span>" + ip + "</span>"; }).join("");
              return '<div class="history-item" onclick="fillFromHistory(' + idx + ')">' +
                '<div class="h-time">' + dateStr + ' ' + timeStr + '</div>' +
                '<div class="h-endpoint">' + entry.endpoint + '</div>' +
                '<div class="h-ips">' + ipsHtml + '</div>' +
                '</div>';
            }).join("");
          }
          function fillFromHistory(idx) {
            var history = loadHistory();
            var entry = history[idx];
            if (!entry) return;
            document.getElementById("endpoint").value = entry.endpoint;
            var container = document.getElementById("ip-inputs");
            container.innerHTML = "";
            for (var i = 0; i < entry.ips.length; i++) {
              var g = document.createElement("div");
              g.className = "ip-input-group";
              if (i === 0) {
                g.innerHTML = '<input type="text" name="ip_list" placeholder="192.168.x.x" class="ip-input" value="' + entry.ips[i] + '" required><button type="button" onclick="addIpInput()" class="btn-add">+</button>';
              } else {
                g.innerHTML = '<input type="text" name="ip_list" placeholder="192.168.x.x" class="ip-input" value="' + entry.ips[i] + '"><button type="button" onclick="removeIpInput(this)" class="btn-remove">-</button>';
              }
              container.appendChild(g);
            }
            window.scrollTo({ top: 0, behavior: "smooth" });
          }
          function clearHistory() {
            if (!confirm("Clear all history?")) return;
            localStorage.removeItem(HISTORY_KEY);
            renderHistory();
          }
          function handleEndpointSubmit(event) {
            event.preventDefault();
            var form = document.getElementById("endpoint-form");
            var btn = document.getElementById("btn-endpoint-submit");
            var btnText = btn.querySelector(".btn-text");
            var overlay = document.getElementById("endpoint-loading-overlay");
            var ipInputs = document.querySelectorAll('input[name="ip_list"]');
            var ipCount = 0;
            for (var i = 0; i < ipInputs.length; i++) { if (ipInputs[i].value.trim()) ipCount++; }
            var endpoint = document.getElementById("endpoint").value.trim();
            var ips = Array.from(ipInputs).map(function(inp) { return inp.value.trim(); }).filter(function(v) { return v; });
            saveHistory(endpoint, ips);
            btn.classList.add("loading");
            btn.disabled = true;
            btnText.textContent = "Writing config...";
            overlay.classList.add("active");
            document.getElementById("endpoint-loading-text").textContent = "Writing config to " + ipCount + " device(s)...";
            form.submit();
            return false;
          }
          renderHistory();
        </script>
      </body>
      </html>
    `);
  });

  app.post("/endpoint/submit", async (req, res) => {
    const rawIPs = req.body.ip_list;
    const endpoint = (req.body.endpoint || "").trim();
    const ipArray = [].concat(rawIPs || []);
    const finalIps = ipArray.map(function(ip) { return ip.trim(); }).filter(function(ip) { return ip !== ""; });

    if (finalIps.length === 0) return res.redirect("/endpoint");
    if (!endpoint) {
      return res.send('<html><head><meta name="viewport" content="width=device-width,initial-scale=1.0"></head><body style="font-family:sans-serif;padding:40px;background:#f4f4f9;"><div style="max-width:500px;margin:auto;background:#fff;padding:24px;border-radius:12px;"><p style="color:#dc3545;font-weight:600;">Please enter an API Endpoint.</p><button onclick="history.back()" style="margin-top:16px;padding:10px 20px;cursor:pointer;background:#6c757d;color:white;border:none;border-radius:5px;">&larr; Back</button></div></body></html>');
    }

    const format_config = JSON.stringify({ url: endpoint, enable: false, interval: 5 });

    const writeResults = [];
    for (const ip of finalIps) {
      try {
        // Read existing api.txt BEFORE writing (for before/after comparison)
        var oldEndpoint = null;
        try {
          oldEndpoint = await readRemoteFile(ip, "/api.txt");
        } catch(e) {
          oldEndpoint = null; // file may not exist yet
        }
        await runSshCommand(ip, format_config);
        writeResults.push({ ip: ip, writeOk: true, writeError: null, oldEndpoint: oldEndpoint, newEndpoint: format_config });
      } catch (err) {
        writeResults.push({ ip: ip, writeOk: false, writeError: getFriendlyError(err), oldEndpoint: null, newEndpoint: null });
      }
    }

    const data = Buffer.from(JSON.stringify({ ips: finalIps, writeResults: writeResults })).toString("base64");
    res.redirect("/endpoint/status?data=" + encodeURIComponent(data));
  });

  app.get("/endpoint/status", (req, res) => {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    let payload = {};
    try { payload = JSON.parse(Buffer.from(req.query.data, "base64").toString("utf8")); } catch (e) { return res.redirect("/endpoint"); }

    const ips = payload.ips || [];
    const writeResults = payload.writeResults || [];

    res.send(`
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Endpoint Status</title>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 24px 16px; background: #f4f4f9; }
          .container { max-width: 700px; margin: 0 auto; }
          h3 { color: #1a202c; font-size: 16px; margin: 0; }
          .status-item { margin-bottom: 12px; border-radius: 8px; overflow: hidden; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,0.06); }
          .status-header { padding: 10px 14px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
          .status-header.success { background: #d4edda; }
          .status-header.failed { background: #f8d7da; }
          .status-header .ip { font-weight: 600; font-size: 13px; }
          .status-header.success .ip { color: #155724; }
          .status-header.failed .ip { color: #721c24; }
          .status-header .badge { font-size: 11px; opacity: 0.7; margin-left: auto; }
          .write-badge { font-size: 10px; padding: 1px 6px; border-radius: 8px; margin-left: 4px; font-weight: 600; white-space: nowrap; }
          .write-badge.write-success { background: #d4edda; color: #155724; }
          .write-badge.write-failed { background: #f8d7da; color: #721c24; }
          .status-body { padding: 12px 14px; }
          .status-body .error-msg { color: #721c24; font-size: 13px; line-height: 1.5; }
          .compare-section { border-top: 1px solid #e9ecef; padding-top: 10px; margin-top: 8px; }
          .compare-title { font-size: 11px; font-weight: 700; color: #6366f1; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px; }
          .compare-row { display: flex; gap: 10px; margin-bottom: 8px; }
          .compare-box { flex: 1; min-width: 0; }
          .compare-label { font-size: 10px; font-weight: 600; color: #adb5bd; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px; }
          .compare-content { background: #f8f9fa; padding: 8px 10px; border-radius: 6px; border: 1px solid #e9ecef; font-size: 11px; white-space: pre-wrap; word-break: break-all; max-height: 120px; overflow-y: auto; color: #212529; line-height: 1.5; font-family: monospace; }
          .compare-content.empty { color: #adb5bd; font-style: italic; font-family: inherit; }
          .btn-back { padding: 10px 18px; cursor: pointer; background: #6c757d; color: white; border: none; border-radius: 6px; font-size: 13px; margin-top: 16px; width: 100%; }
          .btn-back:hover { background: #5a6268; }
          @media (max-width: 480px) {
            .status-header { flex-wrap: wrap; gap: 4px; }
            .compare-row { flex-direction: column; gap: 6px; }
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;flex-wrap:wrap;gap:8px;">
            <h3>Endpoint Results</h3>
          </div>
          <div id="status-list"></div>
          <button onclick="window.location.href='/endpoint'" class="btn-back">&larr; Back</button>
        </div>
        <script>
          var initialData = ${JSON.stringify({ ips: ips, writeResults: writeResults })};
          var statusList = document.getElementById("status-list");

          function escapeHtml(t) {
            if (t === null || t === undefined) return '';
            return String(t).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;");
          }

          function renderCards(results) {
            statusList.innerHTML = results.map(function(r) {
              if (r.writeOk === false) {
                return '<div class="status-item"><div class="status-header failed"><span class="ip">' + escapeHtml(r.ip) + '</span><span class="badge">FAILED</span></div><div class="status-body"><div class="error-msg">' + escapeHtml(r.writeError || "Unable to connect") + '</div></div></div>';
              }
              var writeBadge = '<span class="write-badge write-success">Write OK</span>';

              // Extract URL from JSON for display
              function extractUrl(jsonStr) {
                if (!jsonStr) return null;
                try {
                  var obj = JSON.parse(jsonStr);
                  return obj.url || null;
                } catch(e) {
                  // If not valid JSON, try to find url pattern
                  var m = jsonStr.match(/"url"\s*:\s*"([^"]+)"/);
                  return m ? m[1] : null;
                }
              }

              var beforeUrl = extractUrl(r.oldEndpoint);
              var afterUrl = extractUrl(r.newEndpoint);

              var compareHtml = '<div class="compare-section">' +
                '<div class="compare-row">' +
                  '<div class="compare-box">' +
                    '<div class="compare-label">Before</div>' +
                    '<div class="compare-content' + (beforeUrl ? '' : ' empty') + '">' + escapeHtml(beforeUrl || "No previous endpoint") + '</div>' +
                  '</div>' +
                  '<div class="compare-box">' +
                    '<div class="compare-label">After</div>' +
                    '<div class="compare-content' + (afterUrl ? '' : ' empty') + '">' + escapeHtml(afterUrl || "No data") + '</div>' +
                  '</div>' +
                '</div>' +
              '</div>';

              return '<div class="status-item">' +
                '<div class="status-header success"><span class="ip">' + escapeHtml(r.ip) + '</span>' + writeBadge + '<span class="badge">OK</span></div>' +
                '<div class="status-body">' + compareHtml + '</div>' +
              '</div>';
            }).join("");
          }

          var initialResults = initialData.ips.map(function(ip) {
            var wr = initialData.writeResults.find(function(w) { return w.ip === ip; });
            if (wr && wr.writeOk === false) return { ip: ip, writeOk: false, writeError: wr.writeError || "Unable to connect" };
            return { ip: ip, writeOk: true, writeError: null, oldEndpoint: wr ? wr.oldEndpoint : null, newEndpoint: wr ? wr.newEndpoint : null };
          });
          renderCards(initialResults);
        </script>
      </body>
      </html>
    `);
  });

};
