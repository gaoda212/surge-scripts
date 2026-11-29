// sentinel-cron.js - 随机域哨兵（Surge 内部 cron 版）
// 每天扫描 NETWORK-ERROR 里的"随机子域"域名，聚合后写入 persistentStore 与通知。
// 只做检测与告警，不修改 profile（Surge 的脚本内 HTTP API 不开放写入 profile）。
// 规则：只插在 [Script] 里，type=cron，cronexp="0 9 * * *"，wake-system=true。

var KEY_STATE   = "Chinamax_Sentinel_State";   // 最近一次结果
var KEY_HISTORY = "Chinamax_Sentinel_History"; // 最近 30 天汇总
var KEY_PENDING = "Chinamax_Sentinel_Pending"; // 待人工确认的候选规则
var RESERVED    = { invalid: 1, test: 1, example: 1, localhost: 1, local: 1 };
var MAX_PENDING = 40;

var now = Date.now();

var isRand = function (label) {
    if (!label) return null;
    if (/^[0-9]+$/.test(label)) return "纯数字";
    if (/^[0-9a-f]{20,}$/.test(label)) return "长hex";
    if (/^[0-9a-z]{10,}$/.test(label) && !/[aeiou]{2}/.test(label.slice(0, 6))) return "随机串";
    if (/^[0-9a-z]{10,}$/.test(label)) return "长随机串";  // 1aaa…bdcgslb / coelacanth 这类
    return null;
};

var registrable = function (host) {
    var p = host.split(".");
    if (p.length >= 3 && p[p.length - 1] === "cn" && /^(com|net|org|gov|edu)$/.test(p[p.length - 2])) {
        return p.slice(-3).join(".");
    }
    return p.slice(-2).join(".");
};

var finish = function (logText, pending, scanned, badCount) {
    var out = {
        at: now,
        scanned: scanned,
        bad: badCount,
        pending: pending,
        log: logText
    };
    $persistentStore.write(JSON.stringify(out), KEY_STATE);
    var hist = [];
    try { hist = JSON.parse($persistentStore.read(KEY_HISTORY) || "[]"); if (!Array.isArray(hist)) hist = []; } catch (e) { hist = []; }
    hist.push({ t: now, scanned: scanned, bad: badCount, newCandidates: pending.length });
    if (hist.length > 30) hist = hist.slice(-30);
    $persistentStore.write(JSON.stringify(hist), KEY_HISTORY);
    if (pending.length) $persistentStore.write(JSON.stringify(pending), KEY_PENDING);
    console.log("[sentinel] " + logText);
    if (pending.length) {
        $notification.post("哨兵：发现随机域", pending.length + " 个候选", pending.slice(0, 3).join("\n"));
    }
    $done();
};

$httpAPI("GET", "/v1/requests/recent", { limit: 500 }, function (resp) {
    var reqs = (resp && resp.requests) || [];
    var failed = {};
    var i, r, notes, n, m, host;
    for (i = 0; i < reqs.length; i++) {
        r = reqs[i];
        if (!r) continue;
        notes = r.notes || [];
        for (n = 0; n < notes.length; n++) {
            var note = String(notes[n]);
            m = note.match(/invalid for domain ([A-Za-z0-9._\-]+)/) || note.match(/DNS failed: ([A-Za-z0-9._\-]+),/);
            if (!m) continue;
            host = m[1].toLowerCase();
            if (host === "0.0.0.0" || host.length < 4) continue;
            failed[host] = (failed[host] || 0) + 1;
        }
    }

    // 按可注册域聚合 + 形态判定
    var groups = {};
    var hosts = Object.keys(failed);
    for (i = 0; i < hosts.length; i++) {
        host = hosts[i];
        var base = registrable(host);
        var label = (host === base) ? "" : host.slice(0, -(base.length + 1));
        var kind = isRand(label);
        if (!groups[base]) groups[base] = { base: base, rand: {}, normal: 0, hits: 0 };
        groups[base].hits += failed[host];
        if (kind) groups[base].rand[kind] = (groups[base].rand[kind] || 0) + 1;
        else groups[base].normal++;
    }

    var pending = [];
    var bases = Object.keys(groups);
    for (i = 0; i < bases.length; i++) {
        var g = groups[bases[i]];
        if (RESERVED[g.base.split(".").pop()]) continue;
        var samples = 0;
        for (var k in g.rand) if (g.rand.hasOwnProperty(k)) samples += g.rand[k];
        if (samples >= 2) {
            var kinds = Object.keys(g.rand).join("/");
            pending.push("DOMAIN-SUFFIX," + g.base + ",REJECT  (" + kinds + " " + samples + " 子域)");
        }
    }
    if (pending.length > MAX_PENDING) pending = pending.slice(0, MAX_PENDING);

    var text = "扫描请求 " + reqs.length + " 条，失败域名 " + hosts.length + " 个，候选 " + pending.length + " 个";
    finish(text, pending, reqs.length, hosts.length);
});
