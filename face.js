import * as faceapi from "./face-lib/face-api.esm.min.js";

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const modelBar = $("modelBar"), modelText = $("modelText"), modelSpinner = $("modelSpinner"), modelRetry = $("modelRetry");
const filePicker = $("filePicker");
const toastEl = $("toast");
const threshold = $("threshold"), thresholdValue = $("thresholdValue");
const resultPanel = $("resultPanel");
const verdict = $("verdict"), verdictIcon = $("verdictIcon"), verdictTitle = $("verdictTitle"), verdictSub = $("verdictSub");
const scoreValue = $("scoreValue"), scoreFill = $("scoreFill"), distValue = $("distValue");

const slots = {
  a: { zone: $("zoneA"), ph: $("phA"), canvas: $("canvasA"), status: $("statusA"), clear: $("clearA"), descriptor: null, img: null },
  b: { zone: $("zoneB"), ph: $("phB"), canvas: $("canvasB"), status: $("statusB"), clear: $("clearB"), descriptor: null, img: null },
};

let modelsReady = false;
let detectorOpts = null;
let activeSlot = null;

// ---------- helpers ----------
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toastEl.classList.remove("show"), 2200);
}

function setStatus(slot, text, cls = "") {
  slot.status.textContent = text;
  slot.status.className = "drop-status mono" + (cls ? " " + cls : "");
}

// ---------- model loading ----------
async function initBackend() {
  const tf = faceapi.tf;
  // 该库默认优先 wasm（本页未打包 wasm 文件），这里显式改用可用后端：webgl 优先，否则纯 CPU。
  let backend = "cpu";
  try {
    await tf.setBackend("webgl");
    await tf.ready();
    if (tf.getBackend() === "webgl") backend = "webgl";
  } catch (_) {}
  if (backend !== "webgl") {
    await tf.setBackend("cpu");
    await tf.ready();
  }
  return backend;
}

async function loadModels() {
  modelBar.className = "model-bar";
  modelRetry.hidden = true;
  modelSpinner.style.display = "";
  modelText.textContent = "正在加载本地模型…";
  try {
    await initBackend();
    const uri = "./face-lib/";
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(uri),
      faceapi.nets.faceLandmark68TinyNet.loadFromUri(uri),
      faceapi.nets.faceRecognitionNet.loadFromUri(uri),
    ]);
    detectorOpts = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 });
    modelsReady = true;
    modelBar.className = "model-bar ready";
    const backend = faceapi.tf.getBackend();
    modelText.textContent = "模型就绪 · 可以开始比对" + (backend === "cpu" ? "（CPU 模式）" : "");
    toast("模型加载完成");
  } catch (err) {
    console.error("模型加载失败", err);
    modelsReady = false;
    modelBar.className = "model-bar error";
    modelText.textContent = "模型加载失败（请通过 http 访问本页，而非直接双击打开）";
    modelRetry.hidden = false;
  }
}
modelRetry.addEventListener("click", loadModels);

// ---------- image input ----------
function pickSlot(slotKey) {
  activeSlot = slotKey;
  filePicker.value = "";
  filePicker.click();
}

Object.entries(slots).forEach(([key, slot]) => {
  slot.zone.addEventListener("click", () => pickSlot(key));
  slot.zone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickSlot(key); }
  });
  slot.zone.addEventListener("dragover", (e) => { e.preventDefault(); slot.zone.classList.add("dragover"); });
  slot.zone.addEventListener("dragleave", () => slot.zone.classList.remove("dragover"));
  slot.zone.addEventListener("drop", (e) => {
    e.preventDefault();
    slot.zone.classList.remove("dragover");
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleFile(file, key);
  });
  slot.clear.addEventListener("click", (e) => { e.stopPropagation(); clearSlot(key); });
});

filePicker.addEventListener("change", () => {
  if (filePicker.files && filePicker.files[0] && activeSlot) handleFile(filePicker.files[0], activeSlot);
});

document.addEventListener("paste", (e) => {
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  for (const it of items) {
    if (it.type.startsWith("image/")) {
      const file = it.getAsFile();
      const slotKey = pickTargetSlot();
      if (file) handleFile(file, slotKey);
      break;
    }
  }
});

function pickTargetSlot() {
  if (!slots.a.img) return "a";
  if (!slots.b.img) return "b";
  return "a";
}

function clearSlot(key) {
  const slot = slots[key];
  slot.descriptor = null;
  slot.img = null;
  slot.multiFace = 0;
  slot.canvas.hidden = true;
  slot.ph.hidden = false;
  slot.clear.hidden = true;
  setStatus(slot, "等待图片");
  resultPanel.hidden = true;
}

function handleFile(file, key) {
  if (!file.type.startsWith("image/")) { toast("请选择图片文件"); return; }
  const slot = slots[key];
  setStatus(slot, "读取图片…");
  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = async () => {
      slot.img = img;
      await analyze(slot, key, img);
    };
    img.onerror = () => { setStatus(slot, "图片读取失败", "warn"); toast("无法读取这张图片"); };
    img.src = ev.target.result;
  };
  reader.onerror = () => setStatus(slot, "读取失败", "warn");
  reader.readAsDataURL(file);
}

