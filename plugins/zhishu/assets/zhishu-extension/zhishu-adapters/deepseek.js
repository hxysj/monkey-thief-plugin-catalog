"use strict";
(() => {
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
      const turnLocator2 = submission === "submitted" && matchingUserMessageElement ? responseTurnLocator(matchingUserMessageElement) : void 0;
      if (!activeRequestId || !activeWorkflowId || lastReportedRequestState === state && !diagnostics && lastReportedSubmissionPage === location.pathname && lastReportedTurnLocator === turnLocator2)
        return;
      lastReportedRequestState = state;
      lastReportedSubmissionPage = location.pathname;
      lastReportedTurnLocator = turnLocator2;
      safeSendMessage({
        action: "PROVIDER_REQUEST_STATE",
        provider,
        requestId: activeRequestId,
        workflowId: activeWorkflowId,
        ...turnLocator2 ? { turnLocator: turnLocator2 } : {},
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
        const { text, turnLocator: turnLocator2, pathname } = message.payload ?? {};
        if (waitingForResponse || !text || !turnLocator2 || pathname !== location.pathname || !message.requestId || !message.workflowId) {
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
          if (config.recoverTurn) return config.recoverTurn(text, turnLocator2);
          const isUniqueText = turnLocator2 === "unique-user-text";
          const userTextIndex = /^user-text-index:(\d+)$/.exec(turnLocator2);
          const isUserKey2 = turnLocator2.startsWith("user-key:");
          if (!isUniqueText && !isUserKey2 && !userTextIndex) return null;
          const users = queryUserMessages();
          const candidates = users.filter(
            (element) => (!isUserKey2 || config.userMessageKey?.(element) === turnLocator2.slice("user-key:".length)) && contentMatchesPrompt(userMessageText(element), text)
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

  // extensions/zhishu/adapter-source/src/content/deepseek.ts
  var currentComposer = "._77cefa5";
  var inputs = [
    `${currentComposer} textarea`,
    'textarea[placeholder*="DeepSeek"]',
    '.ds-textarea-wrapper > textarea[name="search"]'
  ];
  var sendControl = "._52c986b";
  var sendLabel = /^(?:发送(?:消息)?|Send(?: message| prompt)?)(?:\s|$)/i;
  var stopLabel = /^(?:停止(?:生成|回答|回复)?|Stop(?: generating| generation)?)(?:\s|$)/i;
  var stopCircle = '[role="button"].ds-button--primary.ds-button--filled.ds-button--circle';
  var stopControls = `:is(button, [role="button"], ${sendControl}):is([aria-label], [title], :has(svg[data-icon="stop"])), ${stopCircle}`;
  var currentMessages = "._2bd7b35";
  var currentList = `${currentMessages} .ds-virtual-list-visible-items`;
  var legacyList = "._3586175:not(:has(a._546d736))";
  var messageScope = `:is(${currentList}, ${legacyList})`;
  var userRole = '[data-message-author-role="user"], [data-role="user"], ._9663006, .fbb737a4';
  var userBody = ".ds-message .ds-collapsible-text, .fbb737a4 .ds-collapsible-text";
  var itemKey = "data-virtual-list-item-key";
  var userSelectors = [
    `${currentList} > [${itemKey}^="-"]`,
    `${legacyList} :is(${userRole})`
  ];
  var assistantBody = ".ds-assistant-message-main-content";
  var assistantTurn = '.bubble-message-wrap, [data-message-author-role="assistant"], [data-role="assistant"]';
  var busy = '[aria-busy="true"], [role="progressbar"], .loading-dots';
  function isEditableInput(element) {
    return element instanceof HTMLTextAreaElement && !element.disabled && !element.readOnly && !element.closest(
      `dialog, [role="dialog"], [role="search"], [${itemKey}], [disabled], [aria-disabled="true"], [aria-readonly="true"]`
    ) && !/^\s*(?:搜索|Search)\s*$/i.test(element.placeholder) && isVisible2(element) && (element.checkVisibility?.({ checkOpacity: true }) ?? true);
  }
  function usableInput(element) {
    if (!isEditableInput(element)) return false;
    if (Array.from(document.querySelectorAll('dialog[open], [role="dialog"]')).some(
      isVisible2
    ))
      return false;
    const candidates = Array.from(
      document.querySelectorAll(inputs.join(", "))
    ).filter(isEditableInput);
    return candidates.length === 1 && candidates[0] === element;
  }
  function composerScope(input) {
    return input.closest(currentComposer) ?? input.closest('.b8f3fc3f, [data-testid="chat-composer"], form') ?? input.parentElement?.closest(".ds-scroll-area") ?? input.parentElement;
  }
  function modeControl(input, label) {
    const controls = Array.from(
      composerScope(input)?.querySelectorAll(
        ':is(.ds-toggle-button, button, [role="button"])[aria-pressed]'
      ) ?? []
    ).filter(
      (control) => readable(control) && [control.getAttribute("aria-label"), control.textContent].some(
        (text) => text?.trim() === label
      )
    );
    if (controls.length === 1) return controls[0];
  }
  async function applyModes(input, modes, isActive) {
    for (const [label, enabled] of [
      ["\u6DF1\u5EA6\u601D\u8003", modes.deepThinking],
      ["\u667A\u80FD\u641C\u7D22", modes.smartSearch]
    ]) {
      if (typeof enabled !== "boolean") continue;
      const deadline = Date.now() + 1200;
      let clicked = false;
      while (isActive()) {
        const control = modeControl(input, label);
        const pressed = control?.getAttribute("aria-pressed");
        if (pressed === String(enabled)) break;
        if (Date.now() >= deadline) return false;
        if (!clicked && control && isUsableControl(control) && (pressed === "true" || pressed === "false")) {
          clicked = true;
          control.click();
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (!isActive()) return false;
    }
    return modesMatch(input, modes);
  }
  function modesMatch(input, modes) {
    return (typeof modes.deepThinking !== "boolean" || modeControl(input, "\u6DF1\u5EA6\u601D\u8003")?.getAttribute("aria-pressed") === String(modes.deepThinking)) && (typeof modes.smartSearch !== "boolean" || modeControl(input, "\u667A\u80FD\u641C\u7D22")?.getAttribute("aria-pressed") === String(modes.smartSearch));
  }
  function hasStopSignal(element) {
    return element.matches(`button, [role="button"], ${sendControl}`) && (stopLabel.test(controlLabel(element)) || Boolean(element.querySelector('svg[data-icon="stop"]')) || element.matches(stopCircle) && !element.matches(sendControl) && !sendLabel.test(controlLabel(element)));
  }
  function isStop(element) {
    return isUsableControl(element) && !element.matches(".ds-button--warning") && hasStopSignal(element) && Array.from(document.querySelectorAll(inputs.join(", "))).some(
      (input) => isVisible2(input) && composerScope(input)?.contains(element)
    );
  }
  function isSend(element) {
    return isUsableControl(element) && !element.matches(".ds-button--warning") && !hasStopSignal(element) && (element.matches(sendControl) && element.tabIndex === 0 || sendLabel.test(controlLabel(element)));
  }
  function readable(element) {
    return isVisible2(element) && (element.checkVisibility?.({ checkOpacity: true }) ?? true);
  }
  function messageList() {
    const modern = document.querySelector(
      `${currentComposer}, ${currentMessages}`
    );
    const lists = Array.from(
      document.querySelectorAll(modern ? currentList : legacyList)
    ).filter(
      (list) => readable(list) && (modern || list.querySelector(`${userRole}, ${assistantTurn}`))
    );
    if (lists.length === 1) return lists[0];
  }
  function inMessageList(element) {
    return readable(element) && Boolean(messageList()?.contains(element));
  }
  var sessionPath = /^\/a\/chat\/s\/[^/]+$/;
  var chatPath = /^\/(?:a\/chat\/?)?$/;
  var rowKey = (row) => row.getAttribute(itemKey);
  var isUserKey = (key) => /^-[1-9]\d*$/.test(key ?? "");
  var isAssistantKey = (key) => /^[1-9]\d*$/.test(key ?? "");
  var turnBindings = /* @__PURE__ */ new WeakMap();
  function readUser(row) {
    const body = row.querySelector(userBody);
    if (!body && row.closest(currentList)) return null;
    return readStructuredComposerText(
      body?.querySelector(":scope > div > span") ?? body ?? row
    ).replace(/\r\n?/g, "\n");
  }
  function replyRow(user) {
    if (!inMessageList(user)) return null;
    const next = user.nextElementSibling;
    if (!next || !readable(next)) return null;
    if (!user.closest(currentList))
      return next.querySelector(assistantBody) || next.matches(assistantTurn) ? next : null;
    const key = rowKey(next);
    if (!isAssistantKey(key) || Array.from(next.parentElement?.children ?? []).filter(
      (row) => rowKey(row) === key
    ).length !== 1)
      return null;
    const binding = turnBindings.get(user);
    if (!binding || binding.answerKey && binding.answerKey !== key) return null;
    binding.answerKey = key;
    return next;
  }
  function turnLocator(user) {
    const key = rowKey(user);
    const answerKey = turnBindings.get(user)?.answerKey;
    if (isUserKey(key) && answerKey) return `${key}:${answerKey}`;
  }
  function recoverTurn(text, locator) {
    if (!/^-[1-9]\d*:[1-9]\d*$/.test(locator)) return null;
    const [key, answerKey] = locator.split(":");
    const rows = Array.from(messageList()?.children ?? []).filter(
      (row) => rowKey(row) === key && readable(row)
    );
    const user = rows.length === 1 ? rows[0] : null;
    if (!user || readUser(user) !== text.replace(/\r\n?/g, "\n")) return null;
    if (!turnBindings.has(user))
      turnBindings.set(user, { answerKey, thinking: "" });
    return user;
  }
  function createSubmissionTracker(text) {
    const originalPath = location.pathname.replace(/\/$/, "");
    const continuing = sessionPath.test(originalPath);
    const list = messageList();
    const readUsers = (root) => distinctSemanticResponseTurns(
      Array.from(root.querySelectorAll(userSelectors.join(", "))).filter(
        readable
      )
    );
    const originalUsers = list ? readUsers(list) : [];
    const originalTail = originalUsers.at(-1);
    if (continuing && !originalTail) return null;
    const replyRows = (root) => Array.from(root.children).filter(
      (row) => readable(row) && Boolean(row.querySelector(assistantBody))
    );
    const originalReply = list && originalTail ? responsesFollowingAnchor(replyRows(list), originalTail).at(-1) : void 0;
    const replyKey = originalReply && rowKey(originalReply);
    const replyText = originalReply?.querySelector(assistantBody)?.textContent;
    const originalKeys = new Set(originalUsers.map(rowKey).filter(Boolean));
    const tailKey = originalTail && rowKey(originalTail);
    const tailText = originalTail && readUser(originalTail);
    const expected = text.replace(/\r\n?/g, "\n");
    const knownPaths = new Set(
      Array.from(
        document.querySelectorAll('a[href*="/a/chat/s/"]')
      ).filter((link) => link.origin === location.origin).map((link) => link.pathname.replace(/\/$/, ""))
    );
    let boundPath = continuing ? originalPath : void 0;
    let invalid = false;
    let acceptedRow;
    let acceptedKey = null;
    const binding = { answerKey: null, thinking: "" };
    const recoverRow = (rows, original, key, matches) => {
      if (original && rows.includes(original) && matches(original))
        return original;
      if (!key) return null;
      const found = rows.filter((row) => rowKey(row) === key);
      return found.length === 1 && matches(found[0]) ? found[0] : null;
    };
    return () => {
      if (invalid) return null;
      const path = location.pathname.replace(/\/$/, "");
      if (!boundPath && path !== originalPath) {
        if (!sessionPath.test(path) || knownPaths.has(path)) {
          invalid = true;
          return null;
        }
        boundPath = path;
      }
      if (boundPath && path !== boundPath) {
        return null;
      }
      if (!boundPath) return null;
      const current = messageList();
      if (!current) return null;
      const users = readUsers(current);
      const matches = (row) => {
        const actual = readUser(row);
        return actual !== null && (actual === expected || !current.matches(currentList) && contentMatchesPrompt(actual, expected));
      };
      if (acceptedRow) {
        const recovered = recoverRow(users, acceptedRow, acceptedKey, matches);
        if (recovered) turnBindings.set(recovered, binding);
        return recovered;
      }
      const tail = recoverRow(
        users,
        originalTail,
        tailKey,
        (row) => readUser(row) === tailText
      );
      const previousReply = recoverRow(
        replyRows(current),
        originalReply,
        replyKey,
        (row) => row.querySelector(assistantBody)?.textContent === replyText
      );
      const anchor = previousReply ?? tail;
      if (continuing && !anchor) return null;
      const following = anchor ? responsesFollowingAnchor(users, anchor) : users;
      const candidates = following.filter(
        (row) => !originalUsers.includes(row) && !originalKeys.has(rowKey(row)) && (!current.matches(currentList) || isUserKey(rowKey(row)) && (!tailKey || Number(rowKey(row)) < Number(tailKey))) && matches(row)
      );
      if (candidates.length !== 1 || !continuing && users[0] !== candidates[0])
        return null;
      const candidate = candidates[0];
      const key = rowKey(candidate);
      if (key && users.some((row) => row !== candidate && rowKey(row) === key))
        return null;
      acceptedRow = candidate;
      acceptedKey = key;
      turnBindings.set(candidate, binding);
      return acceptedRow;
    };
  }
  var authPath = /^\/sign_(?:in|up)\/?$/;
  var warningControl = '[role="button"].ds-button--warning.ds-button--circle';
  var stoppedControl = 'button, [role="button"], [title], [aria-label]';
  var thoughtBody = ".ds-think-content";
  function responseRoot(row) {
    if (!row) return;
    const roots = Array.from(
      row.querySelectorAll(
        row.closest(currentList) ? assistantBody : `${assistantBody}, .content, .ds-markdown`
      )
    ).filter((root) => readable(root) && !root.closest(thoughtBody));
    return roots.find((root) => root.matches(assistantBody)) ?? roots[0];
  }
  function cleanResponse(response) {
    const copy = response.cloneNode(true);
    for (const extra of copy.querySelectorAll(
      '.thinking-region, .ds-think-content, .message-action-bar, [role="button"]:not([data-citation-group], .ds-markdown-cite)'
    ))
      extra.remove();
    return copy;
  }
  function readThinking(user) {
    const binding = turnBindings.get(user);
    const node = replyRow(user)?.querySelector(thoughtBody);
    if (binding && node && readable(node)) {
      const text = extractResponseContent(
        node,
        (root) => root.cloneNode(true)
      );
      if (text) binding.thinking = text;
    }
    return binding?.thinking ?? "";
  }
  function hasRowControl(row, pattern) {
    return Array.from(row.querySelectorAll(stoppedControl)).some(
      (element) => readable(element) && !element.closest(`${assistantBody}, ${thoughtBody}`) && pattern.test(controlLabel(element))
    );
  }
  function readTurnError(user) {
    const reply = replyRow(user);
    if (reply && hasRowControl(reply, /^(?:继续生成|Continue generating)(?:\s|$)/i))
      return "error.deepseek_response_stopped";
    if (!reply && /请检查网络后重试/.test(user.textContent ?? "")) {
      const input = Array.from(document.querySelectorAll(inputs.join(", "))).find(
        usableInput
      );
      if (Array.from(
        composerScope(input ?? user)?.querySelectorAll(warningControl) ?? []
      ).some(readable) || Array.from(user.querySelectorAll(warningControl)).some(readable))
        return "error.deepseek_send_network";
    }
  }
  function hasCompletion(user) {
    if (!user) return false;
    const row = replyRow(user);
    if (!row || readTurnError(user)) return false;
    return hasRowControl(
      row,
      /^(?:朗读|本轮消耗额度|复制(?:回答)?|Read aloud|Copy)(?:\s|$)/i
    ) || Array.from(row.querySelectorAll("._17e14c5, .dd7e4fda")).some(
      (version) => readable(version) && /^\s*\d+\s*\/\s*\d+\s*$/.test(version.textContent ?? "")
    );
  }
  function loggedOut() {
    if (authPath.test(location.pathname)) return true;
    return Array.from(document.querySelectorAll("a[href]")).some((link) => {
      const { origin, pathname } = link;
      return origin === location.origin && authPath.test(pathname) && isVisible2(link);
    });
  }
  createContentScript({
    provider: "deepseek",
    inputSelectors: inputs,
    requireVisibleInput: true,
    inputFilter: usableInput,
    sendConfirmation: "single-activation",
    requireMatchingUserMessageForGenerationSignals: true,
    anchorSemanticResponsesAfterMatchingUserMessage: true,
    createSubmissionTracker,
    confirmTrackedSubmission: (user, input) => input instanceof HTMLTextAreaElement && input.value === "" && Boolean(replyRow(user)),
    readTurnError,
    applyDeepSeekModes: applyModes,
    verifyDeepSeekModes: modesMatch,
    turnLocator,
    recoverTurn,
    userMessageSelectors: userSelectors,
    userMessageFilter: inMessageList,
    userMessageText: readStructuredComposerText,
    sendButtonSelectors: [
      sendControl,
      'button[aria-label], [role="button"][aria-label], button[title], [role="button"][title]',
      "button"
    ],
    sendButtonFilter: isSend,
    sendButtonScope: composerScope,
    stopButtonSelectors: [stopControls],
    stopButtonFilter: isStop,
    responseSelectors: [
      `${currentList} ${assistantBody}`,
      `${messageScope} :is(${assistantTurn}) :is(.content, .ds-markdown)`
    ],
    responseFilter: (element) => {
      if (!inMessageList(element) || element.closest(`${userRole}, .thinking-region, .ds-think-content`))
        return false;
      return element.matches(assistantBody) || !(element.closest(assistantBody) || element.closest(assistantTurn)?.querySelector(assistantBody));
    },
    responseTracking: "semantic-latest",
    responseContentRoot: cleanResponse,
    readTurnResponse: (user) => {
      const root = responseRoot(replyRow(user));
      return root ? extractResponseContent(root, cleanResponse) : null;
    },
    readTurnThinking: readThinking,
    readTurnStability: (user) => [
      turnLocator(user) ?? "",
      replyRow(user) ?? user
    ],
    deferUnconfirmedCompletion: (user) => !hasCompletion(user),
    loggedOutDetector: loggedOut,
    loginDetector: () => {
      if (loggedOut()) return false;
      if (!chatPath.test(location.pathname) && !sessionPath.test(location.pathname.replace(/\/$/, "")))
        return null;
      const account = document.querySelector(
        '._2afd28d, [data-testid="account-menu"], [aria-label="\u7528\u6237\u83DC\u5355"], [aria-label="User menu"]'
      );
      return account && Array.from(document.querySelectorAll(inputs.join(", "))).some(usableInput) ? true : null;
    },
    isThinking: (user) => {
      if (user) readThinking(user);
      if (Array.from(document.querySelectorAll(stopControls)).some(isStop))
        return true;
      const last = Array.from(
        document.querySelectorAll(
          `${messageScope} :is(${assistantTurn}, ${assistantBody})`
        )
      ).filter(inMessageList).at(-1);
      const latest = user ? replyRow(user) : last?.closest(assistantTurn) ?? last;
      return Boolean(
        latest?.matches(busy) || Array.from(latest?.querySelectorAll(busy) ?? []).some(isVisible2)
      );
    },
    acknowledgeOnRequestStart: true,
    immediateSendAfterInsertion: true,
    sendConfirmationTimeoutMs: 3e4,
    streamWhileThinking: true,
    requireStableResponse: true,
    completeAfterIdle: true,
    doneDelay: 650
  });
})();
