"use strict";
(() => {
  // extensions/zhishu/adapter-source/src/shared/types.ts
  var qianwenThinkingModels = ["Qwen-\u5FEB\u901F"];
  function qianwenSupportsThinking(model) {
    return qianwenThinkingModels.includes(model);
  }

  // extensions/zhishu/adapter-source/src/shared/providerRequestState.ts
  function submissionEvidenceForState(state) {
    if (state === "submission_accepted" || state === "generating" || state === "response_complete")
      return "submitted";
    if (state === "submission_pending" || state === "uncertain_submission")
      return "uncertain";
    return "not_submitted";
  }

  // extensions/zhishu/adapter-source/src/shared/errors.ts
  var PREFIX = "i18n:";
  function encodeError(key, params) {
    return PREFIX + JSON.stringify({ key, params });
  }
  function decodeError(text) {
    const start = text.indexOf(PREFIX);
    if (start < 0) return null;
    const raw = text.slice(start + PREFIX.length);
    const end = raw.lastIndexOf("}");
    if (end < 0) return null;
    try {
      const info = JSON.parse(raw.slice(0, end + 1));
      return typeof info?.key === "string" ? info : null;
    } catch {
      return null;
    }
  }

  // extensions/zhishu/adapter-source/src/content/responseSerializer.ts
  var ELEMENT_NODE = 1;
  var TEXT_NODE = 3;
  var BLOCK_TAGS = /* @__PURE__ */ new Set([
    "ADDRESS",
    "ARTICLE",
    "ASIDE",
    "DD",
    "DETAILS",
    "DIV",
    "DL",
    "DT",
    "FIGCAPTION",
    "FIGURE",
    "FOOTER",
    "HEADER",
    "MAIN",
    "NAV",
    "P",
    "SECTION"
  ]);
  var OMITTED_TAGS = /* @__PURE__ */ new Set([
    "BUTTON",
    "NOSCRIPT",
    "SCRIPT",
    "STYLE",
    "SVG",
    "TEMPLATE"
  ]);
  var TABLE_SECTION_TAGS = /* @__PURE__ */ new Set(["TBODY", "TFOOT", "THEAD"]);
  function longerResponseText(cached, fresh) {
    return fresh && fresh.length > cached.length ? fresh : cached;
  }
  function extractResponseContent(response, selectContentRoot = (root) => root) {
    const contentRoot = selectContentRoot(response);
    const roots = Array.isArray(contentRoot) ? contentRoot : [contentRoot];
    const text = roots.map((root) => serializeResponseText(root)).filter(Boolean).join("\n\n");
    if (text) return text;
    const responseTag = typeof response.tagName === "string" ? response.tagName.toUpperCase() : "";
    const asset = ["IMG", "CANVAS", "VIDEO"].includes(responseTag) ? response : response.querySelector?.("img, canvas, video") ?? null;
    if (!asset) return null;
    const alt = asset.getAttribute?.("alt")?.trim() ?? "";
    return alt ? `[Image generated: ${alt}]` : "[Image generated]";
  }
  function serializeResponseText(root, options = {}) {
    const context = {
      protectedBlocks: [],
      preserveTextWhitespace: options.preserveTextWhitespace ?? false,
      codeBlockSelectors: options.codeBlockSelectors ?? []
    };
    const serialized = normalizeDocument(serializeNode(root, context));
    return context.protectedBlocks.reduce(
      (text, block2, index) => text.replace(protectedToken(index), () => block2),
      serialized
    );
  }
  function serializeNode(node, context) {
    if (node.nodeType === TEXT_NODE)
      return context.preserveTextWhitespace ? node.textContent ?? "" : normalizeText(node.textContent ?? "");
    const element = node;
    if (node.nodeType !== ELEMENT_NODE && node.nodeType !== void 0) return "";
    if (typeof element.tagName !== "string") return "";
    if (OMITTED_TAGS.has(tagName(element)) || attribute(element, "aria-hidden") === "true")
      return "";
    if (!element.childNodes)
      return context.preserveTextWhitespace ? element.textContent ?? "" : normalizeText(element.textContent ?? "");
    const tag = tagName(element);
    if (context.codeBlockSelectors.some((selector) => element.matches?.(selector))) {
      const pre = firstDescendantByTag(element, "PRE");
      if (pre) return block(protectCodeBlock(pre, context));
    }
    if (tag === "BR") return "\n";
    if (tag === "HR") return block("---");
    if (tag === "PRE") return block(protectCodeBlock(element, context));
    if (tag === "TABLE") return block(tableToMarkdown(element));
    if (tag === "UL" || tag === "OL")
      return block(serializeList(element, tag === "OL", context, 0));
    if (tag === "BLOCKQUOTE") return block(serializeBlockquote(element, context));
    if (/^H[1-6]$/.test(tag)) {
      const content2 = serializeChildren(element, context).trim();
      return content2 ? block(`${"#".repeat(Number(tag[1]))} ${content2}`) : "";
    }
    const content = serializeChildren(element, context);
    if (tag === "STRONG" || tag === "B") return wrapInline(content, "**");
    if (tag === "EM" || tag === "I") return wrapInline(content, "*");
    if (tag === "DEL" || tag === "S" || tag === "STRIKE")
      return wrapInline(content, "~~");
    if (tag === "CODE") return inlineCode(element.textContent ?? content);
    if (tag === "A") return serializeLink(element, content);
    if (tag === "IMG" || tag === "CANVAS" || tag === "VIDEO") return "";
    if (tag === "LI") return block(content);
    return BLOCK_TAGS.has(tag) ? block(content) : content;
  }
  function serializeChildren(element, context) {
    let output = "";
    for (const child of Array.from(element.childNodes ?? []))
      output += serializeNode(child, context);
    return output;
  }
  function serializeBlockquote(element, context) {
    const content = normalizeDocument(serializeChildren(element, context));
    if (!content) return "";
    return content.split("\n").map((line) => line ? `> ${line}` : ">").join("\n");
  }
  function serializeList(element, ordered, context, depth) {
    const items = directChildElements(element).filter(
      (child) => tagName(child) === "LI"
    );
    return items.map(
      (item, index) => serializeListItem(item, ordered ? `${index + 1}.` : "-", context, depth)
    ).filter(Boolean).join("\n");
  }
  function serializeListItem(item, marker, context, depth) {
    let content = "";
    const nested = [];
    for (const child of Array.from(item.childNodes ?? [])) {
      if (child.nodeType === ELEMENT_NODE) {
        const childElement = child;
        const childTag = tagName(childElement);
        if (childTag === "UL" || childTag === "OL") {
          const nestedList = serializeList(
            childElement,
            childTag === "OL",
            context,
            depth + 1
          );
          if (nestedList) nested.push(nestedList);
          continue;
        }
      }
      content += serializeNode(child, context);
    }
    const indent = "  ".repeat(depth);
    const continuationIndent = `${indent}${" ".repeat(marker.length + 1)}`;
    const lines = normalizeDocument(content).split("\n").filter((line, index, all) => line || index > 0 && index < all.length - 1);
    const first = lines.shift() ?? "";
    const output = [`${indent}${marker}${first ? ` ${first}` : ""}`];
    output.push(...lines.map((line) => `${continuationIndent}${line}`));
    output.push(...nested);
    return output.join("\n");
  }
  function tableToMarkdown(table) {
    const rows = tableRows(table).map(
      (row) => directChildElements(row).filter((cell) => ["TH", "TD"].includes(tagName(cell))).map(tableCellText)
    ).filter((row) => row.length > 0);
    if (rows.length === 0) return "";
    const width = Math.max(...rows.map((row) => row.length));
    const normalizedRows = rows.map((row) => [
      ...row,
      ...Array.from({ length: width - row.length }, () => "")
    ]);
    const line = (cells) => `| ${cells.join(" | ")} |`;
    const [header, ...body] = normalizedRows;
    return [
      line(header),
      line(Array.from({ length: width }, () => "---")),
      ...body.map(line)
    ].join("\n");
  }
  function tableRows(table) {
    const rows = [];
    const visit = (container) => {
      for (const child of directChildElements(container)) {
        const tag = tagName(child);
        if (tag === "TR") rows.push(child);
        else if (TABLE_SECTION_TAGS.has(tag)) visit(child);
      }
    };
    visit(table);
    return rows;
  }
  function tableCellText(cell) {
    const text = serializeTableCellChildren(cell).replace(/\s+/g, " ").trim();
    return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
  }
  function serializeTableCellChildren(element) {
    let output = "";
    for (const child of Array.from(element.childNodes ?? [])) {
      if (child.nodeType === TEXT_NODE) {
        output += child.textContent ?? "";
        continue;
      }
      const childElement = child;
      if (child.nodeType !== ELEMENT_NODE || typeof childElement.tagName !== "string")
        continue;
      const tag = tagName(childElement);
      if (OMITTED_TAGS.has(tag)) continue;
      if (tag === "BR") output += " ";
      else output += ` ${serializeTableCellChildren(childElement)} `;
    }
    return output;
  }
  function protectCodeBlock(element, context) {
    const codeElement = firstDescendantByTag(element, "CODE");
    const codeRoot = codeElement ?? element;
    const code = (codeRoot.innerText || codeRoot.textContent || "").replace(/\r\n?/g, "\n");
    const language = (codeElement ? codeLanguage(codeElement) : "") || codeLanguage(element);
    const longestFence = Math.max(
      0,
      ...Array.from(code.matchAll(/`+/g), (match) => match[0].length)
    );
    const fence = "`".repeat(Math.max(3, longestFence + 1));
    const blockText = `${fence}${language ? language : ""}
${code}${code.endsWith("\n") ? "" : "\n"}${fence}`;
    const index = context.protectedBlocks.push(blockText) - 1;
    return protectedToken(index);
  }
  function inlineCode(value) {
    const code = value.replace(/\s*\n\s*/g, " ");
    if (!code) return "";
    const longestFence = Math.max(
      0,
      ...Array.from(code.matchAll(/`+/g), (match) => match[0].length)
    );
    const fence = "`".repeat(Math.max(1, longestFence + 1));
    const needsPadding = /^\s|\s$|^`|`$/.test(code);
    return `${fence}${needsPadding ? " " : ""}${code}${needsPadding ? " " : ""}${fence}`;
  }
  function serializeLink(element, content) {
    const label = normalizeText(element.textContent ?? content).trim();
    const href = safeHttpUrl(attribute(element, "href"));
    if (!label) return href ?? "";
    if (!href || label === href) return label;
    const escapedLabel = label.replace(/(\\|\[|\])/g, "\\$1");
    const escapedHref = href.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\s/g, "%20");
    return `[${escapedLabel}](${escapedHref})`;
  }
  function safeHttpUrl(value) {
    if (!value || Array.from(value).some((character) => character.charCodeAt(0) <= 31))
      return void 0;
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : void 0;
    } catch {
      return void 0;
    }
  }
  function codeLanguage(element) {
    const className = attribute(element, "class") ?? "";
    const classMatch = className.match(/(?:^|\s)language-([\w+-]+)/i);
    const candidate = classMatch?.[1] ?? attribute(element, "data-language") ?? attribute(element, "data-lang") ?? "";
    return /^[\w+-]+$/.test(candidate) ? candidate : "";
  }
  function firstDescendantByTag(element, wantedTag) {
    for (const child of directChildElements(element)) {
      if (tagName(child) === wantedTag) return child;
      const descendant = firstDescendantByTag(child, wantedTag);
      if (descendant) return descendant;
    }
    return void 0;
  }
  function directChildElements(element) {
    return Array.from(element.childNodes ?? []).filter(
      (child) => child.nodeType === ELEMENT_NODE && typeof child.tagName === "string"
    );
  }
  function wrapInline(content, marker) {
    const leading = content.match(/^\s*/)?.[0] ?? "";
    const trailing = content.match(/\s*$/)?.[0] ?? "";
    const core = content.slice(leading.length, content.length - trailing.length);
    return core ? `${leading}${marker}${core}${marker}${trailing}` : content;
  }
  function block(content) {
    const normalized = content.replace(/^\n+|\n+$/g, "");
    return normalized ? `

${normalized}

` : "";
  }
  function normalizeText(value) {
    return value.replace(/[\t\r\n ]+/g, " ");
  }
  function normalizeDocument(value) {
    return value.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim() ? line.replace(/[\t ]+$/g, "") : "").join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  function attribute(element, name) {
    try {
      return element.getAttribute?.(name) ?? void 0;
    } catch {
      return void 0;
    }
  }
  function tagName(element) {
    return element.tagName.toUpperCase();
  }
  function protectedToken(index) {
    return `\uE000MAC_PRE_${index}\uE001`;
  }

  // extensions/zhishu/adapter-source/src/shared/requestScope.ts
  function shouldStopContentRequest(waitingForResponse, activeRequestId, activeWorkflowId, failedRequestId, failedWorkflowId, requestedRequestId, requestedWorkflowId) {
    const scoped = requestedRequestId !== void 0 || requestedWorkflowId !== void 0;
    if (!scoped) return true;
    if (waitingForResponse) {
      return requestedRequestId === activeRequestId && requestedWorkflowId === activeWorkflowId;
    }
    const hasFailedRequest = failedRequestId !== void 0 || failedWorkflowId !== void 0;
    return hasFailedRequest && requestedRequestId === failedRequestId && requestedWorkflowId === failedWorkflowId;
  }
  function isActiveContentRequest(disposed, runtimeState, currentRuntimeState, waitingForResponse, activeRequestId, requestedRequestId) {
    return !disposed && runtimeState === currentRuntimeState && waitingForResponse && activeRequestId === requestedRequestId;
  }

  // extensions/zhishu/adapter-source/src/content/loginStatusStability.ts
  function decideLoginStatus(previous, signals) {
    if (signals.explicitlyLoggedOut) {
      return {
        state: { reported: false },
        report: previous.reported === false ? void 0 : false
      };
    }
    if (signals.ready === null) {
      return {
        state: { reported: null },
        report: previous.reported === null ? void 0 : null
      };
    }
    if (signals.ready) {
      return {
        state: { reported: true },
        report: previous.reported === true ? void 0 : true
      };
    }
    if (previous.reported === false) return { state: previous };
    const delay = Math.max(0, signals.lossDelayMs);
    const missingSince = previous.missingSince ?? signals.now;
    const remaining = Math.max(0, delay - (signals.now - missingSince));
    if (remaining > 0) {
      return {
        state: { ...previous, missingSince },
        retryInMs: remaining
      };
    }
    return {
      state: { reported: false },
      report: false
    };
  }

  // extensions/zhishu/adapter-source/src/content/focusWithoutScroll.ts
  function focusWithoutScroll(element) {
    try {
      element.focus({ preventScroll: true });
    } catch {
      element.focus();
    }
  }

  // extensions/zhishu/adapter-source/src/content/elementSelection.ts
  function firstAcceptedCandidate(selectors, queryAll, accept) {
    for (const selector of selectors) {
      for (const candidate of queryAll(selector)) {
        if (accept(candidate)) return candidate;
      }
    }
    return null;
  }

  // extensions/zhishu/adapter-source/src/content/sendConfirmation.ts
  function clearedComposerConfirmsSend(activatedInput, currentInput, requireSameComposer, hasNewUserMessage) {
    return hasNewUserMessage || !requireSameComposer || activatedInput !== void 0 && activatedInput === currentInput;
  }
  function contentMatchesPrompt(content, prompt) {
    const expected = normalizeFormattingWhitespace(prompt);
    if (!expected) return false;
    if (normalizeFormattingWhitespace(content) === expected) return true;
    const renderedPrompt = visibleMarkdownKey(prompt);
    return Boolean(renderedPrompt) && visibleMarkdownKey(content) === renderedPrompt;
  }
  function visibleMarkdownKey(value) {
    return normalizeFormattingWhitespace(
      value.normalize("NFKC").replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/^[ \t]{0,3}`{3,}[^`\r\n]*$/gm, "").replace(/^\s{0,3}#{1,6}\s+/gm, "").replace(
        /(?<![\p{L}\p{N}*_])(\*\*|__)(?=\S)([\s\S]*?\S)\1(?![\p{L}\p{N}*_])/gu,
        "$2"
      ).replace(
        /(?<![\p{L}\p{N}*])\*(?=\S)([^*\r\n]*?\S)\*(?![\p{L}\p{N}*])/gu,
        "$1"
      ).replace(/(`+)([^`\r\n]+)\1/g, "$2")
    );
  }
  function normalizeFormattingWhitespace(value) {
    const literals = /"(?:\\.|[^"\\])*"|(?<![\p{L}\p{N}_])'(?:\\.|[^'\\])*'(?![\p{L}\p{N}_])/gu;
    let result = "";
    let end = 0;
    for (const match of value.matchAll(literals)) {
      result += value.slice(end, match.index).replace(/\s+/g, " ") + match[0];
      end = match.index + match[0].length;
    }
    return (result + value.slice(end).replace(/\s+/g, " ")).trim();
  }
  function matchingPromptCount(messageTexts, prompt) {
    return messageTexts.reduce(
      (count, content) => count + (contentMatchesPrompt(content, prompt) ? 1 : 0),
      0
    );
  }
  function generationSignalBelongsToCurrentTurn(signalPresent, requireMatchingUserMessage, hasNewMatchingUserMessage) {
    return signalPresent && (!requireMatchingUserMessage || hasNewMatchingUserMessage);
  }

  // extensions/zhishu/adapter-source/src/content/responseTracking.ts
  function isActiveResponseGeneration(waitingForResponse, activeGeneration, candidateGeneration) {
    return waitingForResponse && activeGeneration === candidateGeneration;
  }
  function captureSemanticResponseBaseline(responses, readText) {
    return {
      count: responses.length,
      latestText: latestNonEmptyText(responses, readText) ?? ""
    };
  }
  function distinctSemanticResponseTurns(candidates) {
    const distinct = [];
    for (const candidate of candidates) {
      const previous = distinct[distinct.length - 1];
      if (previous && typeof previous.contains === "function" && previous.contains(candidate))
        continue;
      distinct.push(candidate);
    }
    return distinct;
  }
  var DOCUMENT_POSITION_FOLLOWING = 4;
  var DOCUMENT_POSITION_CONTAINED_BY = 16;
  function responsesFollowingAnchor(responses, anchor) {
    return responses.filter((response) => {
      const position = anchor.compareDocumentPosition(response);
      return !(position & (1 | DOCUMENT_POSITION_CONTAINED_BY)) && Boolean(position & DOCUMENT_POSITION_FOLLOWING);
    });
  }
  function currentSemanticResponseText(responses, baseline, readText, currentTurnConfirmed = true) {
    if (!currentTurnConfirmed) return null;
    if (responses.length > baseline.count) {
      return latestNonEmptyText(responses.slice(baseline.count), readText);
    }
    const latestText = latestNonEmptyText(responses, readText);
    return latestText && latestText !== baseline.latestText ? latestText : null;
  }
  function latestNonEmptyText(responses, readText) {
    for (let index = responses.length - 1; index >= 0; index -= 1) {
      const text = readText(responses[index]);
      if (text) return text;
    }
    return null;
  }

  // extensions/zhishu/adapter-source/src/content/base.ts
  var INPUT_RETRY_MS = 250;
  var INPUT_TIMEOUT_MS = 2500;
  var SEND_BUTTON_TIMEOUT_MS = 800;
  var PRE_SEND_DELAY_MS = 800;
  var SEND_RETRY_DELAY_MS = 1500;
  var SEND_CONFIRMATION_GRACE_MS = 2e3;
  var SEND_VERIFY_DELAY_MS = 1500;
  var STRICT_SEND_CONFIRMATION_TIMEOUT_MS = 1e4;
  var CANCELLED_SEND_CLEANUP_TIMEOUT_MS = 1e4;
  function createContentScript(config) {
    const marker = `__multiAiChat_${config.provider}`;
    const scope = window;
    const existing = scope[marker];
    try {
      existing?.dispose?.();
    } catch {
      delete scope[marker];
    }
    const runtimeState = {};
    scope[marker] = runtimeState;
    const {
      provider,
      inputSelectors,
      requireVisibleInput = false,
      inputFilter = () => true,
      responseSelectors,
      responseTracking = "element-identity",
      requireMatchingUserMessageForGenerationSignals = false,
      anchorSemanticResponsesAfterMatchingUserMessage = false,
      responseContentRoot = (response) => response,
      userMessageTracking = "element-identity",
      sendConfirmation = "heuristic",
      loginDetector,
      loggedOutDetector = () => false,
      loginLossDelay = 0,
      isThinking = () => false,
      humanVerificationDetector,
      streamWhileThinking = false,
      injectInput = defaultInjectInput,
      doneDelay = 3e3,
      chunkDebounce = 500
    } = config;
    let statusInterval;
    let responseTimeout;
    let checkDoneInterval;
    let pollInterval;
    let responseBaselineEls = /* @__PURE__ */ new Set();
    let semanticResponseBaseline = {
      count: 0,
      latestText: ""
    };
    let userMessageBaseline = /* @__PURE__ */ new Set();
    let matchingUserMessageBaselineCount = 0;
    let sawMatchingUserMessage = false;
    let matchingUserMessageElement;
    let findSubmittedUserMessage;
    let waitingForResponse = false;
    let lastResponseText = "";
    let lastResponseUrl = "";
    let idleResponseText = null;
    let idleTurnState = [];
    let lastChunkTime = 0;
    let activeRequestId;
    let activeWorkflowId;
    let responseObserver;
    let sawGenerationActivity = false;
    let loginStatusState = {};
    let loginStatusTimeout;
    let responseWaitStartedAt = 0;
    let activePromptText = "";
    let lastActivatedInput;
    let disposed = false;
    let responseGeneration = 0;
    let failedRequestTombstone;
    let sendDispatched = false;
    let submissionAccepted = false;
    let thinkingAtRequestStart = false;
    let cancelledRequestCleanup;
    let recentCompletedRequest;
    let lastReportedRequestState;
    let lastReportedSubmissionPage = "";
    let lastReportedTurnLocator;
    const sendTimeouts = /* @__PURE__ */ new Set();
    const queryInput = () => queryFirst(inputSelectors, document, requireVisibleInput, inputFilter);
    const readInputText = config.readInputText ?? (sendConfirmation === "heuristic" ? getInputText : getExactInputText);
    const inputTextMatches = config.inputMatchesPrompt ?? ((input, text) => {
      const actual = readInputText(input);
      const normalize = sendConfirmation === "heuristic" ? (value) => value.replace(/\s+/g, "") : (value) => value.replace(/\r\n?/g, "\n");
      return normalize(actual) === normalize(text);
    });
    function assertInputLanded(input, expected) {
      if (!readInputText(input).trim()) throw new Error("editor remained empty");
      if (!inputTextMatches(input, expected))
        throw new Error("editor text did not match the requested prompt");
    }
    function isContextValid() {
      if (disposed || scope[marker] !== runtimeState) return false;
      try {
        return Boolean(chrome.runtime?.id);
      } catch {
        return false;
      }
    }
    function safeSendMessage(message) {
      if (!isContextValid()) {
        cleanup();
        return;
      }
      const outgoing = message.action === "RESPONSE_CHUNK" || message.action === "RESPONSE_DONE" || message.action === "PROVIDER_REQUEST_STATE" ? { ...message, pageUrl: location.href } : message;
      chrome.runtime.sendMessage(outgoing).catch(() => {
      });
    }
    function reportRequestState(state, submission, diagnostics) {
      if (submission === "submitted" && sendDispatched) submissionAccepted = true;
      const turnLocator = submission === "submitted" && matchingUserMessageElement ? responseTurnLocator(matchingUserMessageElement) : void 0;
      if (!activeRequestId || !activeWorkflowId || lastReportedRequestState === state && !diagnostics && lastReportedSubmissionPage === location.pathname && lastReportedTurnLocator === turnLocator)
        return;
      lastReportedRequestState = state;
      lastReportedSubmissionPage = location.pathname;
      lastReportedTurnLocator = turnLocator;
      safeSendMessage({
        action: "PROVIDER_REQUEST_STATE",
        provider,
        requestId: activeRequestId,
        workflowId: activeWorkflowId,
        ...turnLocator ? { turnLocator } : {},
        payload: { state, submission, ...diagnostics ? { diagnostics } : {} }
      });
    }
    function cleanup() {
      if (disposed) return;
      disposed = true;
      waitingForResponse = false;
      activeRequestId = void 0;
      activeWorkflowId = void 0;
      activePromptText = "";
      lastActivatedInput = void 0;
      failedRequestTombstone = void 0;
      recentCompletedRequest = void 0;
      lastReportedRequestState = void 0;
      clearCancelledRequestCleanup();
      clearResponseTimers();
      if (statusInterval !== void 0) clearInterval(statusInterval);
      statusInterval = void 0;
      if (loginStatusTimeout !== void 0) clearTimeout(loginStatusTimeout);
      loginStatusTimeout = void 0;
      responseObserver?.disconnect();
      responseObserver = void 0;
      try {
        chrome.runtime.onMessage.removeListener(runtimeListener);
      } catch {
      }
      if (scope[marker] === runtimeState) delete scope[marker];
    }
    function reportStatus(force = false) {
      if (!isContextValid()) {
        cleanup();
        return;
      }
      const explicitlyLoggedOut = loggedOutDetector();
      if (explicitlyLoggedOut && waitingForResponse) {
        finishWithError(encodeError("error.not_ready", { provider }));
      }
      const decision = decideLoginStatus(loginStatusState, {
        ready: loginDetector(),
        explicitlyLoggedOut,
        now: Date.now(),
        lossDelayMs: loginLossDelay
      });
      loginStatusState = decision.state;
      if (loginStatusTimeout !== void 0) clearTimeout(loginStatusTimeout);
      loginStatusTimeout = void 0;
      if (decision.retryInMs !== void 0) {
        loginStatusTimeout = setTimeout(reportStatus, decision.retryInMs);
      }
      const statusToReport = decision.report !== void 0 ? decision.report : force ? decision.state.reported : void 0;
      if (statusToReport === void 0) return;
      safeSendMessage({
        action: "STATUS_REPORT",
        provider,
        payload: {
          loggedIn: statusToReport,
          ...config.guestReady?.() ? { guestReady: true } : {}
        }
      });
    }
    function conversationError(pathname, requireEmptyThread = false) {
      if (pathname && location.pathname !== pathname)
        return "error.conversation_changed";
      if (requireEmptyThread && (queryUserMessages().length || queryResponses().length)) {
        return "error.conversation_not_empty";
      }
    }
    async function sendMessage(text, requestId, workflowId, pathname, requireEmptyThread, deepSeekModes, doubaoMode, qianwenSettings) {
      if (!text.trim()) throw new Error(encodeError("error.empty_message"));
      const initialError = conversationError(pathname, requireEmptyThread);
      if (initialError) throw new Error(encodeError(initialError, { provider }));
      if (waitingForResponse)
        throw new Error(encodeError("error.response_in_progress", { provider }));
      if (loggedOutDetector())
        throw new Error(encodeError("error.not_ready", { provider }));
      if (sendConfirmation === "single-activation" && isThinking()) {
        throw new Error(encodeError("error.response_in_progress", { provider }));
      }
      clearCancelledRequestCleanup();
      const generation = ++responseGeneration;
      waitingForResponse = true;
      activeRequestId = requestId;
      activeWorkflowId = workflowId;
      const existingResponses = queryResponses();
      responseBaselineEls = new Set(existingResponses);
      matchingUserMessageElement = void 0;
      semanticResponseBaseline = captureSemanticResponseBaseline(
        querySemanticResponses(),
        extractResponseText
      );
      captureUserMessageBaseline(text);
      sawMatchingUserMessage = false;
      failedRequestTombstone = void 0;
      sendDispatched = false;
      submissionAccepted = false;
      lastResponseText = "";
      lastResponseUrl = "";
      sawGenerationActivity = false;
      responseWaitStartedAt = Date.now();
      activePromptText = text;
      thinkingAtRequestStart = isThinking();
      lastActivatedInput = void 0;
      lastReportedRequestState = void 0;
      reportRequestState("prompt_inserting", "not_submitted");
      startResponsePolling();
      const input = await retryLookup(
        queryInput,
        INPUT_TIMEOUT_MS,
        () => isActiveRequest(requestId, generation)
      );
      if (!isActiveRequest(requestId, generation))
        throw new Error("request cancelled during input lookup");
      if (!input) {
        const reason = encodeError("error.input_not_found", { provider });
        finishWithError(reason, requestId, workflowId, generation);
        throw new Error(reason);
      }
      if (sendConfirmation === "single-activation" && isThinking()) {
        const reason = encodeError("error.response_in_progress", { provider });
        finishWithError(reason, requestId, workflowId, generation);
        throw new Error(reason);
      }
      if (deepSeekModes && config.applyDeepSeekModes) {
        const stillInComposer = () => isActiveRequest(requestId, generation) && !conversationError(pathname, requireEmptyThread) && queryInput() === input && !isThinking();
        if (!await config.applyDeepSeekModes(
          input,
          deepSeekModes,
          stillInComposer
        )) {
          const reason = encodeError("error.deepseek_mode_unconfirmed", {
            provider
          });
          finishWithError(reason, requestId, workflowId, generation);
          throw new Error(reason);
        }
      }
      if (doubaoMode) {
        const stillInConversation = () => isActiveRequest(requestId, generation) && !conversationError(pathname, requireEmptyThread) && input.isConnected && !isThinking();
        const modeResult = await config.applyDoubaoMode?.(
          input,
          doubaoMode,
          stillInConversation
        ) ?? "error.doubao_mode_unconfirmed";
        if (modeResult !== true || queryInput() !== input) {
          const reason = encodeError(
            modeResult === true ? "error.doubao_mode_unconfirmed" : modeResult,
            { provider }
          );
          finishWithError(reason, requestId, workflowId, generation);
          throw new Error(reason);
        }
      }
      if (qianwenSettings) {
        const stillInComposer = () => isActiveRequest(requestId, generation) && !conversationError(pathname, requireEmptyThread) && queryInput() === input && !isThinking();
        if (!config.applyQianwenSettings || !await config.applyQianwenSettings(
          input,
          qianwenSettings,
          stillInComposer
        )) {
          const reason = encodeError("error.qianwen_mode_unconfirmed", {
            provider
          });
          finishWithError(reason, requestId, workflowId, generation);
          throw new Error(reason);
        }
      }
      const injectionStartedAt = Date.now();
      if (humanVerificationDetector?.()) {
        const reason = encodeError("error.human_verification_required", {
          provider
        });
        finishWithError(reason, requestId, workflowId, generation);
        throw new Error(reason);
      }
      try {
        if (!isActiveRequest(requestId, generation))
          throw new Error("request cancelled before input injection");
        if (sendConfirmation === "heuristic" || !inputTextMatches(input, text)) {
          await injectInput(
            input,
            text,
            () => isActiveRequest(requestId, generation)
          );
        }
        await Promise.resolve();
        if (!isActiveRequest(requestId, generation))
          throw new Error("request cancelled during input injection");
        assertInputLanded(input, text);
        reportRequestState("prompt_inserted", "not_submitted");
      } catch (error) {
        const detail = errorMessage(error);
        const code = readInputText(input).trim() && !inputTextMatches(input, text) ? "error.input_readback_mismatch" : "error.input_injection_failed";
        finishWithError(
          encodeError(code, { provider, detail }),
          requestId,
          workflowId,
          generation
        );
        throw error;
      }
      const beginFirstSendAttempt = async () => {
        const firstAttempt = await activateSend(
          text,
          requestId,
          generation,
          pathname,
          requireEmptyThread,
          deepSeekModes,
          doubaoMode
        );
        if (!isActiveRequest(requestId, generation)) return;
        if (sendConfirmation !== "heuristic") {
          if (!firstAttempt.ok) {
            finishWithError(
              encodeError(firstAttempt.errorKey ?? "error.send_failed", {
                provider,
                ...firstAttempt.detail ? { detail: firstAttempt.detail } : {}
              }),
              requestId,
              workflowId,
              generation
            );
            return;
          }
          const confirmationTimeout = config.sendConfirmationTimeoutMs ?? STRICT_SEND_CONFIRMATION_TIMEOUT_MS;
          const confirmationStartedAt = Date.now();
          scheduleForRequest(
            () => {
              if (sendStarted()) return;
              if (findSubmittedUserMessage || config.logSubmissionDiagnostics) {
                const messages = queryUserMessages();
                console.debug("\u667A\u67A2\u7F51\u9875\u63D0\u4EA4\u786E\u8BA4\u8D85\u65F6", {
                  provider,
                  plannedMs: confirmationTimeout,
                  observedMs: Date.now() - (findSubmittedUserMessage ? responseWaitStartedAt : confirmationStartedAt),
                  userMessageCount: messages.length,
                  ...config.logSubmissionDiagnostics ? {
                    baselineMatchingCount: matchingUserMessageBaselineCount,
                    matchingCount: matchingPromptCount(
                      messages.map(userMessageText),
                      text
                    )
                  } : {}
                });
              }
              if (config.turnLocator && !config.confirmTrackedSubmission) return;
              finishWithError(
                encodeError(
                  findSubmittedUserMessage ? "error.submission_uncertain" : "error.send_unconfirmed",
                  { provider }
                ),
                requestId,
                workflowId,
                generation
              );
            },
            confirmationTimeout,
            requestId,
            generation
          );
          return;
        }
        scheduleForRequest(
          () => void retrySendIfStillPending(
            text,
            firstAttempt,
            requestId,
            generation
          ),
          SEND_RETRY_DELAY_MS,
          requestId,
          generation
        );
      };
      if (config.immediateSendAfterInsertion) {
        await beginFirstSendAttempt();
        return;
      }
      const delay = Math.max(
        0,
        PRE_SEND_DELAY_MS - (Date.now() - injectionStartedAt)
      );
      scheduleForRequest(
        () => {
          void beginFirstSendAttempt();
        },
        delay,
        requestId,
        generation
      );
    }
    async function retrySendIfStillPending(text, firstAttempt, requestId, generation) {
      if (!isActiveRequest(requestId, generation) || sendStarted()) return;
      if (firstAttempt.ok && await waitForSendConfirmation(
        requestId,
        SEND_CONFIRMATION_GRACE_MS,
        generation
      ))
        return;
      if (!isActiveRequest(requestId, generation)) return;
      const retryAttempt = await activateSend(text, requestId, generation);
      if (!isActiveRequest(requestId, generation)) return;
      if (!retryAttempt.ok) {
        finishWithError(
          encodeError("error.send_failed", {
            provider,
            detail: retryAttempt.detail ?? firstAttempt.detail ?? retryAttempt.path
          })
        );
        return;
      }
      scheduleForRequest(
        () => void verifySendAfterRetry(text, requestId, generation),
        SEND_VERIFY_DELAY_MS,
        requestId,
        generation
      );
    }
    async function waitForSendConfirmation(requestId, timeoutMs, generation) {
      const startedAt = Date.now();
      while (isActiveRequest(requestId, generation) && Date.now() - startedAt < timeoutMs) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (isActiveRequest(requestId, generation) && sendStarted()) return true;
      }
      return false;
    }
    async function verifySendAfterRetry(text, requestId, generation) {
      if (!isActiveRequest(requestId, generation) || sendStarted()) return;
      if (await waitForSendConfirmation(
        requestId,
        SEND_CONFIRMATION_GRACE_MS,
        generation
      ))
        return;
      if (!isActiveRequest(requestId, generation)) return;
      let currentInput;
      try {
        currentInput = await prepareLiveInput(text, requestId, generation);
      } catch (error) {
        finishWithError(
          encodeError("error.send_failed", {
            provider,
            detail: errorMessage(error)
          }),
          requestId,
          activeWorkflowId,
          generation
        );
        return;
      }
      if (!isActiveRequest(requestId, generation)) return;
      if (!currentInput) {
        finishWithError(encodeError("error.input_disappeared", { provider }));
        return;
      }
      lastActivatedInput = currentInput;
      const enterOk = dispatchEnter(currentInput);
      if (enterOk) sendDispatched = true;
      if (!enterOk) {
        finishWithError(
          encodeError("error.send_failed", {
            provider,
            detail: "Enter dispatch failed"
          })
        );
        return;
      }
      scheduleForRequest(
        () => {
          if (!isActiveRequest(requestId, generation) || sendStarted()) return;
          finishWithError(encodeError("error.send_rejected", { provider }));
        },
        SEND_VERIFY_DELAY_MS,
        requestId,
        generation
      );
    }
    async function activateSend(text, requestId, generation, pathname, requireEmptyThread, deepSeekModes, doubaoMode) {
      let input;
      try {
        input = await prepareLiveInput(text, requestId, generation);
      } catch (error) {
        const detail = errorMessage(error);
        return {
          ok: false,
          path: "enter-key",
          detail,
          errorKey: detail === "live editor contains different text" ? "error.input_readback_mismatch" : sendConfirmation === "single-activation" && detail === "verified editor no longer contains the requested prompt" ? "error.input_injection_failed" : void 0
        };
      }
      if (!input)
        return { ok: false, path: "enter-key", detail: "input disappeared" };
      lastActivatedInput = input;
      let sendButton = await retryLookup(
        () => querySendButton(input),
        config.sendButtonTimeoutMs ?? SEND_BUTTON_TIMEOUT_MS,
        () => isActiveRequest(requestId, generation)
      );
      const tracker = config.createSubmissionTracker;
      const findSubmission = sendButton && tracker ? await retryLookup(
        () => tracker(text),
        INPUT_TIMEOUT_MS,
        () => isActiveRequest(requestId, generation)
      ) : null;
      if (!isActiveRequest(requestId, generation))
        return { ok: false, path: "enter-key", detail: "request cancelled" };
      const errorKey = conversationError(pathname, requireEmptyThread);
      if (errorKey) return { ok: false, path: "button-click", errorKey };
      if (sendConfirmation !== "heuristic") {
        if (sendStarted()) return { ok: true, path: "button-click" };
        const editorRemounted = queryInput() !== input;
        if (editorRemounted || !inputTextMatches(input, text)) {
          if (config.logSubmissionDiagnostics) {
            console.debug("\u667A\u67A2\u7F51\u9875\u53D1\u9001\u524D\u590D\u67E5\u5931\u8D25", {
              provider,
              reason: editorRemounted ? "editor_remounted" : "editor_text_mismatch"
            });
          }
          return {
            ok: false,
            path: "button-click",
            errorKey: config.turnLocator ? "error.input_readback_mismatch" : "error.send_unconfirmed"
          };
        }
        if (sendButton && config.sendButtonScope)
          sendButton = querySendButton(input);
        if (humanVerificationDetector?.())
          return {
            ok: false,
            path: "button-click",
            errorKey: "error.human_verification_required"
          };
        if (!sendButton)
          return {
            ok: false,
            path: "button-click",
            errorKey: "error.send_action_unavailable"
          };
        if (isDisabled(sendButton))
          return {
            ok: false,
            path: "button-click",
            errorKey: "error.send_action_disabled"
          };
        if (tracker && !findSubmission)
          return {
            ok: false,
            path: "button-click",
            errorKey: "error.conversation_loading"
          };
        if (sendConfirmation === "single-activation") {
          if (deepSeekModes && config.verifyDeepSeekModes && !config.verifyDeepSeekModes(input, deepSeekModes))
            return {
              ok: false,
              path: "button-click",
              errorKey: "error.deepseek_mode_unconfirmed"
            };
          if (doubaoMode && (!config.verifyDoubaoMode || !config.verifyDoubaoMode(input, doubaoMode)))
            return {
              ok: false,
              path: "button-click",
              errorKey: "error.doubao_mode_unconfirmed"
            };
          if (isThinking())
            return {
              ok: false,
              path: "button-click",
              errorKey: "error.response_in_progress"
            };
          responseBaselineEls = new Set(queryResponses());
          semanticResponseBaseline = captureSemanticResponseBaseline(
            querySemanticResponses(),
            extractResponseText
          );
          if (!findSubmission) captureUserMessageBaseline(text);
          findSubmittedUserMessage = findSubmission ?? void 0;
          sawMatchingUserMessage = false;
          matchingUserMessageElement = void 0;
          responseWaitStartedAt = Date.now();
        }
        reportRequestState("submission_pending", "uncertain");
        sendDispatched = true;
        const ok2 = clickElement(sendButton);
        return {
          ok: ok2,
          path: "button-click",
          detail: ok2 ? void 0 : "send control could not be activated"
        };
      }
      if (sendButton && !isDisabled(sendButton) && clickElement(sendButton)) {
        reportRequestState("submission_pending", "uncertain");
        sendDispatched = true;
        return { ok: true, path: "button-click" };
      }
      const ok = dispatchEnter(input);
      if (ok) {
        reportRequestState("submission_pending", "uncertain");
        sendDispatched = true;
      }
      return {
        ok,
        path: "enter-key",
        detail: ok ? void 0 : "Enter dispatch failed"
      };
    }
    async function prepareLiveInput(text, requestId, generation) {
      if (!isActiveRequest(requestId, generation)) return null;
      const input = await retryLookup(
        queryInput,
        INPUT_TIMEOUT_MS,
        () => isActiveRequest(requestId, generation)
      );
      if (!input || !isActiveRequest(requestId, generation)) return null;
      if (inputTextMatches(input, text)) return input;
      if (readInputText(input).trim())
        throw new Error("live editor contains different text");
      if (sendConfirmation === "single-activation") {
        throw new Error("verified editor no longer contains the requested prompt");
      }
      if (!isActiveRequest(requestId, generation)) return null;
      await injectInput(input, text, () => isActiveRequest(requestId, generation));
      await Promise.resolve();
      if (!isActiveRequest(requestId, generation)) return null;
      assertInputLanded(input, text);
      return input;
    }
    function querySendButton(input) {
      if (config.sendButtonScope) {
        const scope2 = config.sendButtonScope(input);
        const candidates = Array.from(
          scope2?.querySelectorAll(config.sendButtonSelectors.join(", ")) ?? []
        ).filter(
          (element) => isVisible(element) && !isDisabled(element) && (config.sendButtonFilter?.(element) ?? true)
        );
        return candidates.length === 1 ? candidates[0] : null;
      }
      const container = input.closest?.(
        'form, fieldset, [data-testid*="composer"], [class*="composer"], [class*="input-area"]'
      );
      if (container) {
        const local = queryFirst(
          config.sendButtonSelectors,
          container,
          true,
          config.sendButtonFilter
        );
        if (local) return local;
      }
      return queryFirst(
        config.sendButtonSelectors,
        document,
        true,
        config.sendButtonFilter
      );
    }
    function queryUserMessages() {
      const selectors = config.userMessageSelectors ?? [];
      return selectors.length ? distinctSemanticResponseTurns(
        Array.from(document.querySelectorAll(selectors.join(", "))).filter(
          config.userMessageFilter ?? (() => true)
        )
      ) : [];
    }
    function captureUserMessageBaseline(text) {
      const messages = queryUserMessages();
      userMessageBaseline = new Set(messages);
      for (const element of messages) {
        const key = config.userMessageKey?.(element);
        if (key) userMessageBaseline.add(key);
      }
      matchingUserMessageBaselineCount = matchingPromptCount(
        messages.map(userMessageText),
        text
      );
    }
    function userMessageText(element) {
      if (config.userMessageText) return config.userMessageText(element);
      return element.innerText || element.textContent || "";
    }
    function responseTurnLocator(user) {
      if (config.turnLocator) return config.turnLocator(user);
      if (!anchorSemanticResponsesAfterMatchingUserMessage) return;
      const key = config.userMessageKey?.(user);
      if (key) return `user-key:${key}`;
      const matchingUsers = queryUserMessages().filter(
        (element) => contentMatchesPrompt(userMessageText(element), activePromptText)
      );
      if (!matchingUserMessageBaselineCount && matchingUsers.length === 1)
        return "unique-user-text";
      const index = matchingUsers.indexOf(user);
      if (index >= 0) return "user-text-index:" + index;
    }
    function refreshSubmissionLocation() {
      if (!submissionAccepted || !sendDispatched) return;
      hasNewMatchingUserMessage();
      const state = lastReportedRequestState;
      if (state === "submission_accepted" || state === "generating")
        reportRequestState(state, "submitted");
    }
    function hasNewMatchingUserMessage() {
      if (findSubmittedUserMessage) {
        matchingUserMessageElement = findSubmittedUserMessage() ?? void 0;
        return Boolean(matchingUserMessageElement);
      }
      if (sawMatchingUserMessage) {
        const anchor = matchingUserMessageElement;
        if (!anchorSemanticResponsesAfterMatchingUserMessage || anchor?.isConnected && (config.userMessageFilter?.(anchor) ?? true)) {
          return true;
        }
        const key = anchor && config.userMessageKey?.(anchor);
        if (key) {
          const current = queryUserMessages().find(
            (element) => config.userMessageKey?.(element) === key
          );
          if (!current) return false;
          matchingUserMessageElement = current;
          return true;
        }
        sawMatchingUserMessage = false;
        matchingUserMessageElement = void 0;
      }
      const messages = queryUserMessages();
      if (userMessageTracking !== "element-identity") {
        const matchingMessages = messages.filter(
          (element) => contentMatchesPrompt(userMessageText(element), activePromptText)
        );
        if (userMessageTracking === "semantic-key") {
          const newRows = matchingMessages.filter((element) => {
            const key = config.userMessageKey?.(element);
            return key && !userMessageBaseline.has(key) && !userMessageBaseline.has(element);
          });
          if (newRows.length) {
            matchingUserMessageElement = newRows.length === 1 ? newRows[0] : void 0;
            sawMatchingUserMessage = Boolean(matchingUserMessageElement);
            return sawMatchingUserMessage;
          }
        }
        const candidate = matchingMessages[matchingUserMessageBaselineCount];
        matchingUserMessageElement = candidate && (userMessageTracking === "semantic-count" || !config.userMessageKey?.(candidate)) ? candidate : void 0;
        sawMatchingUserMessage = Boolean(matchingUserMessageElement);
        return sawMatchingUserMessage;
      }
      matchingUserMessageElement = messages.find(
        (element) => !userMessageBaseline.has(config.userMessageKey?.(element) ?? element) && contentMatchesPrompt(userMessageText(element), activePromptText)
      );
      sawMatchingUserMessage = Boolean(matchingUserMessageElement);
      return sawMatchingUserMessage;
    }
    function sendStarted() {
      if (!waitingForResponse) return true;
      if (humanVerificationDetector?.()) {
        finishWithError(encodeError("error.human_verification_required", { provider }));
        return false;
      }
      if (sendDispatched && config.confirmTrackedSubmission) {
        if (!hasNewMatchingUserMessage() || !matchingUserMessageElement)
          return submissionAccepted;
        const errorKey = config.readTurnError?.(matchingUserMessageElement);
        if (errorKey) {
          finishWithError(encodeError(errorKey, { provider }));
          return false;
        }
        if (!submissionAccepted && config.confirmTrackedSubmission(
          matchingUserMessageElement,
          queryInput()
        )) {
          sawGenerationActivity = true;
          reportRequestState("submission_accepted", "submitted");
        }
        return submissionAccepted;
      }
      if (submissionAccepted) return true;
      if (sendConfirmation === "matching-user-message") {
        const accepted = hasNewMatchingUserMessage();
        if (accepted) {
          sawGenerationActivity = true;
          sendDispatched = true;
          reportRequestState("submission_accepted", "submitted");
        }
        return accepted;
      }
      if (sendConfirmation === "single-activation") {
        if (!sendDispatched) return false;
        const hasCurrentResponse2 = responseTracking === "semantic-latest" ? Boolean(getLatestResponseText()) : queryResponses().some(
          (element) => !responseBaselineEls.has(element)
        );
        const accepted = hasNewMatchingUserMessage() || hasCurrentResponse2 || sendDispatched && !thinkingAtRequestStart && isCurrentTurnThinking();
        if (accepted) sawGenerationActivity = true;
        if (accepted) reportRequestState("submission_accepted", "submitted");
        return accepted;
      }
      if (isCurrentTurnThinking()) {
        sawGenerationActivity = true;
        reportRequestState("submission_accepted", "submitted");
        return true;
      }
      const hasCurrentResponse = responseTracking === "semantic-latest" ? Boolean(getLatestResponseText()) : queryResponses().some((element) => !responseBaselineEls.has(element));
      if (hasCurrentResponse) {
        sawGenerationActivity = true;
        reportRequestState("submission_accepted", "submitted");
        return true;
      }
      const hasNewUserMessage = hasNewMatchingUserMessage();
      if (hasNewUserMessage) {
        sawGenerationActivity = true;
        reportRequestState("submission_accepted", "submitted");
        return true;
      }
      const input = queryInput();
      const cleared = Boolean(input && !readInputText(input).trim());
      const confirmedByClear = cleared && clearedComposerConfirmsSend(
        lastActivatedInput,
        input,
        Boolean(config.requireSameComposerForClearConfirmation),
        hasNewUserMessage
      );
      if (confirmedByClear) {
        sawGenerationActivity = true;
        reportRequestState("submission_accepted", "submitted");
      }
      return confirmedByClear;
    }
    function isCurrentTurnThinking() {
      if (sendConfirmation === "single-activation" && !sendDispatched)
        return false;
      const confirmed = hasNewMatchingUserMessage();
      return generationSignalBelongsToCurrentTurn(
        isThinking(confirmed ? matchingUserMessageElement : void 0),
        requireMatchingUserMessageForGenerationSignals,
        confirmed
      );
    }
    function getLatestResponseText() {
      if (sendConfirmation === "single-activation" && !sendDispatched) return null;
      if (config.confirmTrackedSubmission && !submissionAccepted) return null;
      const currentTurnConfirmed = !requireMatchingUserMessageForGenerationSignals || hasNewMatchingUserMessage();
      if (config.readTurnResponse)
        return currentTurnConfirmed && matchingUserMessageElement ? config.readTurnResponse(matchingUserMessageElement) : null;
      if (responseTracking === "semantic-latest") {
        return currentSemanticResponseText(
          querySemanticResponses(),
          semanticResponseBaseline,
          extractResponseText,
          currentTurnConfirmed
        );
      }
      if (!currentTurnConfirmed) return null;
      const responses = queryResponses();
      for (let index = responses.length - 1; index >= 0; index -= 1) {
        const response = responses[index];
        if (waitingForResponse && responseBaselineEls.has(response)) continue;
        const text = extractResponseText(response);
        if (text) return text;
      }
      return null;
    }
    function queryResponses() {
      const candidates = Array.from(
        document.querySelectorAll(responseSelectors.join(", "))
      );
      return config.responseFilter ? candidates.filter(config.responseFilter) : candidates;
    }
    function querySemanticResponses() {
      const candidates = distinctSemanticResponseTurns(queryResponses());
      if (!anchorSemanticResponsesAfterMatchingUserMessage) return candidates;
      const anchor = matchingUserMessageElement;
      if (!anchor) return [];
      const following = responsesFollowingAnchor(candidates, anchor);
      const nextTurn = responsesFollowingAnchor(
        queryUserMessages(),
        anchor
      )[0];
      return nextTurn ? following.filter(
        (response) => Boolean(
          response.compareDocumentPosition(nextTurn) & Node.DOCUMENT_POSITION_FOLLOWING
        )
      ) : following;
    }
    function captureFailureDiagnostics(reason) {
      const currentText = getLatestResponseText();
      return {
        responseCandidateCount: queryResponses().length,
        semanticResponseCandidateCount: responseTracking === "semantic-latest" ? querySemanticResponses().length : void 0,
        currentResponseLength: currentText?.length ?? 0,
        generationObserved: sawGenerationActivity,
        failureCode: decodeError(reason)?.key ?? "unstructured_provider_error"
      };
    }
    function extractResponseText(response) {
      if (config.prepareResponse && !config.prepareResponse(response)) return null;
      return extractResponseContent(response, responseContentRoot);
    }
    function observeResponses() {
      responseObserver = new MutationObserver(() => {
        reportStatus();
        if (waitingForResponse && sendDispatched) sendStarted();
        refreshSubmissionLocation();
        if (!waitingForResponse || isCurrentTurnThinking() && !streamWhileThinking)
          return;
        updateResponse();
      });
      responseObserver.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        ...config.completeAfterIdle ? {
          attributeFilter: [
            "class",
            "style",
            "aria-label",
            "aria-hidden",
            "aria-busy",
            "data-streaming",
            "data-is-streaming",
            "hidden",
            "inert"
          ]
        } : {}
      });
    }
    function readTurnStability() {
      return matchingUserMessageElement ? config.readTurnStability?.(matchingUserMessageElement) ?? [] : [];
    }
    function idleResponseChanged(text, state) {
      return text !== idleResponseText || state.length !== idleTurnState.length || state.some((value, index) => value !== idleTurnState[index]);
    }
    function updateResponse(currentText = getLatestResponseText()) {
      if (config.completeAfterIdle) {
        const eligibleText = !isCurrentTurnThinking() && !config.deferUnconfirmedCompletion?.(matchingUserMessageElement) ? currentText : null;
        const turnState = eligibleText ? readTurnStability() : [];
        if (idleResponseChanged(eligibleText, turnState)) {
          idleResponseText = eligibleText;
          idleTurnState = turnState;
          if (responseTimeout !== void 0) clearTimeout(responseTimeout);
          responseTimeout = void 0;
          if (eligibleText) scheduleResponseTimeout(finishResponse, doneDelay);
        }
      }
      if (!currentText || currentText === lastResponseText) return;
      sawGenerationActivity = true;
      reportRequestState("generating", "submitted");
      lastResponseText = currentText;
      lastResponseUrl = location.href;
      const now = Date.now();
      if (now - lastChunkTime >= chunkDebounce) {
        lastChunkTime = now;
        safeSendMessage({
          action: "RESPONSE_CHUNK",
          provider,
          requestId: activeRequestId,
          workflowId: activeWorkflowId,
          payload: currentText,
          ...config.confirmTrackedSubmission && matchingUserMessageElement ? { thinking: config.readTurnThinking?.(matchingUserMessageElement) } : {},
          ...matchingUserMessageElement && config.turnLocator ? {
            turnLocator: config.turnLocator(matchingUserMessageElement),
            responseState: "in_progress",
            diagnostics: config.readTurnDiagnostics?.(
              matchingUserMessageElement
            )
          } : {}
        });
      }
      if (!config.completeAfterIdle)
        scheduleResponseTimeout(checkIfDone, doneDelay);
    }
    function startResponsePolling() {
      if (pollInterval !== void 0) return;
      const generation = responseGeneration;
      const timer = setInterval(() => {
        if (!isCurrentResponseGeneration(generation)) {
          clearInterval(timer);
          if (pollInterval === timer) pollInterval = void 0;
          return;
        }
        if (sendDispatched) sendStarted();
        refreshSubmissionLocation();
        const thinking = isCurrentTurnThinking();
        if (thinking) {
          sawGenerationActivity = true;
          if (!streamWhileThinking) return;
        }
        updateResponse();
      }, 3e3);
      pollInterval = timer;
    }
    function checkIfDone(generation = responseGeneration) {
      if (!isCurrentResponseGeneration(generation)) return;
      if (isCurrentTurnThinking()) {
        if (checkDoneInterval === void 0) {
          const timer = setInterval(() => {
            if (!isCurrentResponseGeneration(generation))
              return clearDoneCheck(timer);
            if (!isCurrentTurnThinking()) {
              clearDoneCheck(timer);
              scheduleResponseTimeout(checkIfDone, doneDelay, generation);
            }
          }, 1e3);
          checkDoneInterval = timer;
        }
        return;
      }
      finishResponse();
    }
    function finishResponse(generation = responseGeneration) {
      if (!isCurrentResponseGeneration(generation)) return;
      if (isCurrentTurnThinking()) {
        if (config.completeAfterIdle) updateResponse(null);
        else checkIfDone(generation);
        return;
      }
      const freshText = getLatestResponseText();
      if (config.completeAfterIdle && (!freshText || idleResponseChanged(freshText, readTurnStability()))) {
        updateResponse(freshText);
        return;
      }
      if (config.deferUnconfirmedCompletion?.(matchingUserMessageElement)) {
        updateResponse(freshText);
        return;
      }
      if ((config.prepareResponse || config.requireStableResponse) && !freshText) {
        scheduleResponseTimeout(checkIfDone, doneDelay, generation);
        return;
      }
      if (config.requireStableResponse && freshText !== lastResponseText) {
        updateResponse(freshText);
        return;
      }
      const text = (config.prepareResponse || config.completeAfterIdle) && freshText ? freshText : longerResponseText(lastResponseText, freshText);
      const requestId = activeRequestId;
      const workflowId = activeWorkflowId;
      const thinking = matchingUserMessageElement ? config.readTurnThinking?.(matchingUserMessageElement) : void 0;
      const completionUnconfirmed = config.isResponseCompletionUnconfirmed?.(matchingUserMessageElement) === true;
      const stopped = Boolean(
        matchingUserMessageElement && config.isResponseStopped?.(matchingUserMessageElement)
      );
      if (requestId && workflowId) {
        recentCompletedRequest = {
          requestId,
          workflowId,
          text,
          completedAt: Date.now(),
          ...stopped ? { stopped: true } : {}
        };
        reportRequestState("response_complete", "submitted");
      }
      resetResponseState();
      failedRequestTombstone = void 0;
      safeSendMessage({
        action: "RESPONSE_DONE",
        provider,
        requestId,
        workflowId,
        payload: text,
        ...thinking ? { thinking } : {},
        ...completionUnconfirmed ? { completionUnconfirmed: true } : {},
        ...stopped ? { stopped: true } : {}
      });
    }
    function finishWithError(reason, requestId = activeRequestId, workflowId = activeWorkflowId, generation = responseGeneration) {
      if (!isActiveRequest(requestId, generation) || workflowId !== activeWorkflowId)
        return;
      const settlesActiveRequest = waitingForResponse && requestId === activeRequestId && workflowId === activeWorkflowId;
      const failedRequest = settlesActiveRequest && (requestId !== void 0 || workflowId !== void 0) ? { requestId, workflowId, dispatched: sendDispatched, reason } : void 0;
      const failureState = sendDispatched ? "uncertain_submission" : "recoverable_failure";
      reportRequestState(
        failureState,
        sendDispatched ? "uncertain" : "not_submitted",
        captureFailureDiagnostics(reason)
      );
      resetResponseState();
      if (failedRequest) failedRequestTombstone = failedRequest;
      safeSendMessage({
        action: "RESPONSE_DONE",
        provider,
        requestId,
        workflowId,
        failed: true,
        payload: `[Error: ${reason}]`
      });
    }
    function stopGeneration(requestId, workflowId) {
      if (!shouldStopContentRequest(
        waitingForResponse,
        activeRequestId,
        activeWorkflowId,
        failedRequestTombstone?.requestId,
        failedRequestTombstone?.workflowId,
        requestId,
        workflowId
      ))
        return false;
      const stoppedRequest = waitingForResponse ? {
        requestId: activeRequestId,
        workflowId: activeWorkflowId,
        dispatched: sendDispatched
      } : failedRequestTombstone;
      if (sendConfirmation === "single-activation" && stoppedRequest?.dispatched === false) {
        resetResponseState();
        failedRequestTombstone = void 0;
        return true;
      }
      const stopButton = queryFirst(
        config.stopButtonSelectors ?? [],
        document,
        true,
        config.stopButtonFilter
      );
      const stopActivated = Boolean(stopButton && clickElement(stopButton));
      resetResponseState();
      failedRequestTombstone = sendConfirmation !== "heuristic" && stoppedRequest?.dispatched ? stoppedRequest : void 0;
      if (failedRequestTombstone) {
        cancelledRequestCleanup = {
          ...failedRequestTombstone,
          generation: responseGeneration,
          deadline: Date.now() + CANCELLED_SEND_CLEANUP_TIMEOUT_MS,
          stopActivated
        };
        pollCancelledRequestStop(cancelledRequestCleanup);
      }
      return true;
    }
    function pollCancelledRequestStop(candidate) {
      if (cancelledRequestCleanup !== candidate) return;
      if (!isContextValid() || waitingForResponse || responseGeneration !== candidate.generation || failedRequestTombstone?.requestId !== candidate.requestId || failedRequestTombstone?.workflowId !== candidate.workflowId) {
        clearCancelledRequestCleanup();
        return;
      }
      const stopButton = queryFirst(
        config.stopButtonSelectors ?? [],
        document,
        true,
        config.stopButtonFilter
      );
      if (!stopButton && candidate.stopActivated) {
        failedRequestTombstone = void 0;
        clearCancelledRequestCleanup();
        return;
      }
      if (Date.now() >= candidate.deadline) {
        clearCancelledRequestCleanup();
        return;
      }
      if (stopButton && !candidate.stopActivated)
        candidate.stopActivated = clickElement(stopButton);
      candidate.timer = window.setTimeout(
        () => pollCancelledRequestStop(candidate),
        INPUT_RETRY_MS
      );
    }
    function clearCancelledRequestCleanup() {
      if (cancelledRequestCleanup?.timer !== void 0)
        window.clearTimeout(cancelledRequestCleanup.timer);
      cancelledRequestCleanup = void 0;
    }
    function resetResponseState() {
      waitingForResponse = false;
      responseGeneration += 1;
      clearResponseTimers();
      clearCancelledRequestCleanup();
      responseBaselineEls.clear();
      semanticResponseBaseline = { count: 0, latestText: "" };
      userMessageBaseline.clear();
      matchingUserMessageBaselineCount = 0;
      sawMatchingUserMessage = false;
      matchingUserMessageElement = void 0;
      findSubmittedUserMessage = void 0;
      idleResponseText = null;
      idleTurnState = [];
      activeRequestId = void 0;
      activeWorkflowId = void 0;
      activePromptText = "";
      lastActivatedInput = void 0;
      sawGenerationActivity = false;
      sendDispatched = false;
      submissionAccepted = false;
      lastReportedRequestState = void 0;
      lastReportedSubmissionPage = "";
      lastReportedTurnLocator = void 0;
    }
    function isActiveRequest(requestId, generation = responseGeneration) {
      return generation === responseGeneration && isActiveContentRequest(
        disposed,
        runtimeState,
        scope[marker],
        waitingForResponse,
        activeRequestId,
        requestId
      );
    }
    function scheduleForRequest(callback, delay, requestId = activeRequestId, generation = responseGeneration) {
      const timer = window.setTimeout(() => {
        sendTimeouts.delete(timer);
        if (isActiveRequest(requestId, generation)) callback();
      }, delay);
      sendTimeouts.add(timer);
    }
    function scheduleResponseTimeout(callback, delay, generation = responseGeneration) {
      if (responseTimeout !== void 0) clearTimeout(responseTimeout);
      const timer = setTimeout(() => {
        if (responseTimeout === timer) responseTimeout = void 0;
        if (isCurrentResponseGeneration(generation)) callback(generation);
      }, delay);
      responseTimeout = timer;
    }
    function isCurrentResponseGeneration(generation) {
      return isActiveResponseGeneration(
        waitingForResponse,
        responseGeneration,
        generation
      );
    }
    function clearDoneCheck(timer = checkDoneInterval) {
      if (timer !== void 0) clearInterval(timer);
      if (checkDoneInterval === timer) checkDoneInterval = void 0;
    }
    function clearResponseTimers() {
      if (responseTimeout !== void 0) clearTimeout(responseTimeout);
      if (pollInterval !== void 0) clearInterval(pollInterval);
      clearDoneCheck();
      responseTimeout = void 0;
      pollInterval = void 0;
      for (const timer of sendTimeouts) window.clearTimeout(timer);
      sendTimeouts.clear();
    }
    const runtimeListener = (message, sender, sendResponse) => {
      if (sender.id && sender.id !== chrome.runtime.id) return false;
      if (message.action === "RESUME_RESPONSE" && message.provider === provider && (config.recoverTurn || anchorSemanticResponsesAfterMatchingUserMessage)) {
        const { text, turnLocator, pathname } = message.payload ?? {};
        if (waitingForResponse || !text || !turnLocator || pathname !== location.pathname || !message.requestId || !message.workflowId) {
          sendResponse({ ok: false });
          return false;
        }
        clearCancelledRequestCleanup();
        responseGeneration += 1;
        waitingForResponse = true;
        activeRequestId = message.requestId;
        activeWorkflowId = message.workflowId;
        activePromptText = text;
        lastResponseText = "";
        lastResponseUrl = "";
        lastChunkTime = 0;
        responseWaitStartedAt = Date.now();
        sendDispatched = true;
        submissionAccepted = true;
        findSubmittedUserMessage = () => {
          if (pathname !== location.pathname) return null;
          if (config.recoverTurn) return config.recoverTurn(text, turnLocator);
          const isUniqueText = turnLocator === "unique-user-text";
          const userTextIndex = /^user-text-index:(\d+)$/.exec(turnLocator);
          const isUserKey = turnLocator.startsWith("user-key:");
          if (!isUniqueText && !isUserKey && !userTextIndex) return null;
          const users = queryUserMessages();
          const candidates = users.filter(
            (element) => (!isUserKey || config.userMessageKey?.(element) === turnLocator.slice("user-key:".length)) && contentMatchesPrompt(userMessageText(element), text)
          );
          if (userTextIndex) {
            const index = Number(userTextIndex[1]);
            return Number.isSafeInteger(index) ? candidates[index] ?? null : null;
          }
          return candidates.length === 1 && (!isUniqueText || users.at(-1) === candidates[0]) ? candidates[0] : null;
        };
        reportRequestState("submission_accepted", "submitted");
        startResponsePolling();
        updateResponse();
        sendResponse({ ok: true });
        return false;
      }
      if (message.action === "CHECK_COMPOSER" && message.provider === provider) {
        const input = queryInput();
        const stopButton = queryFirst(
          config.stopButtonSelectors ?? [],
          document,
          true,
          config.stopButtonFilter
        );
        sendResponse({
          ok: Boolean(input),
          busy: waitingForResponse || Boolean(stopButton),
          hasConversation: Boolean(conversationError(location.pathname, true))
        });
        return false;
      }
      if (message.action === "SEND_MESSAGE" && message.provider === provider) {
        const {
          text = "",
          pathname,
          requireEmptyThread,
          deepSeekModes,
          doubaoMode,
          qianwenSettings
        } = message.payload ?? {};
        const previousGeneration = responseGeneration;
        const sending = sendMessage(
          text,
          message.requestId,
          message.workflowId,
          pathname,
          requireEmptyThread,
          deepSeekModes,
          doubaoMode,
          qianwenSettings
        );
        const acknowledgedEarly = Boolean(
          config.acknowledgeOnRequestStart && responseGeneration !== previousGeneration && isActiveRequest(message.requestId, responseGeneration) && activeWorkflowId === message.workflowId
        );
        if (acknowledgedEarly) sendResponse({ ok: true });
        void sending.then(() => {
          if (!acknowledgedEarly) sendResponse({ ok: true });
        }).catch((error) => {
          const settledFailure = failedRequestTombstone;
          const failureAlreadyReported = Boolean(
            settledFailure && settledFailure.requestId === message.requestId && settledFailure.workflowId === message.workflowId
          );
          if (!acknowledgedEarly)
            sendResponse({
              ok: false,
              error: errorMessage(error),
              ...failureAlreadyReported ? { failureAlreadyReported: true } : {}
            });
        });
        return !acknowledgedEarly;
      }
      if (message.action === "CHECK_STATUS") {
        reportStatus(true);
        sendResponse({
          ok: true,
          // 状态检查只声明能力，开关状态在发送前读取。
          ...config.applyDeepSeekModes ? { supportsDeepSeekModes: true, deepSeekModes: {} } : {},
          ...config.applyDoubaoMode ? { supportsDoubaoMode: true } : {},
          ...config.applyQianwenSettings ? { supportsQianwenSettings: true } : {}
        });
        return true;
      }
      if (message.action === "QUERY_PROVIDER_REQUEST_STATE" && message.provider === provider) {
        const requestId = message.requestId;
        const workflowId = message.workflowId;
        if (!requestId || !workflowId) {
          sendResponse({ state: "idle", submission: "not_submitted" });
          return true;
        }
        if (waitingForResponse && requestId === activeRequestId && workflowId === activeWorkflowId) {
          const state = lastReportedRequestState ?? (lastResponseText ? "generating" : sendDispatched ? "submission_pending" : "prompt_inserting");
          const fresh = config.deferUnconfirmedCompletion ? getLatestResponseText() : null;
          const response = config.deferUnconfirmedCompletion ? fresh ?? lastResponseText : "";
          const thinking = response && matchingUserMessageElement ? config.readTurnThinking?.(matchingUserMessageElement) : void 0;
          sendResponse({
            state,
            submission: submissionEvidenceForState(state),
            ...response ? {
              response,
              pageUrl: fresh ? location.href : lastResponseUrl,
              thinking,
              ...matchingUserMessageElement && config.isResponseStopped?.(matchingUserMessageElement) ? { stopped: true } : {}
            } : {},
            ...config.turnLocator ? {
              responseState: response ? "in_progress" : submissionAccepted ? "body_unavailable" : "turn_unconfirmed",
              recoveryState: matchingUserMessageElement ? "bound" : "awaiting_turn",
              diagnostics: matchingUserMessageElement ? config.readTurnDiagnostics?.(matchingUserMessageElement) : {
                userAnchorCount: 0,
                assistantRowCount: 0,
                bodyRootCount: 0
              }
            } : {}
          });
          return true;
        }
        if (recentCompletedRequest && recentCompletedRequest.requestId === requestId && recentCompletedRequest.workflowId === workflowId) {
          sendResponse({
            state: "response_complete",
            submission: "submitted",
            response: recentCompletedRequest.text,
            ...recentCompletedRequest.stopped ? { stopped: true } : {}
          });
          return true;
        }
        if (failedRequestTombstone && failedRequestTombstone.requestId === requestId && failedRequestTombstone.workflowId === workflowId) {
          const submission = failedRequestTombstone.dispatched ? "uncertain" : "not_submitted";
          sendResponse({
            state: failedRequestTombstone.dispatched ? "uncertain_submission" : "recoverable_failure",
            submission,
            ...failedRequestTombstone.reason ? { response: `[Error: ${failedRequestTombstone.reason}]` } : {}
          });
          return true;
        }
        sendResponse({ state: "idle", submission: "not_submitted" });
        return true;
      }
      if (message.action === "STOP_GENERATION" && (!message.provider || message.provider === provider)) {
        const stopped = stopGeneration(message.requestId, message.workflowId);
        sendResponse({ ok: stopped });
        return true;
      }
      return false;
    };
    runtimeState.dispose = cleanup;
    chrome.runtime.onMessage.addListener(runtimeListener);
    reportStatus(true);
    statusInterval = setInterval(() => reportStatus(true), 1e4);
    observeResponses();
  }
  async function retryLookup(lookup, timeoutMs, shouldContinue = () => true) {
    const startedAt = Date.now();
    while (true) {
      if (!shouldContinue()) return null;
      const value = lookup();
      if (value) return value;
      const elapsed = Date.now() - startedAt;
      if (elapsed >= timeoutMs) return null;
      await new Promise(
        (resolve) => setTimeout(resolve, Math.min(INPUT_RETRY_MS, timeoutMs - elapsed))
      );
    }
  }
  function queryFirst(selectors, root = document, requireVisible = false, filter = () => true) {
    return firstAcceptedCandidate(
      selectors,
      (selector) => Array.from(root.querySelectorAll(selector)),
      (candidate) => (!requireVisible || isVisible(candidate)) && filter(candidate)
    );
  }
  function isVisible(element) {
    if (!(element instanceof HTMLElement)) return true;
    const style = window.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
  }
  function getInputText(input) {
    return input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement ? input.value : input.textContent ?? "";
  }
  function getExactInputText(input) {
    return input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement ? input.value : input.innerText || input.textContent || "";
  }
  function composerTextMatches(input, expected) {
    const compact = (value) => value.replace(/\s+/g, "");
    return compact(getInputText(input)) === compact(expected);
  }
  function defaultInjectInput(input, text) {
    const element = input;
    focusWithoutScroll(element);
    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
      const prototype = input instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
      setter?.call(input, text);
      input.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: text
        })
      );
      return;
    }
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(element);
    selection?.removeAllRanges();
    selection?.addRange(range);
    const inserted = typeof document.execCommand === "function" && document.execCommand("insertText", false, text);
    element.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: text
      })
    );
    if (inserted && composerTextMatches(input, text)) return;
    element.replaceChildren();
    for (const line of text.split("\n")) {
      const paragraph = document.createElement("p");
      paragraph.textContent = line || "\xA0";
      element.appendChild(paragraph);
    }
    element.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: text
      })
    );
  }
  function clickElement(element) {
    if (isDisabled(element)) return false;
    const target = element;
    try {
      focusWithoutScroll(target);
      target.click();
      return true;
    } catch {
      return false;
    }
  }
  function isDisabled(element) {
    const target = element;
    return Boolean(
      target.disabled || target.hasAttribute("disabled") || target.getAttribute("aria-disabled") === "true" || target.getAttribute("data-disabled") === "true"
    );
  }
  function dispatchEnter(input) {
    focusWithoutScroll(input);
    const target = document.activeElement ?? input;
    const options = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    };
    try {
      target.dispatchEvent(new KeyboardEvent("keydown", options));
      target.dispatchEvent(new KeyboardEvent("keypress", options));
      target.dispatchEvent(new KeyboardEvent("keyup", options));
      return true;
    } catch {
      return false;
    }
  }
  function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
  }

  // extensions/zhishu/adapter-source/src/content/composerText.ts
  var BLOCK_TAGS2 = /* @__PURE__ */ new Set([
    "P",
    "DIV",
    "LI",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6"
  ]);
  function readStructuredComposerText(input) {
    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement)
      return input.value;
    const nodes = Array.from(input.childNodes ?? []);
    if (!nodes.length) return input.textContent ?? "";
    const blocks = nodes.filter((node) => node.nodeType === 1);
    if (blocks.length === nodes.length && blocks.every((block2) => BLOCK_TAGS2.has(block2.tagName))) {
      return blocks.map((block2) => {
        const text = readInline(block2);
        return text === "\n" ? "" : text;
      }).join("\n");
    }
    return readInline(input);
  }
  function readInline(element) {
    let text = "";
    for (const child of Array.from(element.childNodes ?? [])) {
      if (child.nodeType === 3) text += child.textContent ?? "";
      else if (child.nodeType === 1) {
        const nested = child;
        if (nested.getAttribute("data-slate-placeholder") === "true") continue;
        text += nested.tagName === "BR" ? "\n" : readInline(nested);
      }
    }
    return text;
  }
  function readComposerText(input) {
    if (input.tagName === "TEXTAREA" || input.tagName === "INPUT")
      return input.value;
    const editor = input;
    return editor.innerText || editor.textContent || "";
  }
  function composerMatchesPrompt(input, expected) {
    return normalizeComposerText(readComposerText(input)) === normalizeComposerText(expected);
  }
  function normalizeComposerText(value) {
    const normalized = value.replace(/\r\n?/g, "\n");
    const literals = /"(?:\\.|[^"\\])*"|(?<![\p{L}\p{N}_])'(?:\\.|[^'\\])*'(?![\p{L}\p{N}_])/gu;
    let result = "";
    let end = 0;
    for (const match of normalized.matchAll(literals)) {
      result += normalized.slice(end, match.index).replace(/\n+/g, "\n") + match[0];
      end = match.index + match[0].length;
    }
    return (result + normalized.slice(end).replace(/\n+/g, "\n")).trim();
  }

  // extensions/zhishu/adapter-source/src/content/webChatDom.ts
  function isVisible2(element) {
    const style = window.getComputedStyle(element);
    return element.isConnected && element.getClientRects().length > 0 && style.visibility === "visible" && style.opacity !== "0" && !element.closest('[hidden], [aria-hidden="true"], [inert]');
  }
  function isUsableControl(element) {
    return element instanceof HTMLElement && isVisible2(element) && !element.closest(
      '[disabled], [aria-disabled="true"], [data-disabled="true"], .ds-button--disabled'
    ) && window.getComputedStyle(element).pointerEvents !== "none";
  }
  function controlLabel(element) {
    return [
      element.getAttribute("aria-label"),
      element.getAttribute("title"),
      element.textContent
    ].filter(Boolean).join(" ").trim();
  }

  // extensions/zhishu/adapter-source/src/content/qianwen.ts
  var inputSelector = '[role="textbox"][contenteditable="true"][data-slate-editor="true"], [role="textbox"][contenteditable="true"][data-placeholder="\u5411\u5343\u95EE\u63D0\u95EE"]';
  var sendSelector = 'button[aria-label="\u53D1\u9001\u6D88\u606F"]';
  var stopSelector = 'button[aria-label="\u505C\u6B62\u56DE\u7B54"]';
  var userSelector = ".message-list-container .chat-round .message-card-wrap.question";
  var answerSelector = ".answer-common-card .qk-markdown";
  var modelNames = ["Qwen-\u5FEB\u901F", "Qwen3.7-Max"];
  var modelTriggerSelector = '[aria-haspopup], [role="combobox"], button[aria-expanded]';
  var modelPopupSelector = '[data-radix-popper-content-wrapper] [role="dialog"], [role="dialog"]';
  var modelOptionSelector = [
    "button",
    '[role="option"]',
    '[role="menuitem"]',
    '[role="radio"]',
    '[role="button"]',
    '[type="button"]',
    '[class*="cursor-pointer"]'
  ].join(", ");
  var globalScope = window;
  var stopStateKey = "__zhishuQianwenStopState";
  var stopState = globalScope[stopStateKey];
  if (!stopState) {
    stopState = { rounds: /* @__PURE__ */ new WeakSet() };
    const state = stopState;
    document.addEventListener(
      "click",
      (event) => {
        const target = event.target;
        if (!(target instanceof Element) || !target.closest(stopSelector)) return;
        const round = Array.from(
          document.querySelectorAll(".message-list-container .chat-round")
        ).at(-1);
        if (round) state.rounds.add(round);
      },
      true
    );
    globalScope[stopStateKey] = stopState;
  }
  var manuallyStoppedRounds = stopState.rounds;
  function visible(element) {
    return isVisible2(element) && (element.checkVisibility?.({ checkOpacity: true }) ?? true);
  }
  function composer() {
    const candidates = Array.from(
      document.querySelectorAll(inputSelector)
    ).filter(
      (element) => visible(element) && element.isContentEditable && !element.closest('[aria-hidden="true"], [inert], [disabled]')
    );
    return candidates.length === 1 ? candidates[0] : null;
  }
  function roundFor(user) {
    return user.closest(".chat-round");
  }
  function answerRoot(user) {
    const round = roundFor(user);
    const roots = Array.from(
      round?.querySelectorAll(answerSelector) ?? []
    ).filter(visible);
    return roots.at(-1) ?? null;
  }
  function hasCompletion(user) {
    const root = answerRoot(user);
    return Boolean(
      root?.classList.contains("qk-markdown-complete") && root.querySelector(".qk-md-text.complete")
    );
  }
  function networkError(user) {
    const round = roundFor(user);
    return Boolean(
      round && !round.querySelector(".answer-common-card") && round.textContent?.includes("\u8BF7\u6C42\u5F02\u5E38\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u8FDE\u63A5")
    );
  }
  function normalizedControlLabels(element) {
    return [
      controlLabel(element),
      element.textContent ?? "",
      element.getAttribute("aria-label") ?? ""
    ].map((value) => value.replace(/\s+/g, " ").trim()).filter(Boolean);
  }
  function matchesControlLabel(element, label) {
    const expected = label.replace(/\s+/g, " ").trim();
    return normalizedControlLabels(element).some(
      (value) => value === expected || value.startsWith(expected + " ") || value.startsWith(expected + "\u6A21\u5F0F") || value.startsWith(expected + "\uFF08") || value.startsWith(expected + "(")
    );
  }
  function findExactControl(selector, label) {
    return Array.from(document.querySelectorAll(selector)).find(
      (element) => visible(element) && matchesControlLabel(element, label)
    );
  }
  function pressedState(control) {
    if (!control) return void 0;
    const ancestors = [];
    let current = control;
    for (let depth = 0; current && depth < 5; depth++) {
      ancestors.push(current);
      current = current.parentElement;
    }
    const states = [];
    for (const element of ancestors) {
      for (const attribute2 of [
        "aria-pressed",
        "aria-selected",
        "aria-checked",
        "data-state",
        "data-active",
        "data-selected",
        "data-checked",
        "aria-current"
      ]) {
        const value = element.getAttribute(attribute2)?.toLowerCase();
        if (value === "true" || value === "active" || value === "checked" || value === "on" || value === "page")
          states.push(true);
        else if (value === "false" || value === "inactive" || value === "unchecked" || value === "off")
          states.push(false);
      }
      if (Array.from(element.classList).some(
        (name) => /(?:^|[-_])(active|selected|checked|current)(?:$|[-_])/i.test(name)
      ))
        states.push(true);
    }
    const selectedChild = control.querySelector(
      '[aria-pressed="true"], [aria-selected="true"], [aria-checked="true"], [data-state="active"], [data-state="checked"], .active, .selected, .is-active, .is-selected'
    );
    if (selectedChild) states.push(true);
    if (states.includes(true)) return true;
    if (states.includes(false)) return false;
    return void 0;
  }
  async function waitFor(predicate, isActive, timeoutMs = 1400) {
    const deadline = Date.now() + timeoutMs;
    while (isActive() && Date.now() < deadline) {
      if (predicate()) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return isActive() && predicate();
  }
  function normalizedText(element) {
    return (element.textContent ?? "").replace(/\s+/g, " ").trim();
  }
  function findModelOption(model, trigger) {
    const popup = Array.from(
      document.querySelectorAll(modelPopupSelector)
    ).find(
      (element) => visible(element) && normalizedText(element).includes("\u6A21\u578B") && normalizedText(element).includes(model)
    );
    const root = popup ?? document;
    return Array.from(root.querySelectorAll(modelOptionSelector)).filter(
      (element) => visible(element) && element !== trigger && !element.contains(trigger) && normalizedText(element).startsWith(model)
    ).sort((a, b) => normalizedText(a).length - normalizedText(b).length)[0];
  }
  async function selectModel(model, isActive) {
    const findModelTrigger = () => Array.from(
      document.querySelectorAll(modelTriggerSelector)
    ).find(
      (element) => visible(element) && modelNames.some((name) => matchesControlLabel(element, name))
    );
    const trigger = findModelTrigger();
    if (!trigger) return false;
    if (matchesControlLabel(trigger, model)) return true;
    if (!isUsableControl(trigger)) return false;
    trigger.click();
    let option;
    const found = await waitFor(() => {
      option = findModelOption(model, trigger);
      return Boolean(option);
    }, isActive);
    if (!found || !option || !isUsableControl(option)) return false;
    option.click();
    return waitFor(() => {
      const current = findModelTrigger();
      return current ? matchesControlLabel(current, model) : false;
    }, isActive);
  }
  async function setPressedMode(selector, label, enabled, isActive) {
    const control = findExactControl(selector, label);
    if (!control) return !enabled;
    const current = pressedState(control);
    if (current === enabled) return true;
    if (current === void 0) {
      const group = control.parentElement;
      const siblingSelected = Array.from(
        group?.querySelectorAll(
          'button, [role="button"], [role="tab"], [role="radio"]'
        ) ?? []
      ).some((item) => item !== control && pressedState(item) === true);
      if (!enabled && !siblingSelected) {
        return true;
      }
    }
    if (!isUsableControl(control)) return false;
    control.click();
    const verified = await waitFor(
      () => pressedState(findExactControl(selector, label)) === enabled,
      isActive
    );
    if (!verified && isActive()) {
      const latest = findExactControl(selector, label);
      return Boolean(latest && pressedState(latest) === void 0);
    }
    return verified;
  }
  async function applyQianwenSettings(input, settings, isActive) {
    if (!isActive() || composer() !== input) return false;
    if (!await selectModel(settings.model, isActive)) return false;
    if (!isActive() || composer() !== input) return false;
    if (!qianwenSupportsThinking(settings.model)) {
      return isActive() && composer() === input;
    }
    if (!await setPressedMode(
      'button, [role="button"]',
      "\u601D\u8003\u7814\u7A76",
      settings.thinkingResearch,
      isActive
    ))
      return false;
    return isActive() && composer() === input;
  }
  function selectEditorContents(editor) {
    const selection = window.getSelection();
    if (!selection) throw new Error("\u5343\u95EE\u7F16\u8F91\u5668\u65E0\u6CD5\u83B7\u5F97\u6587\u672C\u9009\u533A");
    const range = document.createRange();
    range.selectNodeContents(editor);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  function slateAcceptedPrompt(editor, text) {
    if (!composerMatchesPrompt(editor, text)) return false;
    const leaves = Array.from(
      editor.querySelectorAll('[data-slate-string="true"]')
    ).filter((element) => !element.closest('[data-slate-placeholder="true"]'));
    if (!leaves.length) return false;
    const rendered = Array.from(
      editor.querySelectorAll("[data-slate-node='element']")
    ).map(
      (paragraph) => Array.from(paragraph.querySelectorAll('[data-slate-string="true"]')).map((leaf) => leaf.textContent ?? "").join("")
    ).join("\n");
    const normalize = (value) => value.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
    if (normalize(rendered) === normalize(text)) return true;
    const flattened = normalize(
      leaves.map((element) => element.textContent ?? "").join("\n")
    );
    return flattened === normalize(text);
  }
  async function injectQianwenPrompt(input, text, isActive = () => true) {
    const editor = input;
    if (!isActive() || composer() !== input) throw new Error("\u5343\u95EE\u8F93\u5165\u6846\u5DF2\u5207\u6362");
    editor.focus();
    if (slateAcceptedPrompt(editor, text)) return;
    selectEditorContents(editor);
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (!isActive() || composer() !== input) throw new Error("\u5343\u95EE\u8F93\u5165\u6846\u5DF2\u5207\u6362");
    const accepted = () => isActive() && composer() === input && slateAcceptedPrompt(editor, text);
    const beforeInput = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: text
    });
    const notHandled = editor.dispatchEvent(beforeInput);
    if (notHandled)
      editor.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: text
        })
      );
    if (await waitFor(accepted, isActive, 3e3)) return;
    if (slateAcceptedPrompt(editor, text)) return;
    try {
      selectEditorContents(editor);
      await new Promise((resolve) => setTimeout(resolve, 150));
      const data = new DataTransfer();
      data.setData("text/plain", text);
      editor.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: data
        })
      );
    } catch {
    }
    if (await waitFor(accepted, isActive, 1500)) return;
    throw new Error("\u5343\u95EE\u7F16\u8F91\u5668\u672A\u63A5\u6536\u95EE\u9898");
  }
  function loginDialogVisible() {
    return Array.from(
      document.querySelectorAll(
        'dialog[open], [role="dialog"], [aria-modal="true"]'
      )
    ).some(
      (element) => visible(element) && /登录|扫码|验证码/.test(element.textContent ?? "")
    );
  }
  function hasGuestLoginEntry() {
    return Array.from(
      document.querySelectorAll("button, a, [role='button']")
    ).some((element) => {
      if (!visible(element)) return false;
      const label = controlLabel(element).replace(/\s+/g, "").trim();
      return /登录|注册|sign\s?in|log\s?in/i.test(label);
    });
  }
  var verificationSelectors = [
    "#baxia-dialog-content",
    "#nocaptcha",
    "#nc_1_wrapper",
    "#aliyunCaptcha",
    "#aliyunCaptcha-window-placeholder",
    "[id^='baxia-dialog']",
    "[class*='nc-container']",
    "[class*='baxia-dialog']",
    "[class*='baxia-punish']",
    "iframe[src*='punish']",
    "iframe[src*='captcha']",
    "iframe[src*='nocaptcha']"
  ].join(", ");
  function humanVerificationVisible() {
    const container = Array.from(
      document.querySelectorAll(verificationSelectors)
    ).find(visible);
    if (container) return true;
    return Array.from(
      document.querySelectorAll(
        '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]'
      )
    ).some(
      (element) => visible(element) && /人机验证|安全验证|拖动滑块|滑动验证|请完成.{0,6}验证|请按住滑块/.test(
        element.textContent ?? ""
      )
    );
  }
  function hasAccountIndicator() {
    const selectors = [
      'button[aria-haspopup="menu"] img',
      'button[aria-haspopup="menu"] [class*="avatar"]',
      '[data-testid*="user_avatar"]',
      '[data-testid*="user-avatar"]',
      '[aria-label*="\u7528\u6237\u83DC\u5355"]',
      '[aria-label*="\u8D26\u6237"]',
      '[aria-label*="User menu" i]',
      '[aria-label*="Account" i]',
      'header img[alt*="\u5934\u50CF"]',
      'header img[alt*="avatar" i]',
      'nav img[alt*="\u5934\u50CF"]',
      'nav img[alt*="avatar" i]',
      'header [data-testid*="avatar"]',
      'nav [data-testid*="avatar"]',
      'header [class*="avatar"]',
      'nav [class*="avatar"]',
      'header [aria-label*="\u4E2A\u4EBA\u4E2D\u5FC3"]',
      'nav [aria-label*="\u4E2A\u4EBA\u4E2D\u5FC3"]'
    ];
    return Array.from(document.querySelectorAll(selectors.join(", "))).some(
      visible
    );
  }
  createContentScript({
    provider: "qianwen",
    inputSelectors: [inputSelector],
    requireVisibleInput: true,
    inputFilter: (element) => element instanceof HTMLElement && element.isContentEditable && visible(element) && (element.getAttribute("data-slate-editor") === "true" || element.getAttribute("data-placeholder") === "\u5411\u5343\u95EE\u63D0\u95EE"),
    readInputText: readStructuredComposerText,
    inputMatchesPrompt: composerMatchesPrompt,
    injectInput: injectQianwenPrompt,
    sendButtonSelectors: [sendSelector],
    sendButtonFilter: (element) => isUsableControl(element) && matchesControlLabel(element, "\u53D1\u9001\u6D88\u606F"),
    stopButtonSelectors: [stopSelector],
    stopButtonFilter: (element) => isUsableControl(element) && matchesControlLabel(element, "\u505C\u6B62\u56DE\u7B54"),
    userMessageSelectors: [userSelector],
    userMessageTracking: "semantic-count",
    userMessageFilter: visible,
    userMessageText: (element) => readStructuredComposerText(
      element.querySelector(".question-text-card") ?? element
    ).replace(/\r\n?/g, "\n"),
    sendConfirmation: "single-activation",
    confirmTrackedSubmission: (user, input) => {
      const inputCleared = !input || !readStructuredComposerText(input).trim();
      const round = roundFor(user);
      return Boolean(
        inputCleared && round && (round.querySelector(".answer-common-card") || networkError(user))
      );
    },
    readTurnError: (user) => networkError(user) ? "error.qianwen_send_network" : void 0,
    applyQianwenSettings,
    humanVerificationDetector: humanVerificationVisible,
    isResponseStopped: (user) => {
      const round = roundFor(user);
      return Boolean(round && manuallyStoppedRounds.has(round));
    },
    guestReady: () => Boolean(composer() && !loginDialogVisible()),
    loggedOutDetector: loginDialogVisible,
    loginDetector: () => {
      if (loginDialogVisible()) return false;
      if (composer()) {
        if (hasGuestLoginEntry()) return false;
        return hasAccountIndicator();
      }
      return hasAccountIndicator() ? true : null;
    },
    responseSelectors: [".chat-round " + answerSelector],
    responseFilter: (element) => visible(element) && Boolean(element.closest(".chat-round")),
    responseTracking: "semantic-latest",
    requireMatchingUserMessageForGenerationSignals: true,
    anchorSemanticResponsesAfterMatchingUserMessage: true,
    readTurnResponse: (user) => {
      const root = answerRoot(user);
      return root ? extractResponseContent(root) : null;
    },
    readTurnThinking: (user) => {
      const round = roundFor(user);
      const button = Array.from(round?.querySelectorAll("button") ?? []).find(
        (element) => element.textContent?.trim() === "\u5DF2\u5B8C\u6210\u601D\u8003"
      );
      return button?.parentElement?.textContent?.replace(/^已完成思考/, "").trim() ?? "";
    },
    readTurnDiagnostics: (user) => {
      const round = roundFor(user);
      return {
        userAnchorCount: 1,
        assistantRowCount: round?.querySelectorAll(".answer-common-card").length ?? 0,
        bodyRootCount: round?.querySelectorAll(answerSelector).length ?? 0
      };
    },
    readTurnStability: (user) => {
      const round = roundFor(user);
      const root = answerRoot(user);
      const stopVisible = Array.from(
        document.querySelectorAll(stopSelector)
      ).some(visible);
      return [
        round ?? user,
        root ?? "answer-not-mounted",
        root?.className ?? "",
        stopVisible ? "stop-visible" : "stop-hidden"
      ];
    },
    deferUnconfirmedCompletion: (user) => !user || !hasCompletion(user),
    isThinking: () => Array.from(document.querySelectorAll(stopSelector)).some(visible),
    acknowledgeOnRequestStart: true,
    immediateSendAfterInsertion: true,
    // 千问的发送按钮在 Slate 提交输入后需要一段时间才解除 disabled，
    // 与豆包一样轮询等待按钮可用，不能按 800ms 默认窗口直接报错。
    sendButtonTimeoutMs: 5e3,
    sendConfirmationTimeoutMs: 3e4,
    streamWhileThinking: true,
    requireStableResponse: true,
    completeAfterIdle: true,
    doneDelay: 650,
    chunkDebounce: 300
  });
})();
