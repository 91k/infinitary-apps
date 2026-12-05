/**
 * Trusted bridge code for picking words in a card body by keys, Vim's
 * visual mode (docs/keyboard.md, "Selecting words by keys"), spliced into
 * `FRAME_BRIDGE_SCRIPT` (./frameScript.ts) after the annotation and find
 * scripts, whose `annotation`, `selectedAnnotation` and `finding` it reads.
 *
 * Only the host starts the mode, with its `visual` message. The selection is
 * the browser's own, kept as Vim keeps one: the character the selection
 * started on (`a`) and the character the moving end is on (`c`), both
 * inside it whichever way it runs. A move sets `c`, and the selection is
 * drawn again from the two. Only a trusted key or the host's own `move`
 * moves it or acts on it, so a card's script can do neither; `y` copies
 * with the browser's own copy command, which runs only in a trusted key's
 * activation.
 *
 * The words are read in reading order as the find script reads them, plus
 * laid out, with a line break between blocks that no move lands on. Word
 * steps follow `Intl.Segmenter`, since the browser's own word step lands at
 * a word's end on a Mac and at the next word's start elsewhere.
 */
export const FRAME_VISUAL_SCRIPT = `
  var visual = { on: false, vim: false, page: 400, a: null, c: null, caret: null, kept: null };
  var VISUAL_ANY = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", Home: "first", End: "last", PageUp: "page-up", PageDown: "page-down" };
  var VISUAL_VIM = { w: "word", b: "back", e: "end", "0": "line-start", "$": "line-end", "{": "part-back", "}": "part", o: "swap" };
  var VISUAL_PARTS = "p,li,dt,dd,pre,blockquote,h1,h2,h3,h4,h5,h6,figcaption,summary,td,th,legend,label";
  function visualWords() {
    var walk = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    var node, text = "", nodes = [], starts = [], block = null, shown = new Map();
    while ((node = walk.nextNode())) {
      var element = node.parentElement;
      if (!element || !node.data) continue;
      var ok = shown.get(element);
      if (ok === undefined) { ok = findShown(element) && element.getClientRects().length > 0; shown.set(element, ok); }
      if (!ok) continue;
      var at = element.closest(FIND_BLOCK);
      if (nodes.length && at !== block) text += "\\n";
      block = at;
      nodes.push(node);
      starts.push(text.length);
      text += node.data;
    }
    return { text: text, nodes: nodes, starts: starts };
  }
  function visualHas(words, i) {
    for (var k = 0; k < words.nodes.length; k++) {
      if (i < words.starts[k]) return false;
      if (i < words.starts[k] + words.nodes[k].data.length) return true;
    }
    return false;
  }
  // The nearest character at or after i (step 1), or at or before it (step -1).
  function visualChar(words, i, step) {
    for (var at = i; at >= 0 && at < words.text.length; at += step) if (visualHas(words, at)) return at;
    return null;
  }
  function visualPoint(words, i) {
    for (var k = 0; k < words.nodes.length; k++) {
      var end = words.starts[k] + words.nodes[k].data.length;
      if (i >= words.starts[k] && i <= end) return { node: words.nodes[k], offset: i - words.starts[k] };
    }
    return null;
  }
  // The index a DOM boundary falls at: in a text node read, or the first read after it.
  function visualIndex(words, node, offset) {
    var k = words.nodes.indexOf(node);
    if (k >= 0) return words.starts[k] + Math.min(offset, node.data.length);
    var range = document.createRange();
    try { range.setStart(node, offset); } catch (e) { return null; }
    for (k = 0; k < words.nodes.length; k++) if (range.comparePoint(words.nodes[k], 0) >= 0) return words.starts[k];
    return words.text.length;
  }
  function visualAfter(words, i) {
    var code = words.text.charCodeAt(i);
    return code >= 0xd800 && code <= 0xdbff ? i + 2 : i + 1;
  }
  function visualIndexOf(words, point) {
    return point && point.node.isConnected ? visualIndex(words, point.node, point.offset) : null;
  }
  function visualSegments(words) {
    var out = [];
    if (globalThis.Intl && Intl.Segmenter) {
      var segments = new Intl.Segmenter(undefined, { granularity: "word" }).segment(words.text);
      for (var part of segments) if (/\\S/.test(part.segment)) out.push([part.index, part.index + part.segment.length]);
    } else {
      var run = /\\S+/g, found;
      while ((found = run.exec(words.text))) out.push([found.index, found.index + found[0].length]);
    }
    return out;
  }
  function visualLineMove(words, i, direction, granularity) {
    var point = visualPoint(words, i), selection = window.getSelection();
    if (!point || !selection) return null;
    selection.collapse(point.node, point.offset);
    selection.modify("move", direction, granularity);
    return visualIndex(words, selection.focusNode, selection.focusOffset);
  }
  function visualCharBox(words, i) {
    var start = visualPoint(words, i), end = visualPoint(words, visualAfter(words, i));
    if (!start || !end) return null;
    var range = document.createRange();
    range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset);
    var rects = range.getClientRects();
    return rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
  }
  function visualPartStarts(words) {
    var parts = annotationParts();
    if (!parts.length) parts = Array.from(document.body.querySelectorAll(VISUAL_PARTS)).filter(function (el) { return el.getClientRects().length; });
    var starts = [];
    parts.forEach(function (el) {
      var range = document.createRange(); range.selectNodeContents(el);
      var at = visualChar(words, visualIndex(words, range.startContainer, range.startOffset), 1);
      if (at !== null && starts.indexOf(at) < 0) starts.push(at);
    });
    return starts.sort(function (x, y) { return x - y; });
  }
  function visualMoveTo(words, c, how) {
    var first = visualChar(words, 0, 1), last = visualChar(words, words.text.length - 1, -1), to = null, i;
    if (how === "left") to = visualChar(words, c - 1, -1);
    else if (how === "right") to = visualChar(words, visualAfter(words, c), 1);
    else if (how === "first") to = first;
    else if (how === "last") to = last;
    else if (how === "up" || how === "down") {
      var moved = visualLineMove(words, c, how === "up" ? "backward" : "forward", "line");
      to = moved === null ? null : visualChar(words, moved, 1);
      if (to === null) to = how === "up" ? first : last;
    } else if (how === "page-up" || how === "page-down") {
      var from = visualCharBox(words, c), at = c;
      for (i = 0; i < 400; i++) {
        var next = visualLineMove(words, at, how === "page-up" ? "backward" : "forward", "line");
        next = next === null ? null : visualChar(words, next, how === "page-up" ? 1 : 1);
        if (next === null || next === at) break;
        at = next;
        var box = visualCharBox(words, at);
        if (from && box && Math.abs(box.top - from.top) >= visual.page) break;
      }
      to = at;
    } else if (how === "line-start") {
      var start = visualLineMove(words, c, "backward", "lineboundary");
      to = start === null ? null : visualChar(words, start, 1);
    } else if (how === "line-end") {
      var end = visualLineMove(words, visualAfter(words, c), "forward", "lineboundary");
      to = end === null ? null : visualChar(words, end - 1, -1);
    } else if (how === "word" || how === "back" || how === "end") {
      var segments = visualSegments(words);
      for (i = 0; i < segments.length; i++) {
        if (how === "word" && segments[i][0] > c) { to = segments[i][0]; break; }
        if (how === "end" && segments[i][1] - 1 > c) { to = segments[i][1] - 1; break; }
        if (how === "back" && segments[i][0] < c) to = segments[i][0];
      }
      if (to === null) to = how === "back" ? first : last;
      else to = visualChar(words, to, how === "end" ? -1 : 1);
    } else if (how === "part" || how === "part-back") {
      var parts = visualPartStarts(words);
      for (i = 0; i < parts.length; i++) {
        if (how === "part" && parts[i] > c) { to = parts[i]; break; }
        if (how === "part-back" && parts[i] < c) to = parts[i];
      }
      if (to === null) to = how === "part" ? last : first;
    }
    return to === null ? c : to;
  }
  // The selection drawn from the two characters, each inside it, its moving end at c.
  function visualDraw(words, a, c) {
    var selection = window.getSelection();
    var base = visualPoint(words, c >= a ? a : visualAfter(words, a));
    var extent = visualPoint(words, c >= a ? visualAfter(words, c) : c);
    if (!selection || !base || !extent) return false;
    selection.setBaseAndExtent(base.node, base.offset, extent.node, extent.offset);
    visual.a = visualPoint(words, a); visual.c = visualPoint(words, c);
    var box = visualCharBox(words, c);
    if (!visual.caret) {
      visual.caret = document.createElement("div");
      visual.caret.setAttribute("data-inf-visual-caret", "");
      visual.caret.setAttribute("aria-hidden", "true");
      document.documentElement.appendChild(visual.caret);
    }
    if (box) {
      var style = visual.caret.style;
      style.left = (c >= a ? box.right : box.left - 2) + window.scrollX + "px";
      style.top = box.top + window.scrollY + "px";
      style.height = box.height + "px";
      post({ type: "visual-moved", top: Math.max(0, box.top + window.scrollY), height: Math.max(0, box.height) });
    }
    selectedAnnotation();
    return true;
  }
  // Words an earlier mode left selected are not the pointer's: v starts on the find match or the words in view instead.
  function visualKeptStill(range) {
    var kept = visual.kept;
    return !!kept && kept.compareBoundaryPoints(Range.START_TO_START, range) === 0 && kept.compareBoundaryPoints(Range.END_TO_END, range) === 0;
  }
  function visualStart(data) {
    var words = visualWords(), a = null, c = null;
    var selection = window.getSelection();
    var lit = annotation.mode && annotation.current && !annotation.current.span ? document.querySelector('[data-inf-target="' + annotation.current.start + '"]') : null;
    if (lit) {
      var part = document.createRange(); part.selectNodeContents(lit);
      a = c = visualChar(words, visualIndex(words, part.startContainer, part.startOffset), 1);
      // Point at hands over to the words: it ends as its own Escape ends it.
      annotation.mode = false; annotation.current = null; paintAnnotations();
      post({ type: "point-exit" });
    } else if (selection && selection.rangeCount && document.body && document.body.contains(selection.anchorNode) && !visualKeptStill(selection.getRangeAt(0))) {
      var range = selection.getRangeAt(0);
      var low = visualChar(words, visualIndex(words, range.startContainer, range.startOffset), 1);
      var high = selection.isCollapsed ? low : visualChar(words, visualIndex(words, range.endContainer, range.endOffset) - 1, -1);
      var backward = !selection.isCollapsed && selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset;
      a = backward ? high : low; c = backward ? low : high;
    } else if (finding.current && finding.current.startContainer.isConnected) {
      a = visualChar(words, visualIndex(words, finding.current.startContainer, finding.current.startOffset), 1);
      c = visualChar(words, visualIndex(words, finding.current.endContainer, finding.current.endOffset) - 1, -1);
    } else {
      var top = Number(data.top) || 0;
      for (var i = 0; i < words.text.length && a === null; i++) {
        if (!visualHas(words, i) || !/\\S/.test(words.text[i])) continue;
        var box = visualCharBox(words, i);
        if (box && box.bottom > top) a = c = i;
      }
    }
    if (a === null || c === null) { post({ type: "visual-exit" }); return; }
    visual.on = true; visual.vim = data.vim === true;
    visual.page = Number(data.page) > 0 ? Number(data.page) : 400;
    if (document.activeElement === document.body || !document.activeElement) { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); }
    visualDraw(words, a, c);
  }
  // keep: the selection stays drawn, as when / opens find or the note popover opens.
  function visualEnd(keep, tell) {
    if (!visual.on) return;
    visual.on = false; visual.a = null; visual.c = null;
    if (visual.caret) { visual.caret.remove(); visual.caret = null; }
    var selection = window.getSelection();
    visual.kept = keep && selection && selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    if (!keep) {
      window.getSelection()?.removeAllRanges();
      if (annotation.current && annotation.current.span) { annotation.current = null; paintAnnotations(); }
    }
    if (tell) post({ type: "visual-exit" });
  }
  // n and N in visual mode: the moving end jumps to the new current match's last character.
  function visualToMatch(range) {
    var words = visualWords();
    var a = visualIndexOf(words, visual.a);
    var c = visualChar(words, visualIndex(words, range.endContainer, range.endOffset) - 1, -1);
    if (a === null || c === null) return;
    visualDraw(words, a, c);
  }
  // V: Point at lights the part holding the moving end, and the mode ends there.
  function visualToPart() {
    var point = visual.c, el = point && point.node.isConnected ? annotationPart(point.node, true) : null;
    visualEnd(false, true);
    if (!el) return;
    annotation.index = annotationParts().indexOf(el);
    annotation.current = { start: Number(el.getAttribute("data-inf-target")) };
    paintAnnotations();
    el.scrollIntoView({ block: "nearest" });
  }
  function visualAct(how) {
    var words = visualWords();
    var a = visualIndexOf(words, visual.a), c = visualIndexOf(words, visual.c);
    if (a === null || c === null || !visualHas(words, a) || !visualHas(words, c)) { visualEnd(false, true); return; }
    if (how === "swap") visualDraw(words, c, a);
    else visualDraw(words, a, visualMoveTo(words, c, how));
  }
  // A movement command's key from the host, while the mode is on (pressMove).
  function visualMove(key) {
    if (key === "Escape") visualEnd(false, true);
    else if (VISUAL_ANY[key]) visualAct(VISUAL_ANY[key]);
  }
  window.addEventListener("keydown", function (event) {
    if (!visual.on || !event.isTrusted || event.isComposing || event.composedPath().some(typingControl)) return;
    var key = event.key, bare = !event.metaKey && !event.ctrlKey && !event.altKey, how = null;
    if (key === "Escape" || (event.ctrlKey && !event.metaKey && !event.altKey && (key === "[" || event.code === "BracketLeft"))) how = "leave";
    else if (bare && VISUAL_ANY[key]) how = VISUAL_ANY[key];
    else if (bare && key === "y") how = "copy";
    else if (bare && visual.vim && Object.prototype.hasOwnProperty.call(VISUAL_VIM, key)) how = VISUAL_VIM[key];
    else if (bare && !event.shiftKey && (key === "Enter" || key === "Tab") && annotation.enabled) how = "annotate";
    if (!how) return;
    // The bridge's own press and interaction listeners come after this one: say both before the key stops here.
    framePressed(event); post({ type: "interaction" });
    event.preventDefault(); event.stopImmediatePropagation();
    if (how === "leave") { if (!event.repeat) visualEnd(false, true); }
    else if (how === "copy") { if (!event.repeat) { document.execCommand("copy"); visualEnd(false, true); } }
    else if (how === "annotate") { if (!event.repeat && selectedAnnotation(true, true)) visualEnd(true, true); }
    else visualAct(how);
  }, true);
  // Leaving the body ends the mode, with the words still selected: find, the popover, command search.
  window.addEventListener("blur", function () { visualEnd(true, true); });
  document.addEventListener("pointerdown", function (event) { if (event.isTrusted) { visualEnd(true, true); visual.kept = null; } }, true);
  var visualStyle = document.createElement("style");
  visualStyle.textContent = "[data-inf-visual-caret]{position:absolute;width:2px;border-radius:1px;background:var(--accent);pointer-events:none;z-index:2147483647}";
  document.head.appendChild(visualStyle);
`;
