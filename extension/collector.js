/* Injected into the active tab by the RootToken popup (chrome.scripting.executeScript).
 * Runs after core.js and collect.js in the same isolated world and returns the raw page sources;
 * all analysis and export happens inside the popup. No network access. */
(function () {
  'use strict';
  var collector = (typeof RootTokenCollect !== 'undefined') ? RootTokenCollect : null;
  if (!collector) {
    return { error: 'RootTokenCollect missing' };
  }
  try {
    var src = collector.fromDocument(document);
    return {
      css: src.css,
      computed: src.computed,
      blockedSheets: src.blockedSheets,
      blockedList: src.blockedList,
      readableSheets: src.readableSheets,
      inlineStyleNodes: src.inlineStyleNodes,
      title: src.title,
      url: src.url
    };
  } catch (e) {
    return { error: String(e && e.message ? e.message : e) };
  }
})();
