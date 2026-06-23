const { Client } = require("ssh2");
const { SSH_CONFIG } = require("./config");

function registerResponseMonitorRoutes(app) {

  // ── SSH helper: read a remote file ──
  function readRemoteFile(host, remotePath) {
    return new Promise((resolve, reject) => {
      const conn = new Client();
      const timeout = setTimeout(() => {
        conn.destroy();
        reject(new Error("SSH Timeout (15s)"));
      }, 15000);

      conn.on("ready", () => {
        conn.exec("cat '" + remotePath + "'", (err, stream) => {
          if (err) {
            clearTimeout(timeout);
            conn.end();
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
            conn.end();
            if (code !== 0) {
              reject(
                new Error(
                  stderr || "File not found or empty (exit " + code + ")",
                ),
              );
            } else {
              resolve(stdout);
            }
          });
        });
      });
      conn.on("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
      conn.connect({
        host: host,
        port: 22,
        username: SSH_CONFIG.username,
        password: SSH_CONFIG.password,
        algorithms: SSH_CONFIG.algorithms,
        readyTimeout: 10000,
      });
    });
  }

  // ── Translate raw error to user-friendly message ──
  function friendlyError(raw) {
    if (!raw) return "No response";
    var msg = raw.toString();
    if (
      /Timed out while waiting for handshake|ECONNREFUSED|ETEIMEDOUT|connect ETIMEDOUT/i.test(
        msg,
      )
    ) {
      return "Cannot connect to device (timeout)";
    }
    if (/ECONNRESET|Connection reset/i.test(msg)) {
      return "Connection refused by device";
    }
    if (
      /Authentication failed|All configured authentication methods failed/i.test(
        msg,
      )
    ) {
      return "SSH authentication failed";
    }
    if (/getaddrinfo ENOTFOUND|ECONNREFUSED/i.test(msg)) {
      return "Device not found on network";
    }
    if (/File not found|No such file/i.test(msg)) {
      return "File not found on device";
    }
    if (/SSH Timeout/i.test(msg)) {
      return "Connection timeout";
    }
    // Fallback: trim very long messages
    if (msg.length > 80) return msg.substring(0, 80) + "…";
    return msg;
  }

  // ── API: Read files from one IP ──
  app.get("/api/monitor/read/:ip", async (req, res) => {
    const ip = req.params.ip;
    const result = {
      ip,
      apiResponse: null,
      xwebResponse: null,
      apiError: null,
      xwebError: null,
    };

    try {
      result.apiResponse = await readRemoteFile(ip, "/apiresponse");
    } catch (e) {
      result.apiError = friendlyError(e.message);
    }
    try {
      result.xwebResponse = await readRemoteFile(ip, "/xwebresponse.txt");
    } catch (e) {
      result.xwebError = friendlyError(e.message);
    }

    res.json(result);
  });

  // ── Page: Response Monitor UI ──
  app.get("/response-monitor", (req, res) => {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.set("Pragma", "no-cache");
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <meta http-equiv="Cache-Control" content="no-store, no-cache, must-revalidate">
        <meta http-equiv="Pragma" content="no-cache">
        <title>Response Monitor</title>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 24px 16px; background: #f4f4f9; }
          .container { max-width: 960px; margin: 0 auto; }
          h2 { color: #1a202c; font-size: 20px; margin-bottom: 16px; }
          .btn-back { background: #6c757d; color: white; padding: 8px 18px; border: none; border-radius: 6px; cursor: pointer; margin-bottom: 16px; font-size: 13px; text-decoration: none; display: inline-block; }

          /* IP Manager */
          .ip-manager { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 18px; margin-bottom: 20px; }
          .ip-manager h3 { font-size: 14px; color: #4a5568; margin-bottom: 12px; }
          .ip-input-row { display: flex; gap: 8px; margin-bottom: 12px; }
          .ip-input-row input { flex: 1; padding: 9px 12px; border: 1px solid #cbd5e0; border-radius: 6px; font-size: 14px; outline: none; transition: border-color .15s; }
          .ip-input-row input:focus { border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,.15); }
          .btn-add { background: #6366f1; color: white; padding: 9px 18px; border: none; border-radius: 6px; cursor: pointer; font-size: 13px; font-weight: 500; white-space: nowrap; }
          .btn-add:hover { background: #4f46e5; }
          .ip-tags { display: flex; flex-wrap: wrap; gap: 8px; }
          .ip-tag { display: inline-flex; align-items: center; gap: 6px; background: #edf2f7; border: 1px solid #e2e8f0; border-radius: 20px; padding: 5px 14px; font-size: 13px; color: #2d3748; }
          .ip-tag .remove-btn { background: none; border: none; cursor: pointer; color: #a0aec0; font-size: 16px; line-height: 1; padding: 0; display: flex; align-items: center; justify-content: center; }
          .ip-tag .remove-btn:hover { color: #e53e3e; }
          .ip-tag.online { border-color: #48bb78; background: #f0fff4; }
          .ip-tag.offline { border-color: #fc8181; background: #fff5f5; }
          .ip-tag.checking { border-color: #ecc94b; background: #fffff0; }
          .ip-tag .dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
          .ip-tag.online .dot { background: #48bb78; }
          .ip-tag.offline .dot { background: #fc8181; }
          .ip-tag.checking .dot { background: #ecc94b; animation: pulse 1s ease-in-out infinite; }
          @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }

          /* Buttons */
          .button-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 20px; }
          .btn-fetch { background: #6366f1; color: white; padding: 10px 22px; border: none; border-radius: 6px; cursor: pointer; font-size: 14px; font-weight: 500; display: inline-flex; align-items: center; gap: 8px; }
          .btn-fetch:disabled { background: #a0aec0; cursor: not-allowed; }
          .btn-fetch .spinner { display: none; width: 14px; height: 14px; border: 2px solid rgba(255,255,255,0.3); border-top-color: #fff; border-radius: 50%; animation: spin 0.6s linear infinite; }
          .btn-fetch.loading .spinner { display: inline-block; }
          @keyframes spin { to { transform: rotate(360deg); } }
          .btn-clear { background: #e2e8f0; color: #4a5568; padding: 10px 16px; border: none; border-radius: 6px; cursor: pointer; font-size: 13px; font-weight: 500; }
          .btn-clear:hover { background: #cbd5e0; }

          /* Status bar */
          .status-bar { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 16px; margin-bottom: 14px; font-size: 13px; color: #4a5568; display: none; }
          .status-bar .ok { color: #48bb78; font-weight: 600; }
          .status-bar .fail { color: #fc8181; font-weight: 600; }

          /* Result cards */
          .results { display: flex; flex-direction: column; gap: 14px; }
          .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; }
          .card-header { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid #e2e8f0; }
          .card-header .status-dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
          .card-header .status-dot.online { background: #48bb78; }
          .card-header .status-dot.offline { background: #fc8181; }
          .card-header .status-dot.partial { background: #ecc94b; }
          .card-header .ip-label { font-weight: 600; font-size: 14px; color: #2d3748; }
          .card-header .badge { margin-left: auto; font-size: 11px; padding: 2px 8px; border-radius: 10px; font-weight: 500; }
          .card-header .badge.success { background: #f0fff4; color: #48bb78; border: 1px solid #c6f6d5; }
          .card-header .badge.error { background: #fff5f5; color: #fc8181; border: 1px solid #fed7d7; }
          .card-header .badge.partial { background: #fffff0; color: #d69e2e; border: 1px solid #fefcbf; }
          .card-body { padding: 0; }
          .file-section { border-bottom: 1px solid #f1f5f9; }
          .file-section:last-child { border-bottom: none; }
          .file-label { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; color: #a0aec0; padding: 8px 16px 4px; }
          .file-content { padding: 0 16px 12px; }
          .file-content pre { background: #f7fafc; border: 1px solid #edf2f7; border-radius: 6px; padding: 12px; font-size: 12px; line-height: 1.6; color: #2d3748; white-space: pre-wrap; word-break: break-all; max-height: 300px; overflow-y: auto; font-family: 'SF Mono', 'Fira Code', 'Consolas', monospace; margin: 0; }
          .file-error { display:flex; align-items:flex-start; gap:6px; color: #e53e3e; font-size: 12px; padding: 6px 8px; background:#fff5f5; border:1px solid #fed7d7; border-radius:6px; }
          .file-error .err-icon { flex-shrink:0; font-size:13px; margin-top:1px; }
          .file-error .err-text { flex:1; word-break:break-word; }
          .loading-placeholder { color: #a0aec0; font-size: 12px; font-style: italic; padding: 4px 0; }

          .empty-state { text-align: center; padding: 60px 16px; color: #a0aec0; font-size: 14px; }
          .empty-state .icon { font-size: 40px; margin-bottom: 10px; }

          @media (max-width: 480px) {
            .ip-input-row { flex-direction: column; }
            .button-row { flex-direction: column; align-items: stretch; }
          }
        </style>
      </head>
      <body>
        <div class="container">
          <a href="/" class="btn-back">&larr; Back</a>
          <h2>Response Monitor</h2>

          <!-- IP Manager -->
          <div class="ip-manager">
            <h3>Managed IPs</h3>
            <div class="ip-input-row">
              <input type="text" id="ip-input" placeholder="Enter IP address (e.g. 192.168.2.1)" onkeydown="if(event.key==='Enter')addIp()" />
              <button class="btn-add" onclick="addIp()">+ Add IP</button>
            </div>
            <div class="ip-tags" id="ip-tags"></div>
          </div>

          <!-- Action Buttons -->
          <div class="button-row">
            <button class="btn-fetch" id="btn-fetch" onclick="togglePolling()">
              <span class="spinner"></span>
              <span class="btn-text">Start Polling</span>
            </button>
            <button class="btn-clear" onclick="fetchAll()">Refresh Now</button>
            <button class="btn-clear" onclick="clearResults()">Clear Results</button>
          </div>

          <!-- Status -->
          <div class="status-bar" id="status-bar"></div>

          <!-- Results -->
          <div class="results" id="results"></div>
        </div>

        <script>
          let managedIps = [];

          // ── Helpers ──
          function escapeHtml(str) {
            if (str == null) return '';
            return String(str)
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;')
              .replace(/"/g, '&quot;');
          }

          // ── Add IP ──
          function addIp() {
            const input = document.getElementById('ip-input');
            const ip = input.value.trim();
            if (!ip) return;
            if (managedIps.includes(ip)) {
              alert('IP already exists');
              return;
            }
            managedIps.push(ip);
            input.value = '';
            renderIpTags();
          }

          // ── Remove IP ──
          function removeIp(ip) {
            if (!confirm('Remove ' + ip + '?')) return;
            managedIps = managedIps.filter(function(i) { return i !== ip; });
            renderIpTags();
          }

          // ── Render IP tags ──
          function renderIpTags() {
            const el = document.getElementById('ip-tags');
            if (managedIps.length === 0) {
              el.innerHTML = '<span style="color:#a0aec0;font-size:12px;">No IPs added yet. Add an IP above or deploy to devices from the main page.</span>';
              return;
            }
            el.innerHTML = managedIps.map(function(ip) {
              var safeId = ip.replace(/[.:]/g, '-');
              return '<span class="ip-tag" id="tag-' + safeId + '" data-ip="' + escapeHtml(ip) + '">' +
                '<span class="dot"></span>' +
                escapeHtml(ip) +
                '<button class="remove-btn" data-ip="' + escapeHtml(ip) + '">&times;</button>' +
              '</span>';
            }).join('');
          }

          // ── Set tag status ──
          function setTagStatus(ip, status) {
            var safeId = ip.replace(/[.:]/g, '-');
            var tag = document.getElementById('tag-' + safeId);
            if (tag) {
              tag.className = 'ip-tag ' + status;
            }
          }

          // ── Polling state ──
          var pollTimer = null;
          var pollIntervalMs = 60000; // 1 minute
          var isPolling = false;

          // ── Do a single fetch cycle ──
          async function fetchOnce() {
            if (managedIps.length === 0) return;

            var resultsEl = document.getElementById('results');
            var statusEl = document.getElementById('status-bar');

            // First run: render placeholders
            if (!isPolling || resultsEl.innerHTML === '') {
              resultsEl.innerHTML = managedIps.map(function(ip) {
                return renderCard(ip, 'checking', null);
              }).join('');
            }
            managedIps.forEach(function(ip) { setTagStatus(ip, 'checking'); });

            var promises = managedIps.map(function(ip, idx) {
              return fetch('/api/monitor/read/' + encodeURIComponent(ip))
                .then(function(r) { return r.json(); })
                .then(function(data) {
                  var tagState = (data.apiResponse && data.xwebResponse) ? 'online' : (data.apiResponse || data.xwebResponse) ? 'checking' : 'offline';
                  setTagStatus(ip, tagState);
                  replaceCard(idx, ip, data);
                  return data;
                })
                .catch(function(err) {
                  setTagStatus(ip, 'offline');
                  replaceCard(idx, ip, { ip: ip, apiError: err.message, xwebError: err.message });
                  return null;
                });
            });

            var outcomes = await Promise.all(promises);

            var successCount = outcomes.filter(function(o) { return o && (o.apiResponse || o.xwebResponse); }).length;
            var failCount = managedIps.length - successCount;
            var now = new Date();
            var timeStr = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            statusEl.innerHTML = '<span style="color:#a0aec0;">[' + timeStr + ']</span> Fetched <span class="ok">' + successCount + ' success</span>, <span class="fail">' + failCount + ' failed</span> out of ' + managedIps.length + ' device(s)';
            statusEl.style.display = 'block';
          }

          // ── Toggle polling ──
          function togglePolling() {
            var btn = document.getElementById('btn-fetch');
            var btnText = btn.querySelector('.btn-text');

            if (isPolling) {
              // Stop
              clearTimeout(pollTimer);
              pollTimer = null;
              isPolling = false;
              btn.classList.remove('loading');
              btnText.textContent = 'Start Polling';
            } else {
              // Start
              if (managedIps.length === 0) {
                alert('Please add at least one IP first.');
                return;
              }
              isPolling = true;
              btn.classList.add('loading');
              btnText.textContent = 'Stop Polling';

              // Immediate first fetch, then schedule repeats
              fetchOnce();
              scheduleNextPoll();
            }
          }

          function scheduleNextPoll() {
            if (!isPolling) return;
            pollTimer = setTimeout(function() {
              fetchOnce().then(function() {
                scheduleNextPoll();
              });
            }, pollIntervalMs);
          }

          // ── Fetch all (manual one-shot) ──
          async function fetchAll() {
            if (managedIps.length === 0) {
              alert('Please add at least one IP first.');
              return;
            }
            await fetchOnce();
          }

          // ── Format response content: detect JSON and render as clean fields ──
          function formatResponseContent(raw) {
            if (!raw || !raw.trim()) return '<em style="color:#a0aec0;">(empty)</em>';
            const trimmed = raw.trim();
            let jsonObj = null;
            try { jsonObj = JSON.parse(trimmed); } catch(e) { /* not JSON */ }
            if (jsonObj && typeof jsonObj === 'object') {
              const fields = Object.entries(jsonObj).map(function(entry) {
                var key = entry[0], val = entry[1];
                var displayVal;
                if (typeof val === 'number' || typeof val === 'boolean') {
                  displayVal = String(val);
                } else if (val === null) {
                  displayVal = 'null';
                } else if (typeof val === 'object') {
                  displayVal = JSON.stringify(val);
                } else {
                  displayVal = String(val);
                }

                var valColor = '#2d3748';
                var accentColor = '#e2e8f0';
                var badge = '';

                if (key.toLowerCase() === 'status') {
                  var num = Number(val);
                  if (num >= 200 && num < 300) {
                    valColor = '#276749'; accentColor = '#48bb78';
                    badge = '<span style="font-size:10px;font-weight:600;padding:1px 7px;border-radius:3px;background:#c6f6d5;color:#276749;margin-left:8px;">OK</span>';
                  } else if (num >= 400) {
                    valColor = '#9b2c2c'; accentColor = '#fc8181';
                    badge = '<span style="font-size:10px;font-weight:600;padding:1px 7px;border-radius:3px;background:#fed7d7;color:#9b2c2c;margin-left:8px;">ERROR</span>';
                  } else {
                    valColor = '#975a16'; accentColor = '#ecc94b';
                    badge = '<span style="font-size:10px;font-weight:600;padding:1px 7px;border-radius:3px;background:#fefcbf;color:#975a16;margin-left:8px;">WARN</span>';
                  }
                }

                return '<div style="display:flex;align-items:baseline;padding:8px 0;border-bottom:1px solid #f1f5f9;">' +
                  '<span style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:#718096;min-width:100px;flex-shrink:0;padding-left:12px;border-left:3px solid ' + accentColor + ';">' + escapeHtml(key) + '</span>' +
                  '<span style="font-size:13px;color:' + valColor + ';word-break:break-all;padding-left:16px;">' + escapeHtml(displayVal) + badge + '</span>' +
                '</div>';
              });

              return '<div style="background:#fff;border:1px solid #e2e8f0;border-radius:6px;overflow:hidden;">' + fields.join('') + '</div>';
            }
            // Not JSON — show as-is (escaped)
            return '<pre style="margin:0;">' + escapeHtml(trimmed) + '</pre>';
          }

          // ── Render a card (HTML string) ──
          function renderCard(ip, state, data) {
            const cardId = 'card-' + ip.replace(/[.:]/g, '-');
            if (state === 'checking') {
              return '<div class="card" id="' + cardId + '">' +
                '<div class="card-header">' +
                  '<span class="status-dot offline"></span>' +
                  '<span class="ip-label">' + escapeHtml(ip) + '</span>' +
                  '<span class="badge" style="background:#fffff0;color:#d69e2e;border:1px solid #fefcbf;">Loading...</span>' +
                '</div>' +
                '<div class="card-body">' +
                  '<div class="file-section"><div class="file-label">api response</div><div class="file-content"><div class="loading-placeholder">Reading...</div></div></div>' +
                  '<div class="file-section"><div class="file-label">xweb response</div><div class="file-content"><div class="loading-placeholder">Reading...</div></div></div>' +
                '</div>' +
              '</div>';
            }

            const hasApi = data && data.apiResponse != null;
            const hasXweb = data && data.xwebResponse != null;
            const allOk = hasApi && hasXweb;
            const anyOk = hasApi || hasXweb;
            const dotClass = allOk ? 'online' : anyOk ? 'partial' : 'offline';
            const badgeClass = allOk ? 'success' : anyOk ? 'partial' : 'error';
            const badgeText = allOk ? 'OK' : anyOk ? 'Partial' : 'Failed';

            return '<div class="card" id="' + cardId + '">' +
              '<div class="card-header">' +
                '<span class="status-dot ' + dotClass + '"></span>' +
                '<span class="ip-label">' + escapeHtml(ip) + '</span>' +
                '<span class="badge ' + badgeClass + '">' + badgeText + '</span>' +
              '</div>' +
              '<div class="card-body">' +
                '<div class="file-section"><div class="file-label">api response</div><div class="file-content">' +
                  (hasApi ? formatResponseContent(data.apiResponse) : '<div class="file-error">' + escapeHtml((data && data.apiError) || 'No response') + '</div>') +
                '</div></div>' +
                '<div class="file-section"><div class="file-label">xweb response</div><div class="file-content">' +
                  (hasXweb ? formatResponseContent(data.xwebResponse) : '<div class="file-error">' + escapeHtml((data && data.xwebError) || 'No response') + '</div>') +
                '</div></div>' +
              '</div>' +
            '</div>';
          }

          // ── Replace a card in the DOM ──
          function replaceCard(idx, ip, data) {
            const cardId = 'card-' + ip.replace(/[.:]/g, '-');
            const el = document.getElementById(cardId);
            if (el) {
              el.outerHTML = renderCard(ip, 'done', data);
            }
          }

          // ── Clear results ──
          function clearResults() {
            document.getElementById('results').innerHTML = '';
            document.getElementById('status-bar').style.display = 'none';
            managedIps.forEach(function(ip) { setTagStatus(ip, ''); });
          }

          // ── Event delegation for remove buttons ──
          document.getElementById('ip-tags').addEventListener('click', function(e) {
            var btn = e.target.closest('.remove-btn');
            if (!btn) return;
            var ip = btn.getAttribute('data-ip');
            if (ip) removeIp(ip);
          });

          // ── Init ──
          renderIpTags();
        </script>
      </body>
      </html>
    `);
  });
}

module.exports = registerResponseMonitorRoutes;
