const chatWindow = document.getElementById("chatWindow");
const chatList = document.getElementById("chatList");
const composer = document.getElementById("composer");
const userInput = document.getElementById("userInput");
const attachBtn = document.getElementById("attachBtn");
const terminalBtn = document.getElementById("terminalBtn");
const fileInput = document.getElementById("fileInput");
const terminalModal = document.getElementById("terminalModal");
const terminalBackdrop = document.getElementById("terminalBackdrop");
const terminalClose = document.getElementById("terminalClose");
const terminalOutput = document.getElementById("terminalOutput");
const terminalInput = document.getElementById("terminalInput");
const terminalRerun = document.getElementById("terminalRerun");
const terminalCopy = document.getElementById("terminalCopy");
const terminalSave = document.getElementById("terminalSave");
const terminalProcessing = document.getElementById("terminalProcessing");
const settingsBtn = document.getElementById("settingsBtn");
const settingsModal = document.getElementById("settingsModal");
const settingsBackdrop = document.getElementById("settingsBackdrop");
const settingsClose = document.getElementById("settingsClose");
const settingsSave = document.getElementById("settingsSave");
const modelApiInput = document.getElementById("modelApi");
const modelStatus = document.getElementById("modelStatus");
const modelStatusDot = modelStatus?.querySelector(".status-dot");
const modelStatusText = modelStatus?.querySelector(".status-text");
const modelSelect = document.getElementById("modelSelect");
const refreshModelsBtn = document.getElementById("refreshModels");
const newChatBtn = document.getElementById("newChatBtn");
const clearChatsBtn = document.getElementById("clearChatsBtn");
const statusDot = document.getElementById("ollamaDot");
const statusText = document.getElementById("ollamaStatus");
const checkStatusBtn = document.getElementById("checkStatus");
const terminalSideBtn = document.getElementById("terminalSideBtn");
const toggleSidebarBtn = document.getElementById("toggleSidebar");
const openSidebarBtn = document.getElementById("openSidebar");
const chatTitle = document.getElementById("chatTitle");
const exitBtn = document.getElementById("exitBtn");

const STORAGE_KEY = "cybersec_mkai_chats_v1";
const SIDEBAR_KEY = "cybersec_mkai_sidebar_v1";
const DEFAULT_MODEL_KEY = "cybersec_mkai_default_model_v1";
const OPENAI_MODEL_PREFIX = "openai:";
const DEFAULT_TITLE = "New Chat";
const DEFAULT_GREETING =
  "Hi I'm CyBersEc Mkiozne use this for your security analysis and dont share this for anybody Goodluck happy hacking";
const HOME_MESSAGE = "Lets Start Hacking";
const TYPING_SPEED = 18;
const TERMINAL_WS_PORT_OFFSET = 1;
const USE_PTY_TERMINAL = true;
const COMMAND_HINTS = new Set([
  "nmap",
  "msfconsole",
  "tshark",
  "sudo",
  "ssh",
  "curl",
  "wget",
  "ping",
  "traceroute",
  "nc",
  "netcat",
  "tcpdump",
  "dig",
  "nslookup",
  "whois",
  "hydra",
  "sqlmap",
  "airmon-ng",
  "airodump-ng",
  "aircrack-ng",
  "nikto",
  "wpscan",
  "gobuster",
  "dirb",
  "ffuf",
  "enum4linux",
  "smbclient",
  "smbmap",
  "msfvenom",
  "searchsploit",
  "subfinder",
]);
const INTERACTIVE_COMMANDS = new Set([
  "msfconsole",
  "msfdb",
  "nano",
  "vim",
  "vi",
  "top",
  "htop",
  "ssh",
  "mysql",
  "psql",
]);

const state = {
  conversations: [],
  activeId: null,
  busy: false,
  glitchTimer: null,
  glitchWords: [],
  defaultModel: "",
};

function safeStorageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    console.warn("Storage read failed:", error);
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    console.warn("Storage write failed:", error);
  }
}

function safeStorageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch (error) {
    console.warn("Storage remove failed:", error);
  }
}

function appendToTranscript(text) {
  if (!text) {
    return;
  }
  terminalTranscript += text;
  if (terminalTranscript.length > TERMINAL_TRANSCRIPT_LIMIT) {
    terminalTranscript = terminalTranscript.slice(-TERMINAL_TRANSCRIPT_LIMIT);
  }
}

let ptyTerminal = null;
let ptyFitAddon = null;
let ptySocket = null;
let ptyConnecting = false;
let ptyReady = false;
const pendingTerminalCommands = [];
let lastTerminalCommand = "";
let terminalTranscript = "";
const TERMINAL_TRANSCRIPT_LIMIT = 200000;
let lastPromptMeta = null;
let lastSuggestedCommand = "";
let modelTestState = "idle";
const terminalHistory = [];
let terminalHistoryIndex = -1;
let terminalHistoryDraft = "";

function resizeComposerInput() {
  if (!userInput) {
    return;
  }
  userInput.style.height = "auto";
  const styles = getComputedStyle(userInput);
  const maxHeight = Number.parseFloat(styles.maxHeight);
  const nextHeight = userInput.scrollHeight;
  if (Number.isFinite(maxHeight)) {
    userInput.style.height = `${Math.min(nextHeight, maxHeight)}px`;
  } else {
    userInput.style.height = `${nextHeight}px`;
  }
}

function closeChatMenus() {
  document.querySelectorAll(".chat-menu").forEach((menu) => {
    menu.classList.remove("open");
  });
}

function setStatus(online, message) {
  statusDot.classList.toggle("online", online);
  statusText.textContent = message;
}

function scrollToBottom() {
  chatWindow.scrollTop = chatWindow.scrollHeight;
}

function createMessageElement(role, content, options = {}) {
  const wrapper = document.createElement("div");
  wrapper.className = `message ${role}`;

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = role === "user" ? "ME" : "AI";

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = content;

  if (options.muted) {
    bubble.classList.add("muted");
  }

  if (role === "user") {
    wrapper.appendChild(bubble);
    wrapper.appendChild(avatar);
  } else {
    wrapper.appendChild(avatar);
    wrapper.appendChild(bubble);
  }

  return { wrapper, bubble };
}

function renderMessage(role, content, options) {
  const { wrapper, bubble } = createMessageElement(role, content, options);
  chatWindow.appendChild(wrapper);
  if (role === "assistant" && !options?.skipFormat) {
    decorateAssistantBubble(bubble, content);
  }
  return { wrapper, bubble };
}

