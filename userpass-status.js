module.exports = function registerUserpassStatusRoutes(app) {

  app.get("/userpass/status", (req, res) => {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    let payload = {};
    try { payload = JSON.parse(Buffer.from(req.query.data, "base64").toString("utf8")); } catch { return res.redirect("/userpass"); }

    const hosts = payload.hosts || [];
    const deployResults = payload.deployResults || [];
    if (hosts.length === 0) return res.redirect("/userpass");

    res.send(`
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <meta http-equiv="Cache-Control" content="no-store, no-cache, must-revalidate">
        <meta http-equiv="Pragma" content="no-cache">
        <meta http-equiv="Expires" content="0">
        <title>Userpass Status</title>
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
          .deploy-badge { font-size: 10px; padding: 1px 6px; border-radius: 8px; margin-left: 4px; font-weight: 600; white-space: nowrap; }
          .deploy-badge.deploy-success { background: #d4edda; color: #155724; }
          .deploy-badge.deploy-failed { background: #f8d7da; color: #721c24; }
          .status-body { padding: 12px 14px; }
          .status-body .error-msg { color: #721c24; font-size: 13px; line-height: 1.5; }
          .compare-table { width: 100%; border-collapse: collapse; }
          .compare-table th { font-size: 10px; font-weight: 600; color: #adb5bd; text-transform: uppercase; letter-spacing: 0.5px; padding: 4px 8px; text-align: left; border-bottom: 1px solid #e9ecef; }
          .compare-table td { padding: 8px; font-size: 13px; font-family: monospace; border-bottom: 1px solid #f1f3f5; vertical-align: top; }
          .compare-table td.field { font-weight: 600; color: #495057; font-family: inherit; width: 80px; }
          .compare-table td.before { color: #721c24; }
          .compare-table td.after { color: #155724; }
          .compare-table tr:last-child td { border-bottom: none; }
          .empty-val { color: #adb5bd; font-style: italic; font-family: inherit; }
          .btn-back { padding: 10px 18px; cursor: pointer; background: #6c757d; color: white; border: none; border-radius: 6px; font-size: 13px; margin-top: 16px; width: 100%; }
          .btn-back:hover { background: #5a6268; }
          @media (max-width: 480px) {
            .status-header { flex-wrap: wrap; gap: 4px; }
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;flex-wrap:wrap;gap:8px;">
            <h3>Username &amp; Password Results</h3>
          </div>
          <div id="status-list"></div>
          <button onclick="window.location.href='/userpass'" class="btn-back">&larr; Back</button>
        </div>
        <script>
          var initialData = ${JSON.stringify({ hosts: hosts, deployResults: deployResults })};
          var statusList = document.getElementById("status-list");

          function escapeHtml(t) {
            if (t === null || t === undefined) return '';
            return String(t).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;");
          }

          function renderCards(results) {
            statusList.innerHTML = results.map(function(r) {
              if (r.deployOk === false) {
                return '<div class="status-item"><div class="status-header failed"><span class="ip">' + escapeHtml(r.ip) + '</span><span class="badge">FAILED</span></div><div class="status-body"><div class="error-msg">' + escapeHtml(r.deployError) + '</div></div></div>';
              }

              var deployBadge = '<span class="deploy-badge deploy-success">Deploy OK</span>';

              var beforeUser = r.oldUsername ? escapeHtml(r.oldUsername) : '<span class="empty-val">N/A</span>';
              var beforePass = r.oldPassword ? escapeHtml(r.oldPassword) : '<span class="empty-val">N/A</span>';
              var afterUser = r.newUsername ? escapeHtml(r.newUsername) : '-';
              var afterPass = r.newPassword ? escapeHtml(r.newPassword) : '-';

              var compareHtml = '<table class="compare-table">' +
                '<thead><tr><th></th><th>Before</th><th>After</th></tr></thead>' +
                '<tbody>' +
                  '<tr><td class="field">username</td><td class="before">' + beforeUser + '</td><td class="after">' + afterUser + '</td></tr>' +
                  '<tr><td class="field">password</td><td class="before">' + beforePass + '</td><td class="after">' + afterPass + '</td></tr>' +
                '</tbody>' +
              '</table>';

              return '<div class="status-item">' +
                '<div class="status-header success"><span class="ip">' + escapeHtml(r.ip) + '</span>' + deployBadge + '<span class="badge">OK</span></div>' +
                '<div class="status-body">' + compareHtml + '</div>' +
              '</div>';
            }).join("");
          }

          var initialResults = initialData.hosts.map(function(h) {
            var dr = initialData.deployResults.find(function(d) { return d.ip === h.ip; });
            if (dr && !dr.deployOk) return { ip: h.ip, deployOk: false, deployError: dr.deployError };
            return {
              ip: h.ip,
              deployOk: true,
              deployError: null,
              oldUsername: dr ? dr.oldUsername : null,
              oldPassword: dr ? dr.oldPassword : null,
              newUsername: dr ? dr.newUsername : null,
              newPassword: dr ? dr.newPassword : null,
            };
          });
          renderCards(initialResults);
        </script>
      </body>
      </html>
    `);
  });
};
