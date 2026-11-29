// Records every request that matched no rule and fell through to FINAL.
// Loaded by no-rule-log-shell.js. Keep this file pure ASCII:
// Surge evals the raw bytes fetched by httpClient without UTF-8 decoding,
// so non-ASCII comments break the script with a syntax error.
// Rule-eval context quirks (verified on Surge 6.100.0):
// - no function declarations at all (they kill the whole script silently);
// - var only, and no const/let name shared with the shell that eval's this.
// Record format: { h: host, t: firstMs, lt: lastMs, n: hits, p: port, v: scheme }
//
// v3 (2026-11-29): random one-shot hosts are merged instead of stored one by
// one. A host whose name looks machine generated (10-12 chars of lowercase
// letters+digits, rotating across com/net/jp/us/co) can never be expressed as
// a domain rule, and there were 581 of them among 898 records - enough to
// flush the useful entries out of an 8000-slot store. They now roll up into
// a single <<random>> entry that keeps the count and the last few samples, so
// nothing is lost and the TOP list stays readable.

var KEY_HOSTS   = "Chinamax_NoRule_Hosts";
var KEY_DISABLE = "Chinamax_NoRule_Disabled";
var DEFAULT_MAX = 8000;
var RANDOM_KEY  = "<<random>>";
var RANDOM_KEEP = 20;

// Only exclude things that would self-reference or carry no analysis value:
// 1. the script / rule-set download hosts themselves (recording them loops)
// 2. Surge's own services
var SKIP_SUFFIX = [
    "raw.githubusercontent.com", "cdn.jsdelivr.net", "github.com", "objects.githubusercontent.com",
    "adrules.top", "rule.kelee.one",
    "nssurge.com", "nssurge-inc.com", "surge-activation.com"
];

// A bare IP has no hostname to build a domain rule from.
var SKIP_IP = true;

var isIP = function (h) {
    if (!h) return true;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
    return h.indexOf(":") >= 0 && /^[0-9a-fA-F:.]+$/.test(h);
};

var isSkipped = function (h) {
    for (var i = 0; i < SKIP_SUFFIX.length; i++) {
        var s = SKIP_SUFFIX[i];
        if (h === s || h.slice(-(s.length + 1)) === "." + s) return true;
    }
    return false;
};

// Machine-generated host names seen rotating across short TLDs.
// Deliberately narrow: 10-12 lowercase alnum, no hyphen, and at least one
// digit OR no vowel at all. Real product hosts (cloudfront, duckduckgo) are
// longer or use hyphens and do not match.
// Impersonation names such as c1oudfront look machine-made too, so anything
// already covered by a pattern in the rule set is never merged away.
var NOT_RANDOM = [
    "c1oudfront", "c1oudflare", "c1oudnet", "91porn", "91selfie", "smartmail",
    "galaxyvipaff", "shvip888", "bjbxzxw", "ganyiwanghe", "tronmaster"
];

var isRandomHost = function (h) {
    var first = h.split(".")[0];
    if (first.length < 10 || first.length > 12) return false;
    if (!/^[a-z0-9]+$/.test(first)) return false;
    for (var j = 0; j < NOT_RANDOM.length; j++) {
        if (h.indexOf(NOT_RANDOM[j]) >= 0) return false;
    }
    var hasDigit = /[0-9]/.test(first);
    var vowels = (first.match(/[aeiou]/g) || []).length;
    return hasDigit || vowels <= 1;
};

// Reading $request explicitly keeps the engine from short-circuiting this
// source when it is eval'ed inside the shell script.
var req = (typeof $request !== "undefined") ? $request : null;

var out = { matched: true, policy: policy };

if (!req) {
    $done(out);
} else if ($persistentStore.read(KEY_DISABLE) === "1") {
    $done(out);
} else {
    var host = req.hostname || "";
    if (!host || (SKIP_IP && isIP(host)) || isSkipped(host)) {
        $done(out);
    } else {
        var now = Date.now();
        var db = {};
        try {
            var raw = $persistentStore.read(KEY_HOSTS);
            if (raw) db = JSON.parse(raw) || {};
        } catch (e) {
            db = {};
        }
        var key = isRandomHost(host) ? RANDOM_KEY : host;
        var rec = db[key];
        if (rec) {
            rec.n = (rec.n || 0) + 1;
            rec.lt = now;
            if (req.port) rec.p = Number(req.port) || rec.p;
            if (key === RANDOM_KEY) {
                if (!rec.s) rec.s = [];
                if (rec.s.indexOf(host) < 0) {
                    rec.s.push(host);
                    if (rec.s.length > RANDOM_KEEP) rec.s.shift();
                }
            }
        } else {
            db[key] = { h: key, t: now, lt: now, n: 1, p: Number(req.port) || 443, v: req.scheme || "" };
            if (key === RANDOM_KEY) db[key].s = [host];
        }
        var keys = Object.keys(db);
        if (keys.length > DEFAULT_MAX) {
            keys.sort(function (a, b) { return (db[a].lt || 0) - (db[b].lt || 0); });
            while (keys.length > DEFAULT_MAX) delete db[keys.shift()];
        }
        $persistentStore.write(JSON.stringify(db), KEY_HOSTS);
        $done(out);
    }
}