function normalizeCommandLine(line) {
  let cleaned = line.trim();
  if (cleaned.startsWith("$") || cleaned.startsWith("#")) {
    cleaned = cleaned.slice(1).trim();
  }
  return cleaned;
}

function getCommandBase(command) {
  const normalized = normalizeCommandLine(command || "");
  if (!normalized) {
    return "";
  }
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (!tokens.length) {
    return "";
  }
  let index = 0;
  if (tokens[0] === "sudo") {
    index = 1;
    while (index < tokens.length && tokens[index].startsWith("-")) {
      index += 1;
    }
  }
  return (tokens[index] || tokens[0]).toLowerCase();
}

function isInteractiveCommand(command) {
  const base = getCommandBase(command);
  if (!base) {
    return false;
  }
  return INTERACTIVE_COMMANDS.has(base);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildTerminalPrompt(meta, command) {
  const user = escapeHtml(meta?.user || "user");
  const host = escapeHtml(meta?.host || "host");
  const cwd = escapeHtml(meta?.cwd || "~");
  const cmd = escapeHtml(command || "");
  const line1 =
    `<span class="t-light">┌──</span>` +
    `<span class="t-white">(</span>` +
    `<span class="t-bright"><b>${user}㉿${host}</b></span>` +
    `<span class="t-white">)</span>` +
    `<span class="t-white">-</span>` +
    `<span class="t-white">[</span>` +
    `<span class="t-bright"><b>${cwd}</b></span>` +
    `<span class="t-white">]</span>\n`;
  const line2 =
    `<span class="t-light">└─$ </span>` +
    `<span class="t-white"><b>${cmd}</b></span>\n\n`;
  return line1 + line2;
}

function isLikelyCommandLine(line) {
  const cleaned = normalizeCommandLine(line);
  if (!cleaned || cleaned.length > 200) {
    return false;
  }
  const firstToken = cleaned.split(/\s+/)[0];
  return COMMAND_HINTS.has(firstToken);
}

function splitContentBlocks(text) {
  const parts = [];
  const fence = "```";
  let index = 0;
  while (index < text.length) {
    const start = text.indexOf(fence, index);
    if (start === -1) {
      parts.push({ type: "text", text: text.slice(index) });
      break;
    }
    if (start > index) {
      parts.push({ type: "text", text: text.slice(index, start) });
    }
    const end = text.indexOf(fence, start + fence.length);
    if (end === -1) {
      parts.push({ type: "text", text: text.slice(start) });
      break;
    }
    const chunk = text.slice(start + fence.length, end);
    const firstNewline = chunk.indexOf("\n");
    let lang = "";
    let code = chunk;
    if (firstNewline !== -1) {
      lang = chunk.slice(0, firstNewline).trim();
      code = chunk.slice(firstNewline + 1);
    }
    parts.push({ type: "code", text: code.replace(/\s+$/, ""), lang });
    index = end + fence.length;
  }
  return parts;
}

function flashButton(button, text) {
  if (!button) {
    return;
  }
  const original = button.innerHTML;
  button.innerHTML = text;
  setTimeout(() => {
    button.innerHTML = original;
  }, 1200);
}

function copyToClipboard(text, button) {
  if (!text) {
    return;
  }
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(() => flashButton(button, "Copied"))
      .catch(() => flashButton(button, "Copy failed"));
    return;
  }
  const temp = document.createElement("textarea");
  temp.value = text;
  temp.setAttribute("readonly", "");
  temp.style.position = "absolute";
  temp.style.left = "-9999px";
  document.body.appendChild(temp);
  temp.select();
  try {
    document.execCommand("copy");
    flashButton(button, "Copied");
  } catch (error) {
    flashButton(button, "Copy failed");
  }
  document.body.removeChild(temp);
}

function createCommandBlock(commandText, labelText) {
  const block = document.createElement("div");
  block.className = "code-block";

  const actions = document.createElement("div");
  actions.className = "code-actions";

  const label = document.createElement("span");
  label.className = "code-label";
  label.textContent = labelText || "command";

  const actionGroup = document.createElement("div");
  actionGroup.className = "code-action-group";

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "code-action copy";
  copyBtn.textContent = "Copy";
  copyBtn.addEventListener("click", () => copyToClipboard(commandText, copyBtn));

  const runBtn = document.createElement("button");
  runBtn.type = "button";
  runBtn.className = "code-action run";
  runBtn.innerHTML = '<span class="code-action-icon">>_</span> Run';
  runBtn.addEventListener("click", () => runCommandInTerminal(commandText));

  if (isCommandLabel(labelText)) {
    lastSuggestedCommand = commandText.trim();
  }

  actionGroup.appendChild(copyBtn);
  actionGroup.appendChild(runBtn);
  actions.appendChild(label);
  actions.appendChild(actionGroup);

  const pre = document.createElement("pre");
  pre.className = "code-body";
  const code = document.createElement("code");
  code.textContent = commandText;
  pre.appendChild(code);

  block.appendChild(actions);
  block.appendChild(pre);
  return block;
}

function isCommandLabel(labelText) {
  const label = String(labelText || "").toLowerCase();
  return (
    label === "command" ||
    label === "bash" ||
    label === "sh" ||
    label === "zsh" ||
    label === "shell" ||
    label === "terminal" ||
    label === "cmd" ||
    label === "powershell" ||
    label === "pwsh"
  );
}

function decorateAssistantBubble(bubble, content) {
  if (!bubble) {
    return;
  }
  bubble.innerHTML = "";
  const parts = splitContentBlocks(content || "");
  parts.forEach((part) => {
    if (part.type === "code") {
      if (part.text.trim()) {
        bubble.appendChild(createCommandBlock(part.text, part.lang || "code"));
      }
      return;
    }

    const lines = part.text.split(/\r?\n/);
    let buffer = [];
    const flushBuffer = () => {
      if (!buffer.length) {
        return;
      }
      const textBlock = document.createElement("div");
      textBlock.className = "message-text";
      textBlock.textContent = buffer.join("\n");
      bubble.appendChild(textBlock);
      buffer = [];
    };

    lines.forEach((line, index) => {
      if (isLikelyCommandLine(line)) {
        flushBuffer();
        const commandText = normalizeCommandLine(line);
        bubble.appendChild(createCommandBlock(commandText, "command"));
        return;
      }
      buffer.push(line);
      if (index === lines.length - 1) {
        flushBuffer();
      }
    });
  });
}

