module.exports = function registerDixellSettingsRoutes(app, runSshCommand) {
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

  // Unblock IP via Node-RED flow by calling the unblock API endpoint
  async function unblock(ipList) {
    console.log("[dixell-settings] ip_list:", ipList);
    const results = [];
    for (const ip of ipList) {
      try {
        const response = await require("axios").post(
          `http://${ip}:1880/dixell/unblock`,
          {},
          {
            headers: {
              "Content-Type": "application/json",
            },
            timeout: 15000,
          }
        );
        results.push({ ip, success: true, data: response.data });
        console.log(`[dixell-settings] unblock success for ${ip}:`, response.data);
      } catch (err) {
        const errMsg = err.response
          ? err.response.status + " " + JSON.stringify(err.response.data)
          : err.message;
        results.push({ ip, success: false, error: errMsg });
        console.error(`[dixell-settings] unblock failed for ${ip}:`, errMsg);
      }
    }
    return results;
  }

  app.get("/dixell-settings", (req, res) => {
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
        <title>Dixell Settings</title>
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
          .btn-submit { background: #6366f1; color: white; padding: 10px 24px; border: none; border-radius: 6px; cursor: pointer; font-size: 14px; font-weight: 600; display: inline-flex; align-items: center; gap: 8px; width: 100%; justify-content: center; }
          .btn-submit:disabled { background: #a0aec0; cursor: not-allowed; }
          .btn-submit .spinner { display: none; width: 14px; height: 14px; border: 2px solid rgba(255,255,255,0.3); border-top-color: #fff; border-radius: 50%; animation: spin 0.6s linear infinite; }
          .btn-submit.loading .spinner { display: inline-block; }
          .btn-back { background: #6c757d; color: white; padding: 8px 18px; border: none; border-radius: 4px; cursor: pointer; margin-bottom: 14px; margin-right: 8px; font-size: 13px; text-decoration: none; display: inline-block; }
          .button-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 16px; }
          .result-section { margin-top: 20px; }
          .result-item { margin-bottom: 10px; border-radius: 8px; overflow: hidden; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,0.06); }
          .result-header { padding: 10px 14px; display: flex; align-items: center; gap: 8px; }
          .result-header.success { background: #d4edda; }
          .result-header.failed { background: #f8d7da; }
          .result-header .ip { font-weight: 600; font-size: 13px; }
          .result-header.success .ip { color: #155724; }
          .result-header.failed .ip { color: #721c24; }
          .result-body { padding: 10px 14px; font-size: 12px; color: #495057; word-break: break-all; }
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
          <h2>Dixell Settings</h2>
          <form id="dixell-form" action="/dixell-settings/submit" method="POST" onkeydown="return event.key != 'Enter';">
            <p style="margin-bottom:10px; color:#555; font-size:13px;">Target devices:</p>
            <div id="ip-inputs">
              <div class="ip-input-group">
                <input type="text" name="ip_list" placeholder="192.168.x.x" class="ip-input" required>
                <button type="button" onclick="addIpInput()" class="btn-add">+</button>
              </div>
            </div>
            <div class="button-row">
              <button type="submit" class="btn-submit" id="btn-dixell-submit">
                <span class="spinner"></span>
                <span class="btn-text">Unblock</span>
              </button>
            </div>
          </form>
          <div id="result-section" class="result-section" style="display:none;">
            <h3 style="font-size:14px;color:#495057;margin-bottom:8px;">Results</h3>
            <div id="result-list"></div>
          </div>
        </div>
        <script>
          function addIpInput(){
            const c = document.getElementById("ip-inputs");
            const g = document.createElement("div");
            g.className = "ip-input-group";
            g.innerHTML = '<input type="text" name="ip_list" placeholder="192.168.x.x" class="ip-input"><button type="button" onclick="removeIpInput(this)" class="btn-remove">-</button>';
            c.appendChild(g);
          }
          function removeIpInput(b){ b.parentElement.remove(); }

          document.getElementById("dixell-form").addEventListener("submit", function(e){
            e.preventDefault();
            var btn = document.getElementById("btn-dixell-submit");
            var btnText = btn.querySelector(".btn-text");
            var overlay = document.getElementById("result-section");
            var resultList = document.getElementById("result-list");

            btn.classList.add("loading");
            btn.disabled = true;
            btnText.textContent = "Processing...";

            var formData = new FormData(e.target);
            var data = new URLSearchParams(formData).toString();

            fetch("/dixell-settings/submit", {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              body: data
            })
            .then(function(res){ return res.json(); })
            .then(function(json){
              btn.classList.remove("loading");
              btn.disabled = false;
              btnText.textContent = "Unblock";

              var results = json.results || [];
              resultList.innerHTML = results.map(function(r){
                var cls = r.success ? "success" : "failed";
                var badge = r.success ? "UNBLOCKED" : "FAILED";
                var body = r.success
                  ? JSON.stringify(r.data || {})
                  : (r.error || "Unknown error");
                return '<div class="result-item">' +
                  '<div class="result-header ' + cls + '">' +
                    '<span class="ip">' + r.ip + '</span>' +
                    '<span style="margin-left:auto;font-size:11px;opacity:0.7;">' + badge + '</span>' +
                  '</div>' +
                  '<div class="result-body">' + escapeHtml(body) + '</div>' +
                '</div>';
              }).join("");
              overlay.style.display = "block";

              if (results.length > 0 && results.every(function(r){ return r.success; })) {
                console.log("All devices unblocked successfully");
              }
            })
            .catch(function(err){
              btn.classList.remove("loading");
              btn.disabled = false;
              btnText.textContent = "Unblock";
              resultList.innerHTML = '<div class="result-item"><div class="result-header failed"><span class="ip">Error</span></div><div class="result-body">' + escapeHtml(err.message) + '</div></div>';
              overlay.style.display = "block";
            });
          });

          function escapeHtml(t) {
            if (t === null || t === '') return '';
            return String(t).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;");
          }
        </script>
      </body>
      </html>
    `);
  });

  app.post("/dixell-settings/submit", async (req, res) => {
    const rawIPs = req.body.ip_list;
    const ipList = [].concat(rawIPs || [])
      .map(function(ip) { return ip.trim(); })
      .filter(function(ip) { return ip !== ""; });

    if (ipList.length === 0) {
      return res.status(400).json({ error: "No IP addresses provided", results: [] });
    }

    const results = await unblock(ipList);
    res.json({ results: results });
  });

};
