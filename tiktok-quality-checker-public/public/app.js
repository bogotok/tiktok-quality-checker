const $ = id => document.getElementById(id);
let checking = false;

const format = {
  bytes(value) {
    if (!Number.isFinite(value) || value <= 0) return "Not exposed";
    return value < 1048576 ? (value / 1024).toFixed(0) + " KB" : (value / 1048576).toFixed(2) + " MB";
  },
  fps(value) {
    if (!Number.isFinite(value) || value <= 0) return "Not exposed";
    return (Number.isInteger(value) ? value : value.toFixed(2)) + " fps";
  },
  bitrate(value) {
    if (!Number.isFinite(value) || value <= 0) return "Not exposed";
    return value >= 1e6 ? (value / 1e6).toFixed(2) + " Mbps" : (value / 1000).toFixed(0) + " Kbps";
  },
  duration(value) {
    if (!Number.isFinite(value) || value <= 0) return "Not exposed";
    const seconds = Math.round(value);
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return minutes ? minutes + "m " + String(remainder).padStart(2, "0") + "s" : remainder + "s";
  }
};

function metric(label, value, detail) {
  const card = document.createElement("div");
  card.className = "metric";
  const name = document.createElement("div");
  name.className = "label";
  name.textContent = label;
  const result = document.createElement("div");
  result.className = "value";
  result.textContent = value;
  card.append(name, result);
  if (detail) {
    const note = document.createElement("div");
    note.className = "detail";
    note.textContent = detail;
    card.append(note);
  }
  return card;
}

function showError(message) {
  $("reportPanel").hidden = true;
  $("progressPanel").hidden = true;
  $("errorBox").hidden = false;
  $("errorText").textContent = message;
  $("status").textContent = "Check failed";
  $("headline").textContent = "No verified report was produced.";
  $("subhead").textContent = "A failed public lookup does not prove that the TikTok post is private or restricted.";
  $("metrics").replaceChildren();
}

function showReport(report) {
  $("reportPanel").hidden = false;
  $("progressPanel").hidden = true;
  $("errorBox").hidden = true;
  $("metrics").replaceChildren();

  const shortSide = report.width && report.height ? Math.min(report.width, report.height) : 0;
  const resolution = shortSide ? shortSide + "p" : "Not exposed";
  const dimensions = report.width && report.height ? report.width + " × " + report.height : "Not exposed";
  const note = $("viewerNote");
  note.classList.remove("quality-low", "quality-hd", "quality-full", "quality-unknown");

  if (!shortSide) {
    note.classList.add("quality-unknown");
    $("viewerNoteTitle").textContent = "Resolution could not be verified.";
    $("viewerExplanation").textContent = "TikTok did not expose enough MP4 metadata to classify this rendition.";
    $("viewerNoteIcon").textContent = "i";
  } else if (shortSide < 720) {
    note.classList.add("quality-low");
    $("viewerNoteTitle").textContent = "Below-HD rendition detected.";
    $("viewerExplanation").textContent = "The inspected media has a short-side resolution below 720 pixels.";
    $("viewerNoteIcon").textContent = "!";
  } else if (shortSide >= 1080) {
    note.classList.add("quality-full");
    $("viewerNoteTitle").textContent = "1080p-or-higher rendition detected.";
    $("viewerExplanation").textContent = "The inspected media has a short-side resolution of at least 1080 pixels.";
    $("viewerNoteIcon").textContent = "✓";
  } else {
    note.classList.add("quality-hd");
    $("viewerNoteTitle").textContent = "HD rendition detected.";
    $("viewerExplanation").textContent = "The inspected media has a short-side resolution between 720 and 1079 pixels.";
    $("viewerNoteIcon").textContent = "HD";
  }

  const fps = format.fps(report.fps);
  const codec = report.videoCodec || "Not exposed";
  const bitrate = format.bitrate(report.bitrate);
  $("headline").textContent = shortSide
    ? "TikTok exposed a " + resolution + " rendition (" + dimensions + ")."
    : "The media was found, but its resolution was not exposed.";
  $("subhead").textContent = fps + " · " + codec + " · Estimated bitrate: " + bitrate + ".";
  $("status").textContent = "Analysis complete · " + report.sourceLabel + " · " + new Date().toLocaleTimeString();

  $("metrics").append(
    metric("Resolution", resolution, dimensions),
    metric("Frame rate", fps),
    metric("Video codec", codec),
    metric("Estimated bitrate", bitrate, report.bitrateMethod || ""),
    metric("File size", format.bytes(report.size)),
    metric("Duration", format.duration(report.duration)),
    metric("Audio", report.audioCodec || "Not exposed",
      report.sampleRate ? (report.sampleRate / 1000).toFixed(1) + " kHz" : ""),
    metric("HDR / Dolby Vision", report.hdrDolbyVision || "Not exposed")
  );
}

function validTikTokUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      (url.hostname === "tiktok.com" || url.hostname.endsWith(".tiktok.com"));
  } catch {
    return false;
  }
}

function setBusy(busy) {
  checking = busy;
  $("checkBtn").disabled = busy;
  $("clearBtn").disabled = busy;
  $("checkBtn").textContent = busy ? "Checking…" : "Check video";
  $("progressPanel").hidden = !busy;
  if (busy) {
    $("status").textContent = "Checking TikTok playback metadata and MP4 headers…";
    $("progressMessage").textContent = "Inspecting the media metadata. The full video is not played or downloaded.";
  }
}

$("checkBtn").addEventListener("click", async () => {
  if (checking) return;
  const input = $("videoUrl").value.trim();
  if (!validTikTokUrl(input)) {
    showError("Enter an HTTPS TikTok link. Normal vt.tiktok.com and vm.tiktok.com share links are supported.");
    return;
  }

  setBusy(true);
  $("errorBox").hidden = true;
  $("reportPanel").hidden = true;
  $("metrics").replaceChildren();
  $("headline").textContent = "Checking TikTok playback metadata…";
  $("subhead").textContent = "No video playback or full-file download is started.";

  try {
    const response = await fetch("/api/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: input })
    });
    const result = await response.json();
    if (!response.ok || !result || !result.ok) {
      throw new Error(result && result.error ? result.error : "The checker could not complete the request.");
    }
    showReport(result.report);
  } catch (error) {
    showError(error.message || String(error));
  } finally {
    setBusy(false);
  }
});

$("clearBtn").addEventListener("click", () => {
  if (checking) return;
  $("videoUrl").value = "";
  $("errorBox").hidden = true;
  $("reportPanel").hidden = true;
  $("progressPanel").hidden = true;
  $("metrics").replaceChildren();
  $("headline").textContent = "Ready to inspect a TikTok video.";
  $("subhead").textContent = "Paste a public TikTok link to inspect the rendition exposed by TikTok.";
  $("status").textContent = "Link cleared. Paste another TikTok link.";
  $("videoUrl").focus();
});

$("videoUrl").addEventListener("keydown", event => {
  if (event.key === "Enter") $("checkBtn").click();
});