function setBusy(isBusy) {
  state.busy = isBusy;
  userInput.disabled = isBusy;
  document.getElementById("sendBtn").disabled = isBusy;
  modelSelect.disabled = isBusy;
}

function saveConversations() {
  safeStorageSet(STORAGE_KEY, JSON.stringify(state.conversations));
}

function loadConversations() {
  const raw = safeStorageGet(STORAGE_KEY);
  if (!raw) {
    return;
  }
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      state.conversations = parsed;
    }
  } catch (error) {
    state.conversations = [];
  }
}

function loadDefaultModel() {
  state.defaultModel = safeStorageGet(DEFAULT_MODEL_KEY) || "";
}

function saveDefaultModel(model) {
  state.defaultModel = model || "";
  safeStorageSet(DEFAULT_MODEL_KEY, state.defaultModel);
}

function createConversation(title = DEFAULT_TITLE) {
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    title,
    messages: [{ role: "assistant", content: DEFAULT_GREETING }],
    model: state.defaultModel || "",
    introTyped: false,
  };
}

function getActiveConversation() {
  return state.conversations.find((conversation) => conversation.id === state.activeId) || null;
}

function ensureConversationForAction() {
  let conversation = getActiveConversation();
  if (conversation) {
    return conversation;
  }
  const fresh = createConversation();
  state.conversations.unshift(fresh);
  setActiveConversation(fresh.id);
  return fresh;
}

function ensureActiveConversation() {
  if (state.conversations.length === 0) {
    state.activeId = null;
    return;
  }

  if (!state.activeId) {
    return;
  }

  const exists = state.conversations.some((conversation) => conversation.id === state.activeId);
  if (!exists) {
    state.activeId = null;
  }
}

function syncInputs() {
  const conversation = getActiveConversation();
  if (!conversation) {
    chatTitle.textContent = "Home";
    if (state.defaultModel) {
      modelSelect.value = state.defaultModel;
    }
    setBusy(state.busy);
    return;
  }
  if (conversation.model) {
    modelSelect.value = conversation.model;
  }
  chatTitle.textContent = conversation.title || DEFAULT_TITLE;
  setBusy(state.busy);
}

function renderChatList() {
  chatList.innerHTML = "";
  state.conversations.forEach((conversation) => {
    const row = document.createElement("div");
    row.className = "chat-row";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "chat-item";
    if (conversation.id === state.activeId) {
      button.classList.add("active");
    }

    const title = document.createElement("span");
    title.className = "chat-item-title";
    title.textContent = conversation.title || DEFAULT_TITLE;

    button.appendChild(title);
    button.addEventListener("click", () => setActiveConversation(conversation.id));

    const menuWrap = document.createElement("div");
    menuWrap.className = "chat-menu";

    const menuBtn = document.createElement("button");
    menuBtn.type = "button";
    menuBtn.className = "chat-menu-btn";
    menuBtn.setAttribute("aria-label", "Chat options");
    menuBtn.innerHTML =
      '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.8"></circle><circle cx="12" cy="12" r="1.8"></circle><circle cx="12" cy="19" r="1.8"></circle></svg>';

    const menuPop = document.createElement("div");
    menuPop.className = "chat-menu-pop";

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "chat-menu-action danger";
    deleteBtn.textContent = "Delete";

    menuPop.appendChild(deleteBtn);
    menuWrap.appendChild(menuBtn);
    menuWrap.appendChild(menuPop);

    menuBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      const isOpen = menuWrap.classList.contains("open");
      closeChatMenus();
      if (!isOpen) {
        menuWrap.classList.add("open");
      }
    });

    menuWrap.addEventListener("click", (event) => {
      event.stopPropagation();
    });

    deleteBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      closeChatMenus();
      let confirmed = true;
      try {
        if (typeof window.confirm === "function") {
          confirmed = window.confirm("ARE YOU SURE?");
        }
      } catch (error) {
        confirmed = true;
      }
      if (!confirmed) {
        return;
      }
      deleteConversation(conversation.id);
    });

    row.appendChild(button);
    row.appendChild(menuWrap);
    chatList.appendChild(row);
  });
}

function renderConversation() {
  chatWindow.innerHTML = "";
  stopHomeGlitch();
  const conversation = getActiveConversation();
  if (!conversation) {
    renderHome();
    return;
  }
  document.body.classList.remove("home-active");
  const messages = conversation.messages || [];
  let startIndex = 0;
  if (
    messages.length > 0 &&
    messages[0].role === "assistant" &&
    conversation.introTyped === false
  ) {
    const { bubble } = renderMessage("assistant", "", { skipFormat: true });
    typewriter(bubble, messages[0].content, () => {
      conversation.introTyped = true;
      saveConversations();
      decorateAssistantBubble(bubble, messages[0].content);
      scrollToBottom();
    });
    startIndex = 1;
  }

  for (let i = startIndex; i < messages.length; i += 1) {
    renderMessage(messages[i].role, messages[i].content);
  }
  scrollToBottom();
}

function setActiveConversation(id) {
  state.activeId = id;
  saveConversations();
  renderChatList();
  renderConversation();
  syncInputs();
}

function deleteConversation(id) {
  const index = state.conversations.findIndex((conversation) => conversation.id === id);
  if (index === -1) {
    return;
  }
  const wasActive = state.activeId === id;
  state.conversations.splice(index, 1);

  if (wasActive) {
    state.activeId = null;
  }

  saveConversations();
  renderChatList();
  renderConversation();
  syncInputs();
}

function clearAllConversations() {
  state.conversations = [];
  state.activeId = null;
  safeStorageRemove(STORAGE_KEY);
  renderChatList();
  renderConversation();
  syncInputs();
}

function updateConversationTitle(conversation, content) {
  if (conversation.title && conversation.title !== DEFAULT_TITLE) {
    return;
  }
  conversation.title = content.slice(0, 28);
  chatTitle.textContent = conversation.title;
}

function formatBytes(bytes) {
  if (!bytes) {
    return "0 B";
  }
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  const value = bytes / Math.pow(k, index);
  const formatted = index === 0 ? value.toFixed(0) : value.toFixed(1);
  return `${formatted} ${sizes[index]}`;
}

function getTerminalWsUrl() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const hostname = window.location.hostname || "localhost";
  const basePort = window.location.port
    ? Number.parseInt(window.location.port, 10)
    : window.location.protocol === "https:"
      ? 443
      : 80;
  let wsPort = basePort + TERMINAL_WS_PORT_OFFSET;
  if (!Number.isFinite(wsPort) || wsPort <= 0 || wsPort > 65535) {
    wsPort = basePort;
  }
  return `${protocol}//${hostname}:${wsPort}/terminal`;
}