// ---------- analysis ----------
async function analyze(slot, key, img) {
  if (!modelsReady) { setStatus(slot, "模型尚未就绪", "warn"); toast("请等待模型加载完成"); return; }
  setStatus(slot, "检测人脸…");

  // 限制画布尺寸，避免大图拖慢推理
  const maxW = 720;
  const scale = Math.min(1, maxW / img.width);
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  slot.canvas.width = w; slot.canvas.height = h;

  let detected;
  try {
    // 检测所有脸，取面积最大的一张作为主脸（合照时更合理）
    const all = await faceapi
      .detectAllFaces(img, detectorOpts)
      .withFaceLandmarks(true)
      .withFaceDescriptors();
    if (all && all.length) {
      detected = all.reduce((best, cur) => {
        const b = cur.detection.box, a = best.detection.box;
        return b.width * b.height > a.width * a.height ? cur : best;
      }, all[0]);
      if (all.length > 1) slot.multiFace = all.length;
    }
  } catch (err) {
    console.error(err);
    setStatus(slot, "检测出错", "warn");
    return;
  }

  const ctx = slot.canvas.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  if (!detected) {
    slot.descriptor = null;
    slot.ph.hidden = true;
    slot.canvas.hidden = false;
    slot.clear.hidden = false;
    setStatus(slot, "未检测到人脸 · 换张正面照试试", "warn");
    drawHint(ctx, w, h);
    updateResult();
    return;
  }

  // 手动按缩放比映射检测结果到画布（vladmandic 版结果对象无 resize 方法）
  const drawData = {
    detection: {
      box: {
        x: detected.detection.box.x * scale,
        y: detected.detection.box.y * scale,
        width: detected.detection.box.width * scale,
        height: detected.detection.box.height * scale,
      },
    },
    landmarks: {
      positions: detected.landmarks.positions.map((p) => ({ x: p.x * scale, y: p.y * scale })),
    },
  };
  drawFace(ctx, drawData);

  slot.descriptor = detected.descriptor;
  slot.ph.hidden = true;
  slot.canvas.hidden = false;
  slot.clear.hidden = false;
  const multi = slot.multiFace || 0;
  setStatus(slot, multi > 1 ? `检测到 ${multi} 张脸 · 已取最大的一张 ✓` : "已检测到 1 张人脸 ✓", "ok");
  updateResult();
}

function drawHint(ctx, w, h) {
  ctx.save();
  ctx.fillStyle = "rgba(20,19,15,.55)";
  ctx.fillRect(0, h - 34, w, 34);
  ctx.fillStyle = "#fff";
  ctx.font = '13px "PingFang SC", sans-serif';
  ctx.fillText("未检测到人脸", 12, h - 12);
  ctx.restore();
}

function drawFace(ctx, d) {
  const box = d.detection.box;
  ctx.save();
  ctx.lineWidth = Math.max(2, box.width * 0.006);
  ctx.strokeStyle = "#3d3aff";
  ctx.strokeRect(box.x, box.y, box.width, box.height);
  // 角标
  const c = Math.min(18, box.width * 0.1);
  ctx.lineWidth = Math.max(3, box.width * 0.009);
  ctx.strokeStyle = "#c8f169";
  const corners = [
    [box.x, box.y, 1, 1], [box.x + box.width, box.y, -1, 1],
    [box.x, box.y + box.height, 1, -1], [box.x + box.width, box.y + box.height, -1, -1],
  ];
  corners.forEach(([x, y, sx, sy]) => {
    ctx.beginPath();
    ctx.moveTo(x + sx * c, y); ctx.lineTo(x, y); ctx.lineTo(x, y + sy * c);
    ctx.stroke();
  });
  // 68 个关键点
  const pts = d.landmarks.positions;
  ctx.fillStyle = "#ff6a3d";
  for (const p of pts) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(1.5, box.width * 0.006), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---------- comparison ----------
function updateResult() {
  const { a, b } = slots;
  if (!a.descriptor || !b.descriptor) {
    if (!a.img && !b.img) { resultPanel.hidden = true; }
    return;
  }
  resultPanel.hidden = false;

  const th = parseFloat(threshold.value);
  const dist = faceapi.euclideanDistance(a.descriptor, b.descriptor);
  const similarity = Math.max(0, Math.min(100, (1 - dist / (th * 2)) * 100));

  distValue.textContent = dist.toFixed(3);
  scoreValue.textContent = similarity.toFixed(0) + "%";
  scoreFill.style.width = similarity + "%";

  const same = dist <= th;
  verdict.className = "verdict " + (same ? "same" : "diff");
  verdictIcon.textContent = same ? "✓" : "✕";
  verdictTitle.textContent = same ? "很可能是同一人" : "很可能不是同一人";
  verdictSub.textContent = same
    ? "两张脸的相似度高于判定线。"
    : "两张脸的差异超过了判定线。";
}

threshold.addEventListener("input", () => {
  thresholdValue.textContent = parseFloat(threshold.value).toFixed(2);
  updateResult();
});

// ---------- boot ----------
loadModels();
