// GM API シム（WKWebView ラッパー用）
//
// userscript/gemini-meter.user.js は末尾で
//   })(typeof GM !== 'undefined' ? GM : null);
// と、グローバル GM があればそれを US として使う。Safari + Userscripts では
// 拡張が GM を用意するが、WKWebView にはないので、このシムが同じ形の
// GM オブジェクトを定義し、実処理はネイティブ側（GMBridge.swift）へ
// webkit.messageHandlers 経由で委譲する。
//
// 対応 API（userscript が使う分だけ）:
//   GM.getValue(key, defaultValue) -> Promise<value>
//   GM.setValue(key, value)        -> Promise<void>
//   GM.deleteValue(key)            -> Promise<void>
//   GM.xmlHttpRequest({method, url, headers, data, timeout,
//                      onload, onerror, ontimeout})
//
// このスクリプトは documentStart で注入される前提。
(function () {
  'use strict';
  if (window.GM && window.GM.__nativeBridge) return;

  var seq = 0;
  var pending = {}; // id -> {resolve, reject}

  // ネイティブ側から evaluateJavaScript で呼ばれる解決口。
  // payload は JSON 文字列: {ok: true, value: ...} / {ok: false, error: "...", timeout: bool}
  window.__gmBridgeResolve = function (id, payloadJson) {
    var entry = pending[id];
    if (!entry) return; // タイムアウト済み等は無視
    delete pending[id];
    var payload;
    try {
      payload = JSON.parse(payloadJson);
    } catch (e) {
      entry.reject(new Error('bridge: bad payload'));
      return;
    }
    if (payload && payload.ok) {
      entry.resolve(payload.value);
    } else {
      var err = new Error((payload && payload.error) || 'bridge error');
      if (payload && payload.timeout) err.timeout = true;
      entry.reject(err);
    }
  };

  function call(op, params) {
    return new Promise(function (resolve, reject) {
      var handler = window.webkit &&
        window.webkit.messageHandlers &&
        window.webkit.messageHandlers.gmBridge;
      if (!handler) {
        reject(new Error('bridge unavailable'));
        return;
      }
      var id = ++seq;
      pending[id] = { resolve: resolve, reject: reject };
      var msg = { id: id, op: op };
      for (var k in params) msg[k] = params[k];
      try {
        handler.postMessage(msg);
      } catch (e) {
        delete pending[id];
        reject(e);
      }
    });
  }

  window.GM = {
    __nativeBridge: true,

    getValue: function (key, defaultValue) {
      return call('getValue', { key: String(key) }).then(function (v) {
        return (v === null || v === undefined) ? defaultValue : v;
      });
    },

    setValue: function (key, value) {
      // value は JSON 化できる前提（userscript は me オブジェクトと数値のみ）
      return call('setValue', { key: String(key), value: value }).then(function () {});
    },

    deleteValue: function (key) {
      return call('deleteValue', { key: String(key) }).then(function () {});
    },

    xmlHttpRequest: function (opts) {
      var done = false;
      var timer = null;
      function finish(fn, arg) {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        if (typeof fn === 'function') fn(arg);
      }
      var timeoutMs = (typeof opts.timeout === 'number' && opts.timeout > 0)
        ? opts.timeout : 0;
      if (timeoutMs > 0) {
        timer = setTimeout(function () {
          finish(opts.ontimeout, { error: 'timeout' });
        }, timeoutMs);
      }
      call('xmlHttpRequest', {
        method: opts.method || 'GET',
        url: String(opts.url || ''),
        headers: opts.headers || {},
        data: (typeof opts.data === 'string') ? opts.data : null,
        timeout: timeoutMs
      }).then(function (r) {
        // userscript は r.responseText のみ参照する
        finish(opts.onload, {
          status: (r && r.status) || 0,
          responseText: (r && typeof r.responseText === 'string') ? r.responseText : '',
          finalUrl: (r && r.finalUrl) || String(opts.url || '')
        });
      }, function (err) {
        if (err && err.timeout) {
          finish(opts.ontimeout, { error: 'timeout' });
        } else {
          finish(opts.onerror, { error: String((err && err.message) || err) });
        }
      });
    }
  };
})();