function isPtySupported() {
  const fitAddonCtor = window.FitAddon?.FitAddon || window.FitAddon;
  return USE_PTY_TERMINAL && Boolean(window.Terminal && fitAddonCtor);
}

function ensurePtyTerminal() {
  if (!terminalOutput || !isPtySupported()) {
    return false;
  }
  if (!ptyTerminal) {
    terminalOutput.innerHTML = "";
    const container = document.createElement("div");
    container.className = "terminal-xterm";
    terminalOutput.appendChild(container);
    ptyTerminal = new window.Terminal({
      cursorBlink: true,
      cursorStyle: "block",
      fontFamily: '"Space Mono", monospace',
      fontSize: 12,
      theme: {
        background: "#000000",
        foreground: "#b7ffb5",
        cursor: "#60f6a6",
        selection: "rgba(40, 255, 170, 0.25)",
      },
    });
    const FitAddonCtor = window.FitAddon?.FitAddon || window.FitAddon;
    if (!FitAddonCtor) {
      return false;
    }
    ptyFitAddon = new FitAddonCtor();
    ptyTerminal.loadAddon(ptyFitAddon);
    ptyTerminal.open(container);
    ptyFitAddon.fit();
    ptyTerminal.onData((data) => {
      if (ptySocket?.readyState === WebSocket.OPEN) {
        ptySocket.send(data);
      }
    });
  }
  document.body.classList.add("terminal-pty");
  if (terminalProcessing) {
    terminalProcessing.style.display = "none";
  }
  return true;
}

function sendPtyResize() {
  if (!ptyTerminal || !ptySocket || ptySocket.readyState !== WebSocket.OPEN) {
    return;
  }
  const cols = ptyTerminal.cols;
  const rows = ptyTerminal.rows;
  ptySocket.send(JSON.stringify({ type: "resize", cols, rows }));
}

function flushPendingTerminalCommands() {
  if (!ptyTerminal || !ptySocket || ptySocket.readyState !== WebSocket.OPEN) {
    return;
  }
  while (pendingTerminalCommands.length > 0) {
    const command = pendingTerminalCommands.shift();
    if (!command) {
      continue;
    }
    ptySocket.send(`${command}\n`);
  }
}

function connectPtySocket() {
  if (!ensurePtyTerminal()) {
    appendTerminalLine("Terminal UI not available. Check xterm.js load.", "error");
    return false;
  }
  if (
    ptySocket &&
    (ptySocket.readyState === WebSocket.OPEN || ptySocket.readyState === WebSocket.CONNECTING)
  ) {
    return true;
  }
  if (ptyConnecting) {
    return true;
  }
  const url = getTerminalWsUrl();
  ptyConnecting = true;
  try {
    ptySocket = new WebSocket(url);
  } catch (error) {
    ptyConnecting = false;
    appendTerminalLine("Failed to open terminal socket.", "error");
    return false;
  }
  ptySocket.binaryType = "arraybuffer";
  ptySocket.onopen = () => {
    ptyConnecting = false;
    ptyReady = true;
    if (ptyFitAddon) {
      ptyFitAddon.fit();
    }
    sendPtyResize();
    flushPendingTerminalCommands();
  };
  ptySocket.onmessage = (event) => {
    if (!ptyTerminal) {
      return;
    }
    if (event.data instanceof ArrayBuffer) {
      const data = new Uint8Array(event.data);
      ptyTerminal.write(data);
      appendToTranscript(new TextDecoder().decode(data));
      return;
    }
    if (typeof event.data === "string") {
      ptyTerminal.write(event.data);
      appendToTranscript(event.data);
    }
  };
  ptySocket.onclose = () => {
    ptyConnecting = false;
    ptyReady = false;
    if (ptyTerminal) {
      ptyTerminal.writeln("\r\n[terminal disconnected]");
    }
    if (pendingTerminalCommands.length) {
      const queued = pendingTerminalCommands.splice(0);
      queued.forEach((cmd) => runTerminalCommandFallback(cmd));
    }
  };
  ptySocket.onerror = () => {
    ptyConnecting = false;
    ptyReady = false;
    if (ptyTerminal) {
      ptyTerminal.writeln("\r\n[terminal connection error]");
    }
    if (pendingTerminalCommands.length) {
      const queued = pendingTerminalCommands.splice(0);
      queued.forEach((cmd) => runTerminalCommandFallback(cmd));
    }
  };
  return true;
}

function openTerminalModal() {
  if (!terminalModal) {
    return Promise.resolve(null);
  }
  terminalModal.classList.add("open");
  terminalModal.setAttribute("aria-hidden", "false");
  if (isPtySupported()) {
    connectPtySocket();
    return Promise.resolve(null);
  }
  return loadTerminalPrompt();
}

function closeTerminalModal() {
  if (!terminalModal) {
    return;
  }
  terminalModal.classList.remove("open");
  terminalModal.setAttribute("aria-hidden", "true");
}

function openSettingsModal() {
  if (!settingsModal) {
    return;
  }
  settingsModal.classList.add("open");
  settingsModal.setAttribute("aria-hidden", "false");
  setModelStatus("idle");
  loadOpenAIKeyStatus();
}

function closeSettingsModal() {
  if (!settingsModal) {
    return;
  }
  settingsModal.classList.remove("open");
  settingsModal.setAttribute("aria-hidden", "true");
}

function saveSettings() {
  if (settingsSave?.disabled) {
    return;
  }
  saveOpenAIKey();
}

function setSettingsStatus(dot, text, state, message) {
  if (!dot || !text) {
    return;
  }
  dot.classList.remove("ok", "bad", "testing");
  if (state === "ok") {
    dot.classList.add("ok");
    text.textContent = message || "Working";
    return;
  }
  if (state === "bad") {
    dot.classList.add("bad");
    text.textContent = message || "Not working";
    return;
  }
  if (state === "testing") {
    dot.classList.add("testing");
    text.textContent = message || "Testing...";
    return;
  }
  text.textContent = message || "Not saved";
}

function updateSaveAvailability() {
  if (!settingsSave) {
    return;
  }
  settingsSave.disabled = false;
}

function setModelStatus(state, message) {
  modelTestState = state;
  setSettingsStatus(modelStatusDot, modelStatusText, state, message);
  updateSaveAvailability();
}

