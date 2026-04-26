const DEFAULT_SETTINGS = {
  excellentMax: 150,
  goodMax: 300,
  moderateMax: 500,
  pingInterval: 500,
  showOverlay: true
};

const SETTINGS_KEY = "okdriver.analytics.settings";

const settingsForm = document.getElementById("settingsForm");
const excellentMaxInput = document.getElementById("excellentMax");
const goodMaxInput = document.getElementById("goodMax");
const moderateMaxInput = document.getElementById("moderateMax");
const pingIntervalInput = document.getElementById("pingInterval");
const showOverlayInput = document.getElementById("showOverlay");
const resetDefaultsButton = document.getElementById("resetDefaults");
const settingsMessage = document.getElementById("settingsMessage");
const thresholdPreview = document.getElementById("thresholdPreview");

function readSettings() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch (error) {
    return { ...DEFAULT_SETTINGS };
  }
}

function writeSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function renderPreview(settings) {
  thresholdPreview.innerHTML = "";

  const rows = [
    {
      label: "Excellent",
      tone: "preview-excellent",
      range: `0 to ${settings.excellentMax} ms`
    },
    {
      label: "Good",
      tone: "preview-good",
      range: `${settings.excellentMax + 1} to ${settings.goodMax} ms`
    },
    {
      label: "Moderate",
      tone: "preview-moderate",
      range: `${settings.goodMax + 1} to ${settings.moderateMax} ms`
    },
    {
      label: "Poor",
      tone: "preview-poor",
      range: `${settings.moderateMax + 1}+ ms`
    }
  ];

  rows.forEach((row) => {
    const item = document.createElement("div");
    item.className = `preview-row ${row.tone}`;
    item.innerHTML = `<strong>${row.label}</strong><span>${row.range}</span>`;
    thresholdPreview.appendChild(item);
  });
}

function populateForm(settings) {
  excellentMaxInput.value = String(settings.excellentMax);
  goodMaxInput.value = String(settings.goodMax);
  moderateMaxInput.value = String(settings.moderateMax);
  pingIntervalInput.value = String(settings.pingInterval);
  showOverlayInput.checked = Boolean(settings.showOverlay);
  renderPreview(settings);
}

settingsForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const nextSettings = {
    excellentMax: Number(excellentMaxInput.value),
    goodMax: Number(goodMaxInput.value),
    moderateMax: Number(moderateMaxInput.value),
    pingInterval: Number(pingIntervalInput.value),
    showOverlay: showOverlayInput.checked
  };

  if (
    !Number.isFinite(nextSettings.excellentMax) ||
    !Number.isFinite(nextSettings.goodMax) ||
    !Number.isFinite(nextSettings.moderateMax) ||
    !Number.isFinite(nextSettings.pingInterval)
  ) {
    settingsMessage.textContent = "Enter valid numbers for each field.";
    return;
  }

  if (
    nextSettings.excellentMax >= nextSettings.goodMax ||
    nextSettings.goodMax >= nextSettings.moderateMax
  ) {
    settingsMessage.textContent =
      "Latency thresholds must increase from Excellent to Good to Moderate.";
    return;
  }

  if (nextSettings.pingInterval < 100) {
    settingsMessage.textContent = "The ping interval must be at least 100 ms.";
    return;
  }

  writeSettings(nextSettings);
  renderPreview(nextSettings);
  settingsMessage.textContent = "Settings saved.";
});

resetDefaultsButton.addEventListener("click", () => {
  writeSettings(DEFAULT_SETTINGS);
  populateForm(DEFAULT_SETTINGS);
  settingsMessage.textContent = "Defaults restored.";
});

populateForm(readSettings());
