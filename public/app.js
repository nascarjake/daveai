const form = document.querySelector("#askForm");
const questionInput = document.querySelector("#question");
const providerInput = document.querySelector("#provider");
const providerLabel = document.querySelector("#providerLabel");
const voiceToggle = document.querySelector("#voiceToggle");
const soundToggle = document.querySelector("#soundToggle");
const verdict = document.querySelector("#verdict");
const signal = document.querySelector("#signal");
const omen = document.querySelector("#omen");
const category = document.querySelector("#category");
const confidence = document.querySelector("#confidence");
const confidenceBar = document.querySelector("#confidenceBar");
const model = document.querySelector("#model");
const history = document.querySelector("#history");
const clock = document.querySelector("#clock");
const viewport = document.querySelector(".viewport");
const config = window.HAL_CONFIG || {};
const apiBaseUrl = String(config.apiBaseUrl || "").replace(/\/$/, "");

let audioContext;

setInterval(() => {
  clock.textContent = new Date().toLocaleTimeString([], { hour12: false });
}, 1000);

providerInput.addEventListener("change", () => {
  providerLabel.textContent = providerInput.value.toUpperCase();
  clack(110, 0.025);
});

questionInput.addEventListener("keydown", (event) => {
  if (event.key.length === 1 || event.key === "Backspace") {
    clack(170 + Math.random() * 90, 0.018);
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const question = questionInput.value.trim();
  if (!question) return;

  setBusy(true);
  renderPending();

  try {
    if (isMixedContentApi()) {
      throw new Error("MIXED CONTENT: GitHub Pages uses HTTPS, but API is HTTP");
    }

    const response = await fetch(`${apiBaseUrl}/api/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        question,
        provider: providerInput.value
      })
    });

    const packet = await response.json();
    if (!response.ok) throw new Error(packet.error || "TRANSMISSION FAILURE");

    renderDecision(packet);
    addHistory(question, packet);
    speak(packet);
  } catch (error) {
    renderDecision({
      verdict: "UNKNOWN",
      confidence: 0,
      category: "fault",
      signal: "TRANSMISSION FAILURE",
      omen: "Silence has entered the line.",
      rationale: error.message,
      provider: "local",
      model: "error"
    });
  } finally {
    setBusy(false);
  }
});

function setBusy(isBusy) {
  viewport.classList.toggle("thinking", isBusy);
  form.querySelector("button").disabled = isBusy;
}

function renderPending() {
  verdict.textContent = "...";
  signal.textContent = "CLASSIFYING";
  omen.textContent = "";
  category.textContent = "scanning";
  confidence.textContent = "--";
  confidenceBar.style.width = "0%";
  model.textContent = "listening";
}

function renderDecision(packet) {
  verdict.textContent = packet.verdict || "UNKNOWN";
  signal.textContent = packet.signal || "SIGNAL POOR";
  omen.textContent = packet.omen || "";
  category.textContent = packet.category || "unclassified";
  const percent = Math.round((packet.confidence || 0) * 100);
  confidence.textContent = `${percent}%`;
  confidenceBar.style.width = `${percent}%`;
  model.textContent = `${packet.provider || "local"}:${packet.model || "unknown"}`;

  if (packet.verdict === "YES") burst(420, 0.08);
  if (packet.verdict === "NO") burst(88, 0.12);
  if (packet.verdict === "UNKNOWN") burst(160, 0.08);
}

function isMixedContentApi() {
  return window.location.protocol === "https:" && apiBaseUrl.startsWith("http:");
}

function addHistory(question, packet) {
  const item = document.createElement("li");
  item.innerHTML = `<b>${packet.verdict}</b> ${escapeHtml(question)}`;
  history.prepend(item);
  while (history.children.length > 5) {
    history.lastElementChild.remove();
  }
}

function speak(packet) {
  if (!voiceToggle.checked || !("speechSynthesis" in window)) return;
  const line = [packet.verdict, packet.omen || packet.signal].filter(Boolean).join(". ");
  const utterance = new SpeechSynthesisUtterance(line);
  utterance.rate = 0.72;
  utterance.pitch = 0.62;
  utterance.volume = 0.78;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
}

function clack(frequency, duration) {
  if (!soundToggle.checked) return;
  const context = getAudioContext();
  if (!context) return;

  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "square";
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0.0001, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.08, context.currentTime + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + duration);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + duration);
}

function burst(frequency, duration) {
  for (let index = 0; index < 3; index += 1) {
    setTimeout(() => clack(frequency + index * 40, duration), index * 42);
  }
}

function getAudioContext() {
  audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
  if (audioContext.state === "suspended") {
    audioContext.resume();
  }
  return audioContext;
}

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#039;"
  })[character]);
}