async function loadOpenAIKeyStatus() {
  if (!modelApiInput) {
    return;
  }
  try {
    const response = await fetch("/api/openai/key");
    if (!response.ok) {
      setModelStatus("idle");
      return;
    }
    const payload = await response.json();
    if (payload?.present) {
      modelApiInput.value = "";
      if (payload?.source === "env") {
        modelApiInput.placeholder = "Using environment key";
        setModelStatus("ok", "Using environment key");
        return;
      }
      const hint = payload?.hint ? `Saved (${payload.hint})` : "Saved on server";
      modelApiInput.placeholder = hint;
      setModelStatus("ok", "Saved on server");
      return;
    }
    modelApiInput.placeholder = "sk-...";
    setModelStatus("idle", "Not saved");
  } catch (error) {
    setModelStatus("idle", "Not saved");
  }
}

async function saveOpenAIKey() {
  const key = modelApiInput?.value.trim() || "";
  try {
    const response = await fetch("/api/openai/key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload?.ok === false) {
      setModelStatus("bad", payload?.error || "Save failed");
      return;
    }
    modelApiInput.value = "";
    modelApiInput.placeholder = key ? "Saved on server" : "sk-...";
    setModelStatus(key ? "ok" : "idle", key ? "Saved on server" : "Removed");
    flashButton(settingsSave, "Saved");
    loadModels({ reportOpenAIStatus: Boolean(key) });
  } catch (error) {
    setModelStatus("bad", "Save failed");
  }
}

function appendTerminalLine(text, className) {
  if (ptyTerminal && document.body.classList.contains("terminal-pty")) {
    if (className === "error") {
      ptyTerminal.writeln(`\x1b[31m${text}\x1b[0m`);
    } else if (className === "muted") {
      ptyTerminal.writeln(`\x1b[2m${text}\x1b[0m`);
    } else {
      ptyTerminal.writeln(text);
    }
    appendToTranscript(`${text}\n`);
    return null;
  }
  if (!terminalOutput) {
    return null;
  }
  const line = document.createElement("div");
  line.className = className ? `terminal-line ${className}` : "terminal-line";
  line.textContent = text;
  terminalOutput.appendChild(line);
  terminalOutput.scrollTop = terminalOutput.scrollHeight;
  appendToTranscript(`${text}\n`);
  return line;
}

function appendTerminalOutput(text, className) {
  if (!text) {
    return;
  }
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (line === "" && index === lines.length - 1) {
      return;
    }
    appendTerminalLine(line, className);
  });
}

async function runTerminalCommandFallback(command) {
  if (!command) {
    return;
  }
  if (!terminalOutput) {
    return;
  }
  const loadingPrompt = buildTerminalPrompt(lastPromptMeta, command);
  terminalOutput.innerHTML = loadingPrompt + "Running...\n";
  terminalOutput.scrollTop = terminalOutput.scrollHeight;
  if (terminalProcessing) {
    terminalProcessing.style.display = "inline";
  }
  try {
    const response = await fetch("/api/terminal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command }),
    });
    let payload = null;
    try {
      payload = await response.json();
    } catch (error) {
      payload = null;
    }
    if (!response.ok) {
      const message = payload?.error || "Command failed.";
      terminalOutput.innerHTML = loadingPrompt + escapeHtml(message);
      return;
    }
    lastPromptMeta = payload?.prompt || lastPromptMeta;
    const promptHtml = buildTerminalPrompt(lastPromptMeta, command);
    const outputText = [payload?.stdout || "", payload?.stderr || ""].join("");
    terminalOutput.innerHTML = promptHtml;
    terminalOutput.appendChild(
      document.createTextNode(outputText || "(no output)\n")
    );
    terminalOutput.scrollTop = terminalOutput.scrollHeight;
    terminalTranscript = terminalOutput.textContent || "";
  } catch (error) {
    terminalOutput.innerHTML =
      loadingPrompt + escapeHtml("Failed to reach local terminal service.");
  } finally {
    if (terminalProcessing) {
      terminalProcessing.style.display = "none";
    }
  }
}

function runTerminalCommand(command) {
  if (!command) {
    return;
  }
  lastTerminalCommand = command;
  recordTerminalHistory(command);
  if (isPtySupported() && connectPtySocket()) {
    if (ptySocket?.readyState === WebSocket.OPEN) {
      ptySocket.send(`${command}\n`);
    } else {
      pendingTerminalCommands.push(command);
    }
    return;
  }
  if (isInteractiveCommand(command)) {
    openSystemTerminal(command);
    if (terminalOutput) {
      const promptHtml = buildTerminalPrompt(lastPromptMeta, command);
      terminalOutput.innerHTML = promptHtml;
      terminalOutput.appendChild(
        document.createTextNode("Opened in system terminal (interactive command).\n")
      );
      terminalOutput.scrollTop = terminalOutput.scrollHeight;
    }
    return;
  }
  runTerminalCommandFallback(command);
}

async function fetchPromptMeta() {
  try {
    const response = await fetch("/api/terminal/prompt", { cache: "no-store" });
    if (!response.ok) {
      return null;
    }
    const payload = await response.json();
    return payload?.prompt || null;
  } catch (error) {
    return null;
  }
}

async function fetchCommandOutput(command) {
  try {
    const response = await fetch("/api/terminal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command }),
    });
    if (!response.ok) {
      return { output: null, payload: null };
    }
    const payload = await response.json();
    const output = (payload?.stdout || "").trim();
    return { output, payload };
  } catch (error) {
    return { output: null, payload: null };
  }
}

async function fetchPromptViaCommands() {
  const pwdResult = await fetchCommandOutput("pwd");
  if (pwdResult?.payload?.prompt) {
    return pwdResult.payload.prompt;
  }
  const [userResult, hostResult, homeResult] = await Promise.all([
    fetchCommandOutput("whoami"),
    fetchCommandOutput("hostname"),
    fetchCommandOutput("echo $HOME"),
  ]);

  const user = userResult.output || "user";
  const host = hostResult.output || "host";
  const cwdRaw = pwdResult.output || "~";
  const home = homeResult.output || "";
  let cwd = cwdRaw;
  if (home && cwdRaw.startsWith(home)) {
    const suffix = cwdRaw.slice(home.length);
    cwd = suffix ? `~${suffix}` : "~";
  }
  return { user, host, cwd };
}

