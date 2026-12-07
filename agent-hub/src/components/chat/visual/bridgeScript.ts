/**
 * The Bee Flow bridge: the one script a show_visual frame runs (its policy admits only this script, by nonce). It never
 * reads anything the frame cannot already see, and it only POSTS to the chat; the chat decides (./frameMessages.ts):
 *
 *   {bf, type: 'size', height}                         the document's height, on load and whenever it changes
 *   {bf, type: 'link', href}                           a click on a link: the chat opens it, never the frame
 *   {bf, type: 'action', name, context, message?}      a click on a [data-bf-action] element, or on the submit
 *                                                      button of a <form data-bf-action> (its fields are the context)
 *
 * `bf` is the frame's channel token; the chat also checks that the message comes from this frame's own window.
 * Only trusted events count (the AI's markup has no script that could fake one anyway).
 */

/** The script's source for one frame. `channel` and `targetOrigin` are JSON-quoted into it. */
export function bridgeScript(channel: string, targetOrigin: string): string {
    return `(function () {
  var CH = ${JSON.stringify(channel)}, TO = ${JSON.stringify(targetOrigin)};
  var MAX = 40, MAXTEXT = 2000;
  function post(m) { m.bf = CH; try { window.parent.postMessage(m, TO); return true; } catch (e) { return false; /* the chat went away */ } }
  var last = -1;
  // The content's own height (the body's bottom edge plus its margin), not the root's scrollHeight, which is never
  // less than the frame itself and so would only ever let the frame grow.
  function size() {
    var b = document.body;
    var h = b ? Math.ceil(b.getBoundingClientRect().bottom + (parseFloat(getComputedStyle(b).marginBottom) || 0)) : document.documentElement.scrollHeight;
    if (h !== last) { last = h; post({ type: 'size', height: h }); }
  }
  function parseJson(raw) { try { return JSON.parse(raw); } catch (e) { return null; /* not JSON: no context */ } }
  function text(v) { return String(v == null ? '' : v).slice(0, MAXTEXT); }
  function contextOf(el) {
    var out = {}, raw = el.getAttribute('data-bf-context'), n = 0;
    var parsed = raw ? parseJson(raw) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (var k in parsed) {
        if (!Object.prototype.hasOwnProperty.call(parsed, k) || n >= MAX) continue;
        var v = parsed[k];
        if (v === null || typeof v === 'number' || typeof v === 'boolean') out[k] = v; else out[k] = text(v);
        n++;
      }
    }
    return out;
  }
  // The context and the fields share the MAX keys the chat accepts; more and it drops the whole message.
  function fieldsOf(form) {
    var out = contextOf(form);
    var els = form.elements;
    for (var i = 0; i < els.length; i++) {
      var f = els[i];
      if (!f.name || f.disabled) continue;
      if ((f.type === 'checkbox' || f.type === 'radio') && !f.checked) continue;
      if (!Object.prototype.hasOwnProperty.call(out, f.name) && Object.keys(out).length >= MAX) continue;
      out[f.name] = f.type === 'checkbox' && f.value === 'on' ? true : text(f.value);
    }
    return out;
  }
  function send(el, context) {
    var name = text(el.getAttribute('data-bf-action')).trim();
    if (!name) return;
    var m = { type: 'action', name: name, context: context };
    var said = el.getAttribute('data-bf-message');
    if (said) m.message = text(said);
    post(m);
  }
  document.addEventListener('click', function (e) {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    var act = e.target.closest('[data-bf-action]');
    // A sandbox without allow-forms never fires 'submit': a form is sent from the click on its submit button
    // (Enter in a field clicks that button too).
    var form = e.target.closest('form[data-bf-action]');
    var btn = e.target.closest('button, input[type="submit"]');
    if (form && btn && btn.type === 'submit' && !btn.hasAttribute('data-bf-action')) { e.preventDefault(); send(form, fieldsOf(form)); return; }
    if (act && act.tagName !== 'FORM') { e.preventDefault(); send(act, contextOf(act)); return; }
    var a = e.target.closest('a[href], area[href]');
    if (a) { e.preventDefault(); post({ type: 'link', href: text(a.href) }); }
  }, true);
  document.addEventListener('submit', function (e) {
    e.preventDefault();
    var form = e.target;
    if (e.isTrusted && form instanceof HTMLFormElement && form.hasAttribute('data-bf-action')) send(form, fieldsOf(form));
  }, true);
  if (typeof ResizeObserver === 'function') new ResizeObserver(size).observe(document.body || document.documentElement);
  window.addEventListener('load', size);
  size();
})();`;
}
