// Suppress SEA experimental & require() warnings
process.removeAllListeners("warning");
process.on("warning", (warn) => {
  if (
    warn.name === "ExperimentalWarning" ||
    warn.message.includes("require() provided to the main script")
  )
    return;
  console.warn(warn);
});

const express = require("express");
const path = require("path");
const { exec } = require("child_process");
const app = express();
const open = require("open");
const port = 4548;

const axios = require("axios");
const fs = require("fs");

const { Client } = require("ssh2");
const crypto = require("crypto");
const { SSH_CONFIG } = require("./config");

app.use(express.static("public"));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

const registerEndpointRoutes = require("./endpoint");

app.get("/", (req, res) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.set("Pragma", "no-cache");
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <meta http-equiv="Cache-Control" content="no-store, no-cache, must-revalidate">
      <meta http-equiv="Pragma" content="no-cache">
      <title>Hosting Tool</title>
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 40px 16px; background: #f4f4f9; display: flex; justify-content: center; align-items: center; min-height: 100vh; }
        .nav-card { background: #fff; border-radius: 12px; padding: 32px 24px; box-shadow: 0 2px 12px rgba(0,0,0,0.07); text-align: center; max-width: 480px; width: 100%; }
        h1 { color: #1a202c; margin-bottom: 6px; font-size: 20px; }
        .subtitle { color: #718096; margin-bottom: 24px; font-size: 13px; }
        .btn-nav { display: block; width: 100%; padding: 14px 20px; margin-bottom: 12px; border: 1px solid #e2e8f0; border-radius: 8px; background: #fff; cursor: pointer; text-decoration: none; color: #2d3748; font-size: 14px; font-weight: 600; transition: border-color 0.15s; }
        .btn-nav:hover { border-color: #6366f1; background: #f5f3ff; }
        .btn-nav .desc { font-size: 11px; color: #a0aec0; font-weight: 400; margin-top: 2px; }
        @media (max-width: 480px) {
          .nav-card { padding: 24px 16px; }
        }
      </style>
    </head>
    <body>
      <div class="nav-card">
        <h1>Hosting Tool</h1>
        <p class="subtitle">Select a tool</p>
        <a href="/userpass" class="btn-nav">
          Change Username &amp; Password
          <div class="desc">Update credentials on remote devices</div>
        </a>
        <a href="/endpoint" class="btn-nav">
          Change API Endpoint
          <div class="desc">Update API endpoint on remote devices</div>
        </a>
        <a href="/response-monitor" class="btn-nav">
          Response Monitor
          <div class="desc">Monitor device availability and response time</div>
        </a>
        <a href="/network-config" class="btn-nav">
          Network Configuration
          <div class="desc">Configure WAN interface - protocol, IP, gateway, DNS</div>
        </a>
        <a href="/port-forward" class="btn-nav">
          Port Forwarding
          <div class="desc">Manage port forwarding firewall rules</div>
        </a>
      </div>
    </body>
    </html>
  `);
});

app.get("/userpass", (req, res) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.set("Pragma", "no-cache");
  res.send(`
    <html>
    <head>
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <meta http-equiv="Cache-Control" content="no-store, no-cache, must-revalidate">
      <meta http-equiv="Pragma" content="no-cache">
      <title>Change Username &amp; Password</title>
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
        @keyframes spin { to { transform: rotate(360deg); } }
        .btn-back { background: #6c757d; color: white; padding: 8px 18px; border: none; border-radius: 4px; cursor: pointer; margin-bottom: 14px; margin-right: 8px; font-size: 13px; text-decoration: none; display: inline-block; }
        .btn-csv { background: #28a745; color: white; padding: 8px 18px; border: none; border-radius: 4px; cursor: pointer; font-size: 13px; }
        .button-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 8px; }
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
        .history-item .h-ips { font-size: 11px; color: #6c757d; }
        .history-item .h-ips span { display: inline-block; background: #f1f3f5; padding: 1px 6px; border-radius: 3px; margin: 2px; font-size: 11px; }
        .history-item .h-cred { font-size: 11px; color: #495057; margin-top: 3px; }
        .history-item .h-reuse { position: absolute; top: 12px; right: 14px; font-size: 10px; color: #6366f1; font-weight: 600; }
        .history-empty { text-align: center; padding: 24px; color: #adb5bd; font-size: 12px; }
        .loading-overlay { display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 2000; justify-content: center; align-items: center; }
        .loading-overlay.active { display: flex; }
        .loading-box { background: #fff; border-radius: 12px; padding: 28px 36px; text-align: center; box-shadow: 0 4px 24px rgba(0,0,0,0.15); max-width: 300px; width: 90%; }
        .loading-spinner { width: 40px; height: 40px; border: 3px solid #e9ecef; border-top-color: #6366f1; border-radius: 50%; animation: spin 0.8s linear infinite; margin: 0 auto 12px; }
        .loading-text { font-size: 14px; font-weight: 600; color: #1a202c; margin-bottom: 4px; }
        .loading-subtext { font-size: 11px; color: #6c757d; }
        @media (max-width: 480px) {
          .ip-input-group { flex-wrap: wrap; gap: 4px; }
          .ip-input { flex: 1 1 100%; font-size: 16px; }
          .button-row { flex-direction: column; align-items: stretch; }
        }
      </style>
    </head>
    <body>
      <div class="container">
        <a href="/" class="btn-back">&larr; Back</a>
        <h2>Change Username &amp; Password</h2>
        <form id="userpass-form" action="/userpass/submit" method="POST" onkeydown="return event.key != 'Enter';" onsubmit="return handleUserpassSubmit(event);">
          <p style="margin-bottom:10px; color:#555; font-size:13px;">Target devices:</p>
          <div id="ip-inputs">
            <div class="ip-input-group">
              <input type="text" name="ip_list[]" placeholder="192.168.x.x" class="ip-input" required>
              <input type="text" name="username[]" placeholder="username" class="ip-input" required>
              <input type="text" name="password[]" placeholder="password" class="ip-input" required>
              <button type="button" onclick="removeIpInput(this)" class="btn-remove">-</button>
            </div>
          </div>
          <div class="button-row">
            <button type="button" onclick="addIpInput()" class="btn-add">+ Add IP</button>
            <button type="button" onclick="openCsvPopup()" class="btn-csv">Import CSV</button>
            <button type="submit" class="btn-submit" id="btn-submit"><span class="spinner"></span><span class="btn-text">Submit</span></button>
          </div>
        </form>
      </div>

      <div id="loading-overlay" class="loading-overlay">
        <div class="loading-box">
          <div class="loading-spinner"></div>
          <div class="loading-text" id="loading-text">Deploying...</div>
          <div class="loading-subtext" id="loading-subtext">Please wait</div>
        </div>
      </div>

      <div id="csv-popup" class="popup-overlay" onclick="closeCsvPopupOutside(event)">
        <div class="popup-box" onclick="event.stopPropagation()">
          <button class="close-btn" onclick="closeCsvPopup()">&times;</button>
          <h3>Import CSV File</h3>
          <p>Select a CSV file to auto-fill the form.</p>
          <div class="format-hint">
            <strong>Format:</strong> ip,username,password (one per line)<br>
            <strong>Example:</strong><br>
            192.168.1.1,admin,mypassword<br>
            192.168.1.2,root,secret123
          </div>
          <div class="file-drop-zone" id="drop-zone" onclick="document.getElementById('csv-file').click()">
            <div class="drop-text">
              <strong>Click to select</strong> or drag a CSV file here
            </div>
            <div class="file-name" id="file-name"></div>
          </div>
          <input type="file" id="csv-file" accept=".csv,.txt" onchange="handleFileSelect(event)">
          <button class="btn-upload" id="btn-upload" onclick="parseCsvFile()" disabled>Upload &amp; Fill</button>
          <div id="upload-status" class="upload-status"></div>
        </div>
      </div>

      <div class="history-section">
        <div class="history-title">
          <span>History</span>
          <button class="history-clear" onclick="clearUserpassHistory()">Clear all</button>
        </div>
        <div id="userpass-history-list" class="history-list"></div>
      </div>

      <script>
        function addIpInput(){
          const container = document.getElementById("ip-inputs");
          const newGroup = document.createElement("div");
          newGroup.className = "ip-input-group";
          newGroup.innerHTML = '<input type="text" name="ip_list[]" placeholder="192.168.x.x" class="ip-input" required><input type="text" name="username[]" placeholder="username" class="ip-input" required><input type="text" name="password[]" placeholder="password" class="ip-input" required><button type="button" onclick="removeIpInput(this)" class="btn-remove">-</button>';
          container.appendChild(newGroup);
        }
        function removeIpInput(button){
          button.parentElement.remove();
        }

        let selectedFile = null;

        function openCsvPopup(){
          document.getElementById("csv-popup").classList.add("active");
          selectedFile = null;
          document.getElementById("file-name").textContent = "";
          document.getElementById("btn-upload").disabled = true;
          const s = document.getElementById("upload-status");
          s.textContent = "";
          s.className = "upload-status";
        }
        function closeCsvPopup(){
          document.getElementById("csv-popup").classList.remove("active");
          selectedFile = null;
          document.getElementById("file-name").textContent = "";
          document.getElementById("btn-upload").disabled = true;
          const s = document.getElementById("upload-status");
          s.textContent = "";
          s.className = "upload-status";
        }
        function closeCsvPopupOutside(event){
          if (event.target === document.getElementById("csv-popup")) closeCsvPopup();
        }
        function handleFileSelect(event){
          const file = event.target.files[0];
          if (file) {
            selectedFile = file;
            document.getElementById("file-name").textContent = file.name;
            document.getElementById("btn-upload").disabled = false;
          }
        }

        const dropZone = document.getElementById("drop-zone");
        dropZone.addEventListener("dragover", function(e){ e.preventDefault(); this.classList.add("dragover"); });
        dropZone.addEventListener("dragleave", function(e){ e.preventDefault(); this.classList.remove("dragover"); });
        dropZone.addEventListener("drop", function(e){
          e.preventDefault();
          this.classList.remove("dragover");
          const file = e.dataTransfer.files[0];
          if (file) {
            selectedFile = file;
            document.getElementById("file-name").textContent = file.name;
            document.getElementById("btn-upload").disabled = false;
          }
        });

        function parseCsvFile(){
          const statusEl = document.getElementById("upload-status");
          if (!selectedFile) {
            statusEl.textContent = "Please select a CSV file first.";
            statusEl.className = "upload-status error";
            return;
          }
          const reader = new FileReader();
          reader.onload = function(e){
            const raw = e.target.result.trim();
            if (!raw) { statusEl.textContent = "File is empty."; statusEl.className = "upload-status error"; return; }
            const lines = raw.split("\\n").map(l => l.trim()).filter(Boolean);
            const rows = [];
            for (let i = 0; i < lines.length; i++) {
              const parts = lines[i].split(",");
              if (parts.length < 3) { statusEl.textContent = "Line " + (i+1) + " is invalid. Expected: ip,username,password"; statusEl.className = "upload-status error"; return; }
              const ip = parts[0].trim();
              const username = parts[1].trim();
              const password = parts.slice(2).join(",").trim();
              if (!ip || !username || !password) { statusEl.textContent = "Line " + (i+1) + " has empty fields."; statusEl.className = "upload-status error"; return; }
              rows.push({ ip, username, password });
            }
            const container = document.getElementById("ip-inputs");
            container.innerHTML = "";
            for (const row of rows) {
              const newGroup = document.createElement("div");
              newGroup.className = "ip-input-group";
              newGroup.innerHTML = '<input type="text" name="ip_list[]" placeholder="192.168.x.x" class="ip-input" value="' + row.ip + '"><input type="text" name="username[]" placeholder="username" class="ip-input" value="' + row.username + '"><input type="text" name="password[]" placeholder="password" class="ip-input" value="' + row.password + '"><button type="button" onclick="removeIpInput(this)" class="btn-remove">-</button>';
              container.appendChild(newGroup);
            }
            statusEl.textContent = "Filled " + rows.length + " entries.";
            statusEl.className = "upload-status success";
            setTimeout(closeCsvPopup, 800);
          };
          reader.onerror = function(){ statusEl.textContent = "Read error."; statusEl.className = "upload-status error"; };
          reader.readAsText(selectedFile);
        }

        const USERPASS_HISTORY_KEY = "userpass_history";
        const MAX_USERPASS_HISTORY = 20;

        function saveUserpassHistory(entries) {
          try {
            var history = JSON.parse(localStorage.getItem(USERPASS_HISTORY_KEY) || "[]");
            history.unshift({ time: Date.now(), entries: entries });
            if (history.length > MAX_USERPASS_HISTORY) history = history.slice(0, MAX_USERPASS_HISTORY);
            localStorage.setItem(USERPASS_HISTORY_KEY, JSON.stringify(history));
          } catch(e) {}
        }

        function loadUserpassHistory() {
          try { return JSON.parse(localStorage.getItem(USERPASS_HISTORY_KEY) || "[]"); } catch(e) { return []; }
        }

        function renderUserpassHistory() {
          var list = document.getElementById("userpass-history-list");
          var history = loadUserpassHistory();
          if (history.length === 0) { list.innerHTML = '<div class="history-empty">No history yet.</div>'; return; }
          list.innerHTML = history.map(function(entry, idx) {
            var d = new Date(entry.time);
            var dateStr = d.toLocaleDateString("th-TH", { year: "numeric", month: "short", day: "numeric" });
            var timeStr = d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
            var ipsHtml = entry.entries.map(function(e) { return "<span>" + e.ip + "</span>"; }).join("");
            var firstCred = entry.entries.length > 0 ? entry.entries[0].username : "";
            var credText = entry.entries.length + " device(s) -- user: " + firstCred + (entry.entries.length > 1 ? " ..." : "");
            return '<div class="history-item" onclick="fillUserpassFromHistory(' + idx + ')">' +
              '<div class="h-time">' + dateStr + ' ' + timeStr + '</div>' +
              '<div class="h-ips">' + ipsHtml + '</div>' +
              '<div class="h-cred">' + credText + '</div>' +
              '<div class="h-reuse">click to reuse</div>' +
              '</div>';
          }).join("");
        }

        function fillUserpassFromHistory(idx) {
          var history = loadUserpassHistory();
          var entry = history[idx];
          if (!entry) return;
          var container = document.getElementById("ip-inputs");
          container.innerHTML = "";
          for (var i = 0; i < entry.entries.length; i++) {
            var e = entry.entries[i];
            var newGroup = document.createElement("div");
            newGroup.className = "ip-input-group";
            newGroup.innerHTML = '<input type="text" name="ip_list[]" placeholder="192.168.x.x" class="ip-input" value="' + e.ip + '"' + (i === 0 ? ' required' : '') + '><input type="text" name="username[]" placeholder="username" class="ip-input" value="' + e.username + '"' + (i === 0 ? ' required' : '') + '><input type="text" name="password[]" placeholder="password" class="ip-input" value="' + e.password + '"' + (i === 0 ? ' required' : '') + '><button type="button" onclick="removeIpInput(this)" class="btn-remove">-</button>';
            container.appendChild(newGroup);
          }
          window.scrollTo({ top: 0, behavior: "smooth" });
        }

        function clearUserpassHistory() {
          if (!confirm("Clear all history?")) return;
          localStorage.removeItem(USERPASS_HISTORY_KEY);
          renderUserpassHistory();
        }

        function handleUserpassSubmit(event) {
          event.preventDefault();
          var form = document.getElementById("userpass-form");
          var btn = document.getElementById("btn-submit");
          var btnText = btn.querySelector(".btn-text");
          var overlay = document.getElementById("loading-overlay");
          var ipInputs = document.querySelectorAll('input[name="ip_list[]"]');
          var userInputs = document.querySelectorAll('input[name="username[]"]');
          var passInputs = document.querySelectorAll('input[name="password[]"]');
          var ipCount = 0;
          var historyEntries = [];
          for (var i = 0; i < ipInputs.length; i++) {
            var ip = ipInputs[i].value.trim();
            var username = userInputs[i] ? userInputs[i].value.trim() : "";
            var password = passInputs[i] ? passInputs[i].value.trim() : "";
            if (ip) { ipCount++; historyEntries.push({ ip: ip, username: username, password: password }); }
          }
          if (historyEntries.length > 0) saveUserpassHistory(historyEntries);
          btn.classList.add("loading");
          btn.disabled = true;
          btnText.textContent = "Deploying...";
          overlay.classList.add("active");
          document.getElementById("loading-text").textContent = "Deploying to " + ipCount + " device(s)...";
          document.getElementById("loading-subtext").textContent = "This may take a while";
          form.submit();
          return false;
        }

        renderUserpassHistory();
      </script>
    </body>
    </html>
  `);
});

app.post("/userpass/submit", async (req, res) => {
  const ipList = []
    .concat(req.body["ip_list[]"] || req.body.ip_list || [])
    .map((s) => s.trim())
    .filter(Boolean);
  const usernames = []
    .concat(req.body["username[]"] || req.body.username || [])
    .map((s) => s.trim());
  const passwords = []
    .concat(req.body["password[]"] || req.body.password || [])
    .map((s) => s.trim());

  if (ipList.length === 0) return res.redirect("/userpass");

  const hosts = ipList.map((ip, i) => ({
    ip,
    username: usernames[i] || "",
    password: passwords[i] || "",
  }));

  const deployResults = [];
  for (const host of hosts) {
    const format_payload = {
      "144d0193.286cce": { user: host.username, password: host.password },
    };
    try {
      const credData = await connected(host.ip, format_payload);
      // Extract old username/password from decrypted old cred content
      var oldUsername = null,
        oldPassword = null;
      if (credData.oldCred) {
        try {
          var oldCredObj = JSON.parse(credData.oldCred);
          // Find the first credential entry (key like "144d0193.286cce")
          var oldKeys = Object.keys(oldCredObj);
          if (oldKeys.length > 0) {
            var oldEntry = oldCredObj[oldKeys[0]];
            if (oldEntry && typeof oldEntry === "object") {
              oldUsername = oldEntry.user || null;
              oldPassword = oldEntry.password || null;
            }
          }
        } catch (e) {
          /* old cred not parseable */
        }
      }
      deployResults.push({
        ip: host.ip,
        deployOk: true,
        deployError: null,
        oldCred: credData.oldCred,
        newCred: credData.newCred,
        oldUsername: oldUsername,
        oldPassword: oldPassword,
        newUsername: host.username,
        newPassword: host.password,
      });
      console.log("[" + host.ip + "] deploy success");
    } catch (err) {
      var friendlyMsg = err.message;
      if (err.message.includes("ECONNREFUSED"))
        friendlyMsg = "Connection refused -- check IP address";
      else if (err.message.includes("Timed out"))
        friendlyMsg = "Connection timed out -- retry";
      else if (
        err.message.includes("ETIMEDOUT") ||
        err.message.includes("TIMEOUT")
      )
        friendlyMsg = "Connection timed out -- retry";
      else if (err.message.includes("ENOTFOUND"))
        friendlyMsg = "Host not found -- check IP address";
      else if (err.message.includes("ECONNRESET"))
        friendlyMsg = "Connection reset -- retry";
      else if (err.message.includes("EHOSTUNREACH"))
        friendlyMsg = "Host unreachable";
      else if (err.message.includes("ECONNABORTED"))
        friendlyMsg = "Connection aborted";
      deployResults.push({
        ip: host.ip,
        deployOk: false,
        deployError: friendlyMsg,
        oldCred: null,
        newCred: null,
        oldUsername: null,
        oldPassword: null,
        newUsername: host.username,
        newPassword: host.password,
      });
    }
  }

  const data = Buffer.from(
    JSON.stringify({ hosts: hosts, deployResults: deployResults }),
  ).toString("base64");
  res.redirect("/userpass/status?data=" + encodeURIComponent(data));
});

const registerUserpassStatusRoutes = require("./userpass-status");
registerUserpassStatusRoutes(app);

registerEndpointRoutes(app, runSshCommand);

const registerResponseMonitorRoutes = require("./response-monitor");
registerResponseMonitorRoutes(app);

const registerNetworkConfigRoutes = require("./network-config");
registerNetworkConfigRoutes(app, runSshCommand);

const registerPortForwardRoutes = require("./port-forward");
registerPortForwardRoutes(app, runSshCommand);

const registerDixellSettingsRoutes = require("./dixell-settings");
registerDixellSettingsRoutes(app, runSshCommand);

function connected(ip, formatPayload) {
  return new Promise((resolve, reject) => {
    const sshConn = new Client();

    const timeout = setTimeout(() => {
      sshConn.destroy();
      reject(new Error("Timeout (30s)"));
    }, 30000);

    sshConn
      .on("ready", () => {
        // Read runtime.json for credential secret
        sshConn.exec("cat /.node-red/.config.runtime.json", (err, stream) => {
          if (err) {
            clearTimeout(timeout);
            sshConn.end();
            return reject(err);
          }
          let output = "";
          stream.on("data", (data) => {
            output += data.toString();
          });
          stream.stderr.on("data", (data) => {
            console.error("STDERR:", data.toString());
          });
          stream.on("close", () => {
            clearTimeout(timeout);
            let runtimeCred;
            try {
              const runtimeJson = JSON.parse(output.trim());
              runtimeCred = runtimeJson._credentialSecret;
            } catch {
              console.error("[runtime.json parse error]", output);
            }
            if (!runtimeCred) {
              sshConn.end();
              return reject(
                new Error("No _credentialSecret found in runtime.json"),
              );
            }

            const remotePath = "/.node-red/flows_FriendlyWrt_cred.json";

            // Read existing cred file BEFORE writing (for before/after comparison)
            sshConn.exec(
              "cat '" + remotePath + "' 2>/dev/null",
              (readErr, readStream) => {
                let oldCredContent = null;
                if (!readErr && readStream) {
                  let readOutput = "";
                  readStream.on("data", (d) => {
                    readOutput += d.toString();
                  });
                  readStream.on("close", () => {
                    oldCredContent = readOutput.trim() || null;
                    proceedWrite();
                  });
                } else {
                  proceedWrite();
                }

                function proceedWrite() {
                  const payloadJson = JSON.stringify(formatPayload);
                  const secret = crypto
                    .createHash("sha256")
                    .update(runtimeCred)
                    .digest();

                  // Helper: decrypt AES-256-CTR encrypted credential content
                  // Must be inside proceedWrite() to access `secret` via closure
                  function decryptCred(encryptedStr) {
                    try {
                      if (!encryptedStr) return null;
                      const parsed = JSON.parse(encryptedStr);
                      const data = parsed.$ || encryptedStr;
                      const ivHex = data.substring(0, 32);
                      const ctBase64 = data.substring(32);
                      const iv = Buffer.from(ivHex, "hex");
                      const ct = Buffer.from(ctBase64, "base64");
                      const decipher = crypto.createDecipheriv(
                        "aes-256-ctr",
                        secret,
                        iv,
                      );
                      const decrypted = Buffer.concat([
                        decipher.update(ct),
                        decipher.final(),
                      ]);
                      return decrypted.toString("utf8");
                    } catch (e) {
                      return null;
                    }
                  }
                  const iv = crypto.randomBytes(16);
                  const cipher = crypto.createCipheriv(
                    "aes-256-ctr",
                    secret,
                    iv,
                  );
                  const encrypted =
                    iv.toString("hex") +
                    cipher.update(payloadJson, "utf8", "base64") +
                    cipher.final("base64");

                  const fileContent = JSON.stringify({ $: encrypted });

                  const writeTimeout = setTimeout(() => {
                    sshConn.destroy();
                    reject(new Error("Write Timeout (30s)"));
                  }, 30000);

                  runSshCommandWrite(ip, fileContent, remotePath)
                    .then(async () => {
                      clearTimeout(writeTimeout);
                      await deployFlow(ip);
                      sshConn.end();
                      resolve({
                        oldCred: oldCredContent
                          ? decryptCred(oldCredContent)
                          : null,
                        newCred: fileContent ? decryptCred(fileContent) : null,
                        oldCredRaw: oldCredContent,
                        newCredRaw: fileContent,
                      });
                    })
                    .catch((writeErr) => {
                      clearTimeout(writeTimeout);
                      console.error(`[${ip}] Write error:`, writeErr.message);
                      sshConn.end();
                      reject(writeErr);
                    });
                }
              },
            );
          });
        });
      })
      .on("error", (connErr) => {
        clearTimeout(timeout);
        reject(connErr);
      })
      .connect({
        host: ip,
        username: SSH_CONFIG.username,
        password: SSH_CONFIG.password,
        algorithms: SSH_CONFIG.algorithms,
      });
  });
}

async function deployFlow(ip) {
  try {
    const response = await axios.post(`http://${ip}:1880/flows`, [], {
      headers: {
        "Content-Type": "application/json",
        "Node-RED-Deployment-Type": "reload",
      },
    });
    console.log("Deploy Success", response.data);
  } catch (error) {
    console.error(
      "Deploy Failed",
      error.response
        ? error.response.status + " " + error.response.data
        : error.message,
    );
  }
}

function runSshCommandWrite(host, content, remotePath) {
  return new Promise((resolve, reject) => {
    const sshConn = new Client();
    const targetPath = remotePath || "/.node-red/flows_FriendlyWrt_cred.json";
    const targetDir = targetPath.substring(0, targetPath.lastIndexOf("/"));
    const timeout = setTimeout(() => {
      sshConn.destroy();
      reject(new Error("SSH Timeout (60s)"));
    }, 60000);

    sshConn.on("ready", () => {
      const mkdirCmd = `mkdir -p '${targetDir}'`;
      const writeCmd = `cat > '${targetPath}' <<'ENDOFFILE'\n${content}\nENDOFFILE`;
      const cmd = `${mkdirCmd} && ${writeCmd}`;
      sshConn.exec(cmd, (err, stream) => {
        if (err) {
          clearTimeout(timeout);
          sshConn.end();
          return reject(err);
        }
        let stdout = "",
          stderr = "";
        stream.on("data", (data) => {
          stdout += data.toString();
        });
        stream.stderr.on("data", (data) => {
          stderr += data.toString();
        });
        stream.on("close", (code) => {
          clearTimeout(timeout);
          sshConn.end();
          if (code !== 0)
            reject(
              new Error(`Write failed (exit ${code}): ${stderr || stdout}`),
            );
          else resolve();
        });
      });
    });
    sshConn.on("error", (connErr) => {
      clearTimeout(timeout);
      reject(connErr);
    });
    sshConn.connect({
      host: host,
      username: SSH_CONFIG.username,
      password: SSH_CONFIG.password,
      algorithms: SSH_CONFIG.algorithms,
    });
  });
}

function runSshCommand(host, configContent) {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    const timeout = setTimeout(() => {
      conn.destroy();
      reject(new Error("Overall Timeout (60s)"));
    }, 60000);

    conn.on("ready", () => {
      const remotePath = "/api.txt";
      const writeCmd =
        "cat > '" +
        remotePath +
        "' <<'ENDOFFILE'\n" +
        configContent +
        "\nENDOFFILE\necho 'written to " +
        remotePath +
        "'";
      conn.exec(writeCmd, (err, stream) => {
        if (err) {
          clearTimeout(timeout);
          conn.end();
          console.error("[" + host + "] exec error:", err.message);
          return reject(err);
        }
        let stdout = "",
          stderr = "";
        stream.on("data", (data) => {
          stdout += data.toString();
        });
        stream.stderr.on("data", (data) => {
          stderr += data.toString();
        });
        stream.on("close", (code) => {
          clearTimeout(timeout);
          if (code !== 0) {
            conn.end();
            reject(
              new Error(
                "Write failed (exit " + code + "): " + (stderr || stdout),
              ),
            );
            return;
          }
          conn.exec("cat '" + remotePath + "' 2>/dev/null", (err2, stream2) => {
            let fileContent = "";
            if (!err2 && stream2) {
              stream2.on("data", (d) => {
                fileContent += d.toString();
              });
              stream2.on("close", (code2) => {
                conn.end();
                if (code2 !== 0 || !fileContent.trim())
                  reject(new Error("File written but unreadable"));
                else {
                  console.log("[" + host + "] config written & verified");
                  resolve();
                }
              });
            } else {
              conn.end();
              resolve();
            }
          });
        });
      });
    });
    conn.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
    conn.on("close", () => {
      console.log(`[${host}] connection closed`);
    });
    conn.connect({
      host: host,
      port: 22,
      username: SSH_CONFIG.username,
      password: SSH_CONFIG.password,
      readyTimeout: 30000,
    });
  });
}

// --- Auto Firewall Check ---
function autoSetupFirewall() {
  const PORT = 4548;
  const RULE_NAME = `Hosting Tools Port ${PORT}`;
  exec("net session", (err) => {
    if (err) {
      // Not admin — self-elevate to open firewall
      console.log("[Firewall] Requesting Administrator privileges...");
      const exePath = process.execPath;
      exec(
        `powershell -Command "Start-Process -FilePath '${exePath}' -ArgumentList '--setup-firewall' -Verb RunAs -Wait"`,
        (err2) => {
          if (err2) {
            console.log("[Firewall] Denied — please click 'Yes' on UAC prompt or run as Administrator manually");
          } else {
            console.log("[Firewall] Firewall opened successfully (via UAC)");
          }
        },
      );
      return;
    }
    exec(`netsh advfirewall firewall show name="${RULE_NAME}"`, (err2) => {
      if (!err2) { console.log("[Firewall] Rule already exists — OK"); return; }
      exec(
        `netsh advfirewall firewall add rule name="${RULE_NAME}" dir=in action=allow protocol=TCP localport=${PORT} profile=any description="Allow Hosting Tools web interface"`,
        (err3) => {
          if (err3) { console.log("[Firewall] Failed to add rule:", err3.message); return; }
          console.log("[Firewall] Port " + PORT + " opened successfully");
          exec(`powershell -Command "Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Public' } | Set-NetConnectionProfile -NetworkCategory Private"`, () => {});
        },
      );
    });
  });
}

// Handle --setup-firewall flag (called via self-elevation)
if (process.argv.includes("--setup-firewall")) {
  const RULE_NAME = "Hosting Tools Port 4548";
  exec(
    `netsh advfirewall firewall add rule name="${RULE_NAME}" dir=in action=allow protocol=TCP localport=4548 profile=any description="Allow Hosting Tools web interface"`,
    (err) => {
      if (err) {
        console.log("[Firewall] Rule may already exist or error:", err.message);
      } else {
        console.log("[Firewall] Port 4548 opened successfully");
      }
      exec(`powershell -Command "Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Public' } | Set-NetConnectionProfile -NetworkCategory Private"`, () => {
        setTimeout(() => process.exit(0), 2000);
      });
    },
  );
} else {
  autoSetupFirewall();
  app.listen(port, "0.0.0.0", async () => {
    console.log(`Tool running at http://0.0.0.0:${port}`);
    try {
      if (process.stdout.isTTY || process.env.SESSIONNAME === "Console") {
        await open(`http://localhost:${port}`);
      }
    } catch (er) {
      console.log(`เปิด Browser ไปที่ http://<IP>:${port}`);
    }
  });
}