function loadTerminalPrompt() {
  if (!terminalOutput) {
    return Promise.resolve(null);
  }
  terminalOutput.textContent = "Loading prompt...";
  if (terminalProcessing) {
    terminalProcessing.style.display = "none";
  }
  if (terminalProcessing) {
    terminalProcessing.style.display = "inline";
  }
  return fetchPromptMeta()
    .then(async (meta) => {
      if (!meta) {
        return fetchPromptViaCommands();
      }
      return meta;
    })
    .then((meta) => {
      lastPromptMeta = meta || lastPromptMeta;
      if (!lastPromptMeta) {
        terminalOutput.textContent = "Unable to load prompt.";
        return;
      }
      terminalOutput.innerHTML = buildTerminalPrompt(lastPromptMeta, "");
      terminalTranscript = terminalOutput.textContent || "";
    })
    .catch(() => {
      terminalOutput.textContent = "Unable to load prompt.";
    })
    .finally(() => {
      if (terminalProcessing) {
        terminalProcessing.style.display = "none";
      }
    });
}

async function openSystemTerminal(command) {
  const normalized = normalizeCommandLine(command || "");
  const requestBody = normalized ? { command: normalized } : null;
  try {
    const response = await fetch("/api/terminal/open", {
      method: "POST",
      headers: requestBody ? { "Content-Type": "application/json" } : undefined,
      body: requestBody ? JSON.stringify(requestBody) : undefined,
    });
    let payload = null;
    try {
      payload = await response.json();
    } catch (error) {
      payload = null;
    }
    if (!response.ok) {
      return false;
    }
    return true;
  } catch (error) {
    return false;
  }
}

function rerunLastTerminalCommand() {
  if (!lastTerminalCommand) {
    if (terminalOutput) {
      terminalOutput.textContent = "No command to rerun yet.";
    }
    return;
  }
  runCommandInTerminal(lastTerminalCommand);
}

function copyTerminalTranscript() {
  const text = terminalOutput?.textContent || "";
  if (!text.trim()) {
    if (terminalOutput) {
      terminalOutput.textContent = "No terminal output to copy yet.";
    }
    return;
  }
  copyToClipboard(text, terminalCopy);
}

