"use strict";

(() => {
  const video = document.querySelector("#camera");
  const stage = document.querySelector("#camera-stage");
  const overlay = document.querySelector("#overlay");
  const overlayContext = overlay.getContext("2d");
  const analysis = document.querySelector("#analysis");
  const analysisContext = analysis.getContext("2d", { willReadFrequently: true });
  const cameraToggle = document.querySelector("#camera-toggle");
  const pickButton = document.querySelector("#pick-color");
  const armToggle = document.querySelector("#arm-enabled");

  const zones = [
    { id: "A", name: "PICKUP", color: "#c9ef7b", x: 0.06, y: 0.14, w: 0.34, h: 0.72, enabled: true },
    { id: "B", name: "DROP-OFF", color: "#e8a66e", x: 0.60, y: 0.14, w: 0.34, h: 0.72, enabled: true }
  ];
  const detectorSize = { width: 160, height: 120 };
  let stream = null;
  let targetColor = null;
  let pickingColor = false;
  let currentTarget = null;
  let lastSentAt = 0;
  let lastSentCommand = "";
  let activeDrag = null;
  let lastProcessAt = 0;
  let animationFrame = 0;
  let sending = false;

  const $ = (selector) => document.querySelector(selector);
  const cameraState = $("#camera-state");
  const cameraPip = $("#camera-pip");
  const feedBadge = $("#feed-badge");
  const placeholder = $("#stage-placeholder");
  const pickIndicator = $("#pick-indicator");
  const stageHint = $("#stage-hint");
  const toleranceInput = $("#tolerance");
  const deviceStatus = $("#device-status");
  const devicePip = $("#device-pip");

  function resizeOverlay() {
    const bounds = stage.getBoundingClientRect();
    const pixelRatio = window.devicePixelRatio || 1;
    overlay.width = Math.max(1, Math.round(bounds.width * pixelRatio));
    overlay.height = Math.max(1, Math.round(bounds.height * pixelRatio));
    overlayContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    drawOverlay();
  }

  function drawOverlay() {
    const bounds = stage.getBoundingClientRect();
    const width = bounds.width;
    const height = bounds.height;
    overlayContext.clearRect(0, 0, width, height);

    for (const zone of zones) {
      const x = zone.x * width;
      const y = zone.y * height;
      const w = zone.w * width;
      const h = zone.h * height;
      overlayContext.save();
      overlayContext.globalAlpha = zone.enabled ? 1 : 0.35;
      overlayContext.fillStyle = zone.color;
      overlayContext.globalAlpha = zone.enabled ? 0.1 : 0.035;
      overlayContext.fillRect(x, y, w, h);
      overlayContext.globalAlpha = zone.enabled ? 0.9 : 0.35;
      overlayContext.lineWidth = 1.5;
      overlayContext.setLineDash([6, 4]);
      overlayContext.strokeStyle = zone.color;
      overlayContext.strokeRect(x, y, w, h);
      overlayContext.setLineDash([]);
      overlayContext.font = "600 10px 'DM Mono', monospace";
      const labelWidth = overlayContext.measureText(`${zone.id} · ${zone.name}`).width + 13;
      overlayContext.fillStyle = zone.color;
      overlayContext.fillRect(x + 1, y + 1, labelWidth, 20);
      overlayContext.fillStyle = "#182119";
      overlayContext.fillText(`${zone.id} · ${zone.name}`, x + 7, y + 14);
      overlayContext.fillStyle = zone.color;
      overlayContext.fillRect(x + w - 8, y + h - 8, 8, 8);
      overlayContext.restore();
    }

    if (currentTarget) {
      const x = currentTarget.x * width;
      const y = currentTarget.y * height;
      overlayContext.save();
      overlayContext.strokeStyle = "#f4fff0";
      overlayContext.lineWidth = 2;
      overlayContext.beginPath();
      overlayContext.arc(x, y, 7, 0, Math.PI * 2);
      overlayContext.stroke();
      overlayContext.beginPath();
      overlayContext.moveTo(x - 12, y);
      overlayContext.lineTo(x + 12, y);
      overlayContext.moveTo(x, y - 12);
      overlayContext.lineTo(x, y + 12);
      overlayContext.stroke();
      overlayContext.restore();
    }
  }

  function setCameraStatus(connected) {
    cameraState.textContent = connected ? "Connected" : "Not connected";
    cameraPip.classList.toggle("connected", connected);
    feedBadge.classList.toggle("active", connected);
    feedBadge.innerHTML = connected ? "<span></span> LIVE" : "<span></span> STANDBY";
    video.style.display = connected ? "block" : "none";
    placeholder.hidden = connected;
    pickButton.disabled = !connected;
  }

  async function toggleCamera() {
    if (stream) {
      stopCamera();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setDeviceMessage("Camera access requires HTTPS or localhost in a supported browser.", true);
      return;
    }
    cameraToggle.disabled = true;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      video.srcObject = stream;
      await video.play();
      stage.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
      setCameraStatus(true);
      cameraToggle.innerHTML = '<span aria-hidden="true">■</span> Stop camera';
      stageHint.hidden = false;
      animationFrame = requestAnimationFrame(processFrame);
      resizeOverlay();
    } catch (error) {
      stream = null;
      cameraState.textContent = "Camera unavailable";
      setDeviceMessage(`Could not start camera: ${error.message}`, true);
    } finally {
      cameraToggle.disabled = false;
    }
  }

  function stopCamera() {
    if (stream) stream.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
    stage.style.aspectRatio = "";
    cancelAnimationFrame(animationFrame);
    setCameraStatus(false);
    cameraToggle.innerHTML = '<span aria-hidden="true">▶</span> Start camera';
    currentTarget = null;
    setTargetReadout(null);
    drawOverlay();
  }

  function setDeviceMessage(message, isError = false) {
    deviceStatus.textContent = message;
    deviceStatus.classList.toggle("error", isError);
  }

  function getPixelColor(event) {
    const rect = overlay.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    const sourceX = Math.floor(x * video.videoWidth);
    const sourceY = Math.floor(y * video.videoHeight);
    const sample = document.createElement("canvas");
    sample.width = sample.height = 1;
    const context = sample.getContext("2d", { willReadFrequently: true });
    context.drawImage(video, sourceX, sourceY, 1, 1, 0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
  }

  function setPicking(enabled) {
    pickingColor = enabled;
    pickIndicator.hidden = !enabled;
    pickButton.classList.toggle("button-primary", enabled);
    pickButton.classList.toggle("button-secondary", !enabled);
    $("#pick-label").textContent = enabled ? "Cancel color pick" : (targetColor ? "Change target color" : "Pick target color");
  }

  function sampleTarget(event) {
    try {
      targetColor = getPixelColor(event);
      const [r, g, b] = targetColor;
      $("#sample-swatch").style.background = `rgb(${r} ${g} ${b})`;
      setPicking(false);
      currentTarget = null;
      setTargetReadout(null);
    } catch (error) {
      setDeviceMessage(`Could not sample that frame: ${error.message}`, true);
      setPicking(false);
    }
  }

  function hitZone(point) {
    return zones.find((zone) =>
      point.x >= zone.x && point.x <= zone.x + zone.w &&
      point.y >= zone.y && point.y <= zone.y + zone.h
    );
  }

  function pointerDown(event) {
    if (!stream) return;
    if (pickingColor) {
      sampleTarget(event);
      return;
    }
    const rect = overlay.getBoundingClientRect();
    const point = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
    const zone = [...zones].reverse().find((item) =>
      point.x >= item.x && point.x <= item.x + item.w && point.y >= item.y && point.y <= item.y + item.h
    );
    if (!zone) return;
    const resizing = point.x > zone.x + zone.w - 0.04 && point.y > zone.y + zone.h - 0.04;
    activeDrag = { zone, resizing, start: point, original: { x: zone.x, y: zone.y, w: zone.w, h: zone.h } };
    overlay.setPointerCapture(event.pointerId);
  }

  function pointerMove(event) {
    if (!activeDrag) return;
    const rect = overlay.getBoundingClientRect();
    const point = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
    const dx = point.x - activeDrag.start.x;
    const dy = point.y - activeDrag.start.y;
    const zone = activeDrag.zone;
    if (activeDrag.resizing) {
      zone.w = Math.max(0.12, Math.min(1 - zone.x, activeDrag.original.w + dx));
      zone.h = Math.max(0.16, Math.min(1 - zone.y, activeDrag.original.h + dy));
    } else {
      zone.x = Math.max(0, Math.min(1 - zone.w, activeDrag.original.x + dx));
      zone.y = Math.max(0, Math.min(1 - zone.h, activeDrag.original.y + dy));
    }
    drawOverlay();
  }

  function pointerUp() {
    activeDrag = null;
  }

  function mapValue(value, minimum, maximum, invert = false) {
    const ratio = invert ? 1 - value : value;
    return Math.round(minimum + ratio * (maximum - minimum));
  }

  function readLimits() {
    const values = {
      baseMin: Number($("#base-min").value),
      baseMax: Number($("#base-max").value),
      shoulderMin: Number($("#shoulder-min").value),
      shoulderMax: Number($("#shoulder-max").value),
      heightA: Number($("#height-a").value),
      heightB: Number($("#height-b").value)
    };
    for (const [key, value] of Object.entries(values)) {
      if (!Number.isFinite(value) || value < 0 || value > 180) {
        throw new Error(`${key} must be between 0 and 180 degrees.`);
      }
    }
    if (values.baseMin >= values.baseMax || values.shoulderMin >= values.shoulderMax) {
      throw new Error("Each minimum angle must be less than its maximum.");
    }
    return values;
  }

  function makeCommand(target) {
    const limits = readLimits();
    const height = target.region === "A" ? limits.heightA : limits.heightB;
    return {
      base: mapValue(target.x, limits.baseMin, limits.baseMax),
      shoulder: mapValue(target.y, limits.shoulderMin, limits.shoulderMax, true),
      height,
      region: target.region,
      detected: { x: Number(target.x.toFixed(3)), y: Number(target.y.toFixed(3)) }
    };
  }

  function setTargetReadout(target) {
    if (!target) {
      $("#coord-x").innerHTML = "—<small>%</small>";
      $("#coord-y").innerHTML = "—<small>%</small>";
      $("#active-region").textContent = "—";
      $("#component-size").innerHTML = "—<small>px</small>";
      $("#tracking-state").classList.remove("detected");
      $("#tracking-state").innerHTML = "<i></i> WAITING";
      $("#command-preview").textContent = "Awaiting target…";
      return;
    }
    $("#coord-x").innerHTML = `${Math.round(target.x * 100)}<small>%</small>`;
    $("#coord-y").innerHTML = `${Math.round(target.y * 100)}<small>%</small>`;
    $("#active-region").textContent = target.region ? `ZONE ${target.region}` : "OUTSIDE";
    $("#component-size").innerHTML = `${target.area}<small>px</small>`;
    $("#tracking-state").classList.add("detected");
    $("#tracking-state").innerHTML = "<i></i> TRACKING";
    if (!target.region) {
      $("#command-preview").textContent = "Target outside enabled zones";
      return;
    }
    try {
      const command = makeCommand(target);
      $("#command-preview").textContent = JSON.stringify(command);
    } catch (error) {
      $("#command-preview").textContent = error.message;
    }
  }

  function findLargestComponent(imageData) {
    const { width, height, data } = imageData;
    const total = width * height;
    const mask = new Uint8Array(total);
    const tolerance = Number(toleranceInput.value);
    const [red, green, blue] = targetColor;
    const squaredTolerance = tolerance * tolerance;
    for (let index = 0; index < total; index++) {
      const offset = index * 4;
      const dr = data[offset] - red;
      const dg = data[offset + 1] - green;
      const db = data[offset + 2] - blue;
      if (dr * dr + dg * dg + db * db <= squaredTolerance * 3) mask[index] = 1;
    }

    let bestCount = 0;
    let bestX = 0;
    let bestY = 0;
    const visited = new Uint8Array(total);
    const stack = new Int32Array(total);
    for (let start = 0; start < total; start++) {
      if (!mask[start] || visited[start]) continue;
      let stackLength = 1;
      let count = 0;
      let sumX = 0;
      let sumY = 0;
      stack[0] = start;
      visited[start] = 1;
      while (stackLength) {
        const index = stack[--stackLength];
        const x = index % width;
        const y = Math.floor(index / width);
        count++;
        sumX += x;
        sumY += y;
        const neighbors = [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1,
          y > 0 ? index - width : -1, y < height - 1 ? index + width : -1];
        for (const neighbor of neighbors) {
          if (neighbor >= 0 && mask[neighbor] && !visited[neighbor]) {
            visited[neighbor] = 1;
            stack[stackLength++] = neighbor;
          }
        }
      }
      if (count > bestCount) {
        bestCount = count;
        bestX = sumX / count;
        bestY = sumY / count;
      }
    }
    if (bestCount < 10) return null;
    return {
      x: (bestX + 0.5) / width,
      y: (bestY + 0.5) / height,
      area: bestCount
    };
  }

  function containingZone(target) {
    return zones.find((zone) => zone.enabled &&
      target.x >= zone.x && target.x <= zone.x + zone.w &&
      target.y >= zone.y && target.y <= zone.y + zone.h
    );
  }

  async function sendCommand(command) {
    const endpoint = $("#endpoint").value.trim();
    if (!endpoint) throw new Error("Enter an ESP32 HTTP endpoint.");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    sending = true;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        mode: "cors",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(command),
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`ESP32 returned HTTP ${response.status}.`);
      devicePip.classList.add("connected");
      setDeviceMessage(`Command acknowledged · Zone ${command.region} · ${new Date().toLocaleTimeString()}`);
    } finally {
      clearTimeout(timeout);
      sending = false;
    }
  }

  function maybeSend(target) {
    if (!target.region) lastSentCommand = "";
    if (!armToggle.checked || !target.region || sending) return;
    const now = Date.now();
    if (now - lastSentAt < 500) return;
    let command;
    try {
      command = makeCommand(target);
    } catch (error) {
      setDeviceMessage(error.message, true);
      return;
    }
    const commandKey = JSON.stringify({
      base: command.base,
      shoulder: command.shoulder,
      height: command.height,
      region: command.region
    });
    if (commandKey === lastSentCommand) return;
    lastSentAt = now;
    lastSentCommand = commandKey;
    sendCommand(command).catch((error) => {
      lastSentCommand = "";
      devicePip.classList.remove("connected");
      setDeviceMessage(`Command failed: ${error.message}`, true);
    });
  }

  function processFrame(timestamp) {
    if (!stream) return;
    animationFrame = requestAnimationFrame(processFrame);
    if (timestamp - lastProcessAt < 100 || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    lastProcessAt = timestamp;
    if (!analysis.width) {
      analysis.width = detectorSize.width;
      analysis.height = detectorSize.height;
    }
    analysisContext.drawImage(video, 0, 0, analysis.width, analysis.height);
    if (targetColor) {
      const pixels = analysisContext.getImageData(0, 0, analysis.width, analysis.height);
      const detection = findLargestComponent(pixels);
      if (detection) {
        const zone = containingZone(detection);
        currentTarget = { ...detection, region: zone?.id ?? null, area: detection.area };
        setTargetReadout(currentTarget);
        maybeSend(currentTarget);
      } else {
        currentTarget = null;
        lastSentCommand = "";
        setTargetReadout(null);
      }
    }
    drawOverlay();
  }

  function updateArmState() {
    if (armToggle.checked) {
      deviceStatus.classList.add("armed");
      deviceStatus.classList.remove("error");
      deviceStatus.textContent = "ARMED · Commands sent only when target is inside a zone";
    } else {
      lastSentCommand = "";
      deviceStatus.classList.remove("armed");
      devicePip.classList.remove("connected");
      setDeviceMessage("Disarmed · No commands will be sent");
    }
  }

  cameraToggle.addEventListener("click", toggleCamera);
  pickButton.addEventListener("click", () => setPicking(!pickingColor));
  overlay.addEventListener("pointerdown", pointerDown);
  overlay.addEventListener("pointermove", pointerMove);
  overlay.addEventListener("pointerup", pointerUp);
  overlay.addEventListener("pointercancel", pointerUp);
  toleranceInput.addEventListener("input", () => { $("#tolerance-value").value = toleranceInput.value; });
  armToggle.addEventListener("change", updateArmState);
  $("#zone-a-enabled").addEventListener("change", (event) => {
    zones[0].enabled = event.target.checked;
    drawOverlay();
  });
  $("#zone-b-enabled").addEventListener("change", (event) => {
    zones[1].enabled = event.target.checked;
    drawOverlay();
  });
  document.querySelectorAll(".axis-row input").forEach((input) => {
    input.addEventListener("input", () => {
      if (currentTarget) setTargetReadout(currentTarget);
    });
  });
  window.addEventListener("resize", resizeOverlay);
  window.addEventListener("beforeunload", () => {
    if (stream) stream.getTracks().forEach((track) => track.stop());
  });

  setCameraStatus(false);
  resizeOverlay();
})();