function saveTerminalTranscript() {
  const text = terminalOutput?.textContent || "";
  if (!text.trim()) {
    if (terminalOutput) {
      terminalOutput.textContent = "No terminal output to save yet.";
    }
    return;
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const blob = new Blob([text], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `terminal-log-${timestamp}.txt`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  flashButton(terminalSave, "Saved");
}

function runCommandInTerminal(command) {
  openTerminalAndRun(command);
}

function openLastSuggestedCommand() {
  if (lastSuggestedCommand) {
    openTerminalAndRun(lastSuggestedCommand);
    return;
  }
  openTerminalAndRun();
}

async function openTerminalAndRun(command) {
  const normalized = normalizeCommandLine(command || "");
  if (!terminalModal || !terminalOutput) {
    if (normalized) {
      openSystemTerminal(normalized);
      return;
    }
    openSystemTerminal();
    return;
  }
  await openTerminalModal();
  if (terminalInput) {
    terminalInput.focus();
  }
  if (!normalized) {
    return;
  }
  lastSuggestedCommand = normalized;
  if (terminalInput) {
    terminalInput.value = normalized;
  }
  if (isPtySupported() && connectPtySocket()) {
    lastTerminalCommand = normalized;
    recordTerminalHistory(normalized);
    if (ptySocket?.readyState === WebSocket.OPEN) {
      ptySocket.send(`${normalized}\n`);
    } else {
      pendingTerminalCommands.push(normalized);
    }
    if (terminalInput) {
      terminalInput.value = "";
    }
    return;
  }
  if (isInteractiveCommand(normalized)) {
    openSystemTerminal(normalized);
    if (terminalOutput) {
      const promptHtml = buildTerminalPrompt(lastPromptMeta, normalized);
      terminalOutput.innerHTML = promptHtml;
      terminalOutput.appendChild(
        document.createTextNode("Opened in system terminal (interactive command).\n")
      );
      terminalOutput.scrollTop = terminalOutput.scrollHeight;
    }
    if (terminalInput) {
      terminalInput.value = "";
    }
    return;
  }
  runTerminalCommand(normalized);
  if (terminalInput) {
    terminalInput.value = "";
  }
}

function recordTerminalHistory(command) {
  const normalized = normalizeCommandLine(command || "");
  if (!normalized) {
    return;
  }
  if (terminalHistory[terminalHistory.length - 1] !== normalized) {
    terminalHistory.push(normalized);
  }
  terminalHistoryIndex = terminalHistory.length;
  terminalHistoryDraft = "";
}

function handleTerminalHistoryKey(event) {
  if (!terminalInput) {
    return;
  }
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
    return;
  }
  if (!terminalHistory.length) {
    return;
  }
  event.preventDefault();
  if (terminalHistoryIndex === -1 || terminalHistoryIndex === terminalHistory.length) {
    terminalHistoryDraft = terminalInput.value;
  }
  if (event.key === "ArrowUp") {
    terminalHistoryIndex = Math.max(0, terminalHistoryIndex - 1);
  } else {
    terminalHistoryIndex = Math.min(terminalHistory.length, terminalHistoryIndex + 1);
  }
  if (terminalHistoryIndex >= terminalHistory.length) {
    terminalInput.value = terminalHistoryDraft;
    return;
  }
  terminalInput.value = terminalHistory[terminalHistoryIndex];
  const end = terminalInput.value.length;
  requestAnimationFrame(() => terminalInput.setSelectionRange(end, end));
}

function addAttachmentMessage(file) {
  const conversation = ensureConversationForAction();
  const isImage = file.type && file.type.startsWith("image/");
  const label = `Attached ${isImage ? "image" : "file"}: ${file.name} (${formatBytes(
    file.size
  )})`;
  conversation.messages.push({ role: "user", content: label });
  renderMessage("user", label);
  renderChatList();
  saveConversations();
  scrollToBottom();
}

function typewriter(bubble, text, onDone) {
  let index = 0;
  bubble.classList.add("typing");
  bubble.dataset.text = "";

  const tick = () => {
    bubble.textContent = text.slice(0, index);
    bubble.dataset.text = bubble.textContent;
    if (index < text.length) {
      index += 1;
      scrollToBottom();
      setTimeout(tick, TYPING_SPEED);
      return;
    }
    bubble.textContent = text;
    bubble.dataset.text = text;
    bubble.classList.remove("typing");
    if (typeof onDone === "function") {
      onDone();
    }
  };

  tick();
}

function renderHome() {
  chatWindow.innerHTML = "";
  document.body.classList.add("home-active");
  stopHomeGlitch();
  const wrap = document.createElement("div");
  wrap.className = "home-screen";
  const title = document.createElement("div");
  title.className = "home-title";
  const titleText = document.createElement("span");
  titleText.className = "home-title-text";
  title.appendChild(titleText);
  wrap.appendChild(title);
  chatWindow.appendChild(wrap);
  typewriter(titleText, HOME_MESSAGE, () => {
    startHomeGlitch(titleText);
  });
  setBusy(state.busy);
}

function stopHomeGlitch() {
  if (state.glitchTimer) {
    clearInterval(state.glitchTimer);
    state.glitchTimer = null;
  }
  state.glitchWords = [];
}

function wrapHomeWords(textEl) {
  const text = textEl.textContent.trim();
  if (!text) {
    return [];
  }
  const words = text.split(/\s+/);
  textEl.textContent = "";
  const spans = [];
  words.forEach((word, index) => {
    const span = document.createElement("span");
    span.className = "glitch-word";
    span.textContent = word;
    span.dataset.text = word;
    textEl.appendChild(span);
    spans.push(span);
    if (index < words.length - 1) {
      textEl.appendChild(document.createTextNode(" "));
    }
  });
  return spans;
}

function startHomeGlitch(textEl) {
  const words = wrapHomeWords(textEl);
  if (words.length === 0) {
    return;
  }
  state.glitchWords = words;
  let lastIndex = -1;
  let firstRun = true;

  const trigger = () => {
    if (!state.glitchWords.length) {
      return;
    }
    let index = 0;
    if (!firstRun) {
      index = Math.floor(Math.random() * state.glitchWords.length);
      if (state.glitchWords.length > 1 && index === lastIndex) {
        index = (index + 1) % state.glitchWords.length;
      }
    }
    firstRun = false;
    const word = state.glitchWords[index];
    lastIndex = index;
    word.classList.add("glitch-on");
    setTimeout(() => {
      word.classList.remove("glitch-on");
    }, 420);
  };

  trigger();
  state.glitchTimer = setInterval(trigger, 3000);
}

async function checkHealth() {
  try {
    const response = await fetch("/api/ollama/health");
    if (!response.ok) {
      throw new Error("Ollama not reachable");
    }
    const data = await response.json();
    const version = data?.version ? `v${data.version}` : "online";
    setStatus(true, `Ollama: ${version}`);
    return true;
  } catch (error) {
    setStatus(false, "Ollama: offline");
    return false;
  }
}

async function loadModels(options = {}) {
  const { reportOpenAIStatus = false } = options;
  modelSelect.innerHTML = "";
  const ollamaGroup = document.createElement("optgroup");
  ollamaGroup.label = "Ollama";
  const openaiGroup = document.createElement("optgroup");
  openaiGroup.label = "OpenAI";
  const claudeGroup = document.createElement("optgroup");
  claudeGroup.label = "Claude";
  let hasOllamaModels = false;
  let hasOpenAIModels = false;
  try {
    const response = await fetch("/api/ollama/tags");
    if (!response.ok) {
      throw new Error("Failed to load models");
    }
    const data = await response.json();
    const models = data.models || [];
    models.forEach((model) => {
      const option = document.createElement("option");
      option.value = model.name;
      option.textContent = model.name;
      ollamaGroup.appendChild(option);
      hasOllamaModels = true;
    });
  } catch (error) {
    hasOllamaModels = false;
  }
  try {
    const response = await fetch("/api/openai/models");
    if (!response.ok) {
      if (reportOpenAIStatus) {
        setModelStatus("bad", `Not working (${response.status})`);
      }
      throw new Error("OpenAI model load failed");
    }
    const data = await response.json();
    const models = data.models || [];
    models.forEach((model) => {
      const option = document.createElement("option");
      option.value = `${OPENAI_MODEL_PREFIX}${model.id}`;
      option.textContent = model.id;
      openaiGroup.appendChild(option);
      hasOpenAIModels = true;
    });
    if (reportOpenAIStatus) {
      setModelStatus("ok", hasOpenAIModels ? "Working" : "No models");
    }
  } catch (error) {
    hasOpenAIModels = false;
    if (reportOpenAIStatus) {
      setModelStatus("bad", "Not working");
    }
  } finally {
    if (!hasOllamaModels) {
      const option = document.createElement("option");
      option.textContent = "No local models";
      option.value = "";
      option.disabled = true;
      ollamaGroup.appendChild(option);
    }
    if (!hasOpenAIModels) {
      const option = document.createElement("option");
      option.textContent = "Add OpenAI key in Settings";
      option.value = "";
      option.disabled = true;
      openaiGroup.appendChild(option);
    }
    const claudeOption = document.createElement("option");
    claudeOption.textContent = "Claude AI (coming soon)";
    claudeOption.value = "";
    claudeOption.disabled = true;
    claudeGroup.appendChild(claudeOption);
    modelSelect.appendChild(ollamaGroup);
    modelSelect.appendChild(openaiGroup);
    modelSelect.appendChild(claudeGroup);
    const conversation = getActiveConversation();
    const options = Array.from(modelSelect.options)
      .filter((option) => !option.disabled)
      .map((option) => option.value)
      .filter(Boolean);
    const preferred = conversation?.model || state.defaultModel || options[0] || "";
    if (preferred && options.includes(preferred)) {
      modelSelect.value = preferred;
    }
    if (conversation) {
      conversation.model = modelSelect.value || "";
      saveConversations();
    } else if (modelSelect.value) {
      saveDefaultModel(modelSelect.value);
    }
  }
}

async function sendMessage(content) {
  if (state.busy) {
    return;
  }

  const conversation = ensureConversationForAction();

  const trimmed = content.trim();
  if (!trimmed) {
    return;
  }

  const userMessage = { role: "user", content: trimmed };
  conversation.messages.push(userMessage);
  updateConversationTitle(conversation, trimmed);
  renderChatList();
  renderMessage("user", trimmed);
  userInput.value = "";
  resizeComposerInput();
  saveConversations();

  const pending = renderMessage("assistant", "Thinking...");
  setBusy(true);

  const modelToUse = conversation.model || modelSelect.value || "llama3.1";
  try {
    if (!conversation.model && modelToUse) {
      conversation.model = modelToUse;
    }
    const isOpenAI = modelToUse.startsWith(OPENAI_MODEL_PREFIX);
    let endpoint = "/api/ollama";
    let payload = {
      model: modelToUse,
      messages: conversation.messages,
    };
    if (isOpenAI) {
      endpoint = "/api/openai/chat";
      payload = {
        model: modelToUse.slice(OPENAI_MODEL_PREFIX.length),
        messages: conversation.messages,
      };
    }
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    if (!response.ok) {
      const message = data?.error || "Request failed";
      throw new Error(message);
    }

    const assistantContent =
      data?.message?.content || data?.output || data?.text || "(no response)";
    conversation.messages.push({ role: "assistant", content: assistantContent });

    pending.bubble.textContent = assistantContent;
    decorateAssistantBubble(pending.bubble, assistantContent);
    saveConversations();
  } catch (error) {
    const message = error?.message ? String(error.message) : "";
    if (modelToUse.startsWith(OPENAI_MODEL_PREFIX)) {
      if (message.toLowerCase().includes("quota") || message.includes("429")) {
        pending.bubble.textContent =
          "OpenAI quota exceeded. Check billing and increase your monthly limits, then retry.";
      } else {
        pending.bubble.textContent = message
          ? `OpenAI error: ${message}`
          : "Sorry, I couldn't reach OpenAI. Check your API key in Settings.";
      }
    } else {
      pending.bubble.textContent = message
        ? `Ollama error: ${message}`
        : "Sorry, I couldn't reach Ollama. Make sure the container is running.";
    }
  } finally {
    setBusy(false);
    scrollToBottom();
  }
}

function setSidebarCollapsed(collapsed) {
  document.body.classList.toggle("sidebar-collapsed", collapsed);
  safeStorageSet(SIDEBAR_KEY, collapsed ? "1" : "0");
}

composer.addEventListener("submit", (event) => {
  event.preventDefault();
  sendMessage(userInput.value);
});

userInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") {
    return;
  }
  if (event.shiftKey) {
    event.preventDefault();
    const { selectionStart, selectionEnd, value } = userInput;
    const before = value.slice(0, selectionStart);
    const after = value.slice(selectionEnd);
    userInput.value = `${before}\n${after}`;
    const cursor = selectionStart + 1;
    userInput.selectionStart = cursor;
    userInput.selectionEnd = cursor;
    resizeComposerInput();
    return;
  }
  event.preventDefault();
  sendMessage(userInput.value);
});

userInput.addEventListener("input", () => {
  resizeComposerInput();
});

attachBtn.addEventListener("click", () => {
  ensureConversationForAction();
  fileInput.click();
});

fileInput.addEventListener("change", () => {
  const files = Array.from(fileInput.files || []);
  if (files.length === 0) {
    return;
  }
  files.forEach((file) => addAttachmentMessage(file));
  fileInput.value = "";
});

terminalBtn.addEventListener("click", () => {
  openLastSuggestedCommand();
});

terminalSideBtn?.addEventListener("click", () => {
  openLastSuggestedCommand();
});

terminalBackdrop?.addEventListener("click", () => {
  closeTerminalModal();
});

terminalClose?.addEventListener("click", () => {
  closeTerminalModal();
});

settingsBtn?.addEventListener("click", () => {
  openSettingsModal();
});

settingsBackdrop?.addEventListener("click", () => {
  closeSettingsModal();
});

settingsClose?.addEventListener("click", () => {
  closeSettingsModal();
});

settingsSave?.addEventListener("click", () => {
  saveSettings();
});

modelApiInput?.addEventListener("input", () => {
  modelApiInput.placeholder = "sk-...";
  setModelStatus("idle", "Not saved");
});

terminalInput?.addEventListener("keydown", (event) => {
  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    handleTerminalHistoryKey(event);
    return;
  }
  if (event.key !== "Enter") {
    return;
  }
  event.preventDefault();
  const command = terminalInput.value.trim();
  if (!command) {
    return;
  }
  terminalInput.value = "";
  runTerminalCommand(command);
});

terminalRerun?.addEventListener("click", () => {
  rerunLastTerminalCommand();
});

terminalCopy?.addEventListener("click", () => {
  copyTerminalTranscript();
});

terminalSave?.addEventListener("click", () => {
  saveTerminalTranscript();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") {
    return;
  }
  if (terminalModal?.classList.contains("open")) {
    closeTerminalModal();
  }
  if (settingsModal?.classList.contains("open")) {
    closeSettingsModal();
  }
});

window.addEventListener("resize", () => {
  if (!terminalModal?.classList.contains("open")) {
    return;
  }
  if (ptyFitAddon) {
    ptyFitAddon.fit();
  }
  sendPtyResize();
});

refreshModelsBtn.addEventListener("click", () => {
  loadModels();
});

checkStatusBtn.addEventListener("click", () => {
  checkHealth();
});

newChatBtn.addEventListener("click", () => {
  const fresh = createConversation();
  state.conversations.unshift(fresh);
  setActiveConversation(fresh.id);
  saveConversations();
});

clearChatsBtn.addEventListener("click", () => {
  let confirmed = true;
  try {
    if (typeof window.confirm === "function") {
      confirmed = window.confirm("Clear all chat history?");
    }
  } catch (error) {
    confirmed = true;
  }
  if (!confirmed) {
    return;
  }
  clearAllConversations();
});

modelSelect.addEventListener("change", () => {
  const conversation = getActiveConversation();
  if (conversation) {
    conversation.model = modelSelect.value;
    saveConversations();
  }
  saveDefaultModel(modelSelect.value);
});

toggleSidebarBtn.addEventListener("click", () => {
  setSidebarCollapsed(true);
});

openSidebarBtn.addEventListener("click", () => {
  setSidebarCollapsed(false);
});

exitBtn.addEventListener("click", async () => {
  exitBtn.disabled = true;
  exitBtn.textContent = "Stopping...";
  try {
    await fetch("/api/exit", { method: "POST" });
  } catch (error) {
    // Server may stop quickly; ignore network errors.
  } finally {
    setTimeout(() => {
      exitBtn.textContent = "Exit";
    }, 1500);
  }
});

document.addEventListener("click", () => {
  closeChatMenus();
});

(async () => {
  loadDefaultModel();
  loadConversations();
  ensureActiveConversation();
  renderChatList();
  renderConversation();
  syncInputs();

  const collapsed = safeStorageGet(SIDEBAR_KEY) === "1";
  setSidebarCollapsed(collapsed);

  await checkHealth();
  await loadModels();
})();
