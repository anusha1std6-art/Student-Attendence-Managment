const API_BASE =
  window.location.origin.startsWith("http") && window.location.port === "5000"
    ? "/api"
    : "http://localhost:5000/api";

let state = {
  courses: [],
  students: [],
  selectedCourse: "CS101",
  sessionActive: false,
  lateMode: false,
  currentCode: "",
  secondsLeft: 15,
  rotateSeconds: 15,
  records: {},
  sessionLogs: []
};

let timerId = null;

// DOM Elements
const tabBtns = document.querySelectorAll(".tab-btn");
const tabPanels = document.querySelectorAll(".tab-panel");
const courseSelect = document.getElementById("courseSelect");
const studentSelect = document.getElementById("studentSelect");
const studentIdInput = document.getElementById("studentIdInput");
const codeInput = document.getElementById("codeInput");
const startSessionBtn = document.getElementById("startSessionBtn");
const endSessionBtn = document.getElementById("endSessionBtn");
const lateModeToggle = document.getElementById("lateModeToggle");
const sessionBadge = document.getElementById("sessionBadge");
const qrBox = document.getElementById("qrBox");
const qrVisual = document.getElementById("qrVisual");
const sessionCodeEl = document.getElementById("sessionCode");
const countdownBar = document.getElementById("countdownBar");
const countdownText = document.getElementById("countdownText");
const copyCodeBtn = document.getElementById("copyCodeBtn");
const rosterSearch = document.getElementById("rosterSearch");
const rosterBody = document.getElementById("rosterBody");
const simulateScanBtn = document.getElementById("simulateScanBtn");
const exportCsvBtn = document.getElementById("exportCsvBtn");
const resetDemoBtn = document.getElementById("resetDemoBtn");
const studentCheckinForm = document.getElementById("studentCheckinForm");
const checkinFeedback = document.getElementById("checkinFeedback");
const analyticsBody = document.getElementById("analyticsBody");
const sessionLogList = document.getElementById("sessionLogList");

async function apiRequest(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || data.error || `Request failed (${res.status})`);
    err.data = data;
    throw err;
  }
  return data;
}

// Generates a deterministic 9x9 QR-like SVG pattern from the current session code
function renderQrSvg(code) {
  const size = 9;
  let hash = 0;
  for (let i = 0; i < code.length; i++) {
    hash = (hash * 31 + code.charCodeAt(i)) >>> 0;
  }

  let cells = "";
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const isCorner =
        (r < 2 && c < 2) ||
        (r < 2 && c >= size - 2) ||
        (r >= size - 2 && c < 2);
      const bit = ((hash >> ((r * size + c) % 24)) ^ (r + c)) & 1;
      if (isCorner || bit === 1) {
        cells += `<rect x="${c}" y="${r}" width="1" height="1" fill="#0f172a" />`;
      }
    }
  }
  qrVisual.innerHTML = `<svg viewBox="0 0 ${size} ${size}" width="100%" height="100%" shape-rendering="crispEdges">${cells}</svg>`;
}

function populateSelects() {
  courseSelect.innerHTML = state.courses
    .map(
      (c) =>
        `<option value="${c.id}" ${c.id === state.selectedCourse ? "selected" : ""}>${c.name}</option>`
    )
    .join("");

  studentSelect.innerHTML =
    `<option value="">-- Choose student --</option>` +
    state.students.map((s) => `<option value="${s.id}">${s.id} (${s.name})</option>`).join("");
}

function renderSessionControls() {
  lateModeToggle.checked = state.lateMode;
  startSessionBtn.disabled = state.sessionActive;
  endSessionBtn.disabled = !state.sessionActive;
  courseSelect.disabled = state.sessionActive;

  if (state.sessionActive) {
    sessionBadge.textContent = "Active";
    sessionBadge.className = "badge badge-active";
    qrBox.classList.remove("hidden");
    sessionCodeEl.textContent = state.currentCode;
    renderQrSvg(state.currentCode);
    const total = state.rotateSeconds || 15;
    const pct = (state.secondsLeft / total) * 100;
    countdownBar.style.width = `${pct}%`;
    countdownText.textContent = `Refreshes in ${state.secondsLeft}s`;
  } else {
    sessionBadge.textContent = "Inactive";
    sessionBadge.className = "badge badge-idle";
    qrBox.classList.add("hidden");
  }
}

function renderKpisAndRoster() {
  const courseRecords = state.records[state.selectedCourse] || {};
  const query = rosterSearch.value.trim().toLowerCase();

  let present = 0;
  let late = 0;
  let absent = 0;

  state.students.forEach((s) => {
    const st = courseRecords[s.id]?.status || "Absent";
    if (st === "Present") present++;
    else if (st === "Late") late++;
    else absent++;
  });

  const total = state.students.length;
  const rate = total ? Math.round(((present + late) / total) * 100) : 0;

  document.getElementById("kpiTotal").textContent = total;
  document.getElementById("kpiPresent").textContent = present;
  document.getElementById("kpiLate").textContent = late;
  document.getElementById("kpiAbsent").textContent = absent;
  document.getElementById("kpiRate").textContent = `${rate}%`;

  const filtered = state.students.filter(
    (s) => s.name.toLowerCase().includes(query) || s.id.toLowerCase().includes(query)
  );

  rosterBody.innerHTML = filtered
    .map((s) => {
      const rec = courseRecords[s.id] || { status: "Absent", time: "-", method: "-" };
      const badgeClass =
        rec.status === "Present"
          ? "badge-present"
          : rec.status === "Late"
          ? "badge-late"
          : "badge-absent";

      return `
        <tr>
          <td><strong>${s.id}</strong></td>
          <td>${s.name}</td>
          <td><span class="badge ${badgeClass}">${rec.status}</span></td>
          <td>${rec.time}</td>
          <td>${rec.method}</td>
          <td>
            <div class="override-group">
              <button class="override-btn" onclick="overrideStatus('${s.id}', 'Present')" title="Mark Present">P</button>
              <button class="override-btn" onclick="overrideStatus('${s.id}', 'Late')" title="Mark Late">L</button>
              <button class="override-btn" onclick="overrideStatus('${s.id}', 'Absent')" title="Mark Absent">A</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

function renderAnalytics() {
  const courseRecords = state.records[state.selectedCourse] || {};
  analyticsBody.innerHTML = state.students
    .map((s) => {
      const status = courseRecords[s.id]?.status || "Absent";
      const todayAttended = status !== "Absent" ? 1 : 0;
      const attended = s.pastAttended + todayAttended;
      const total = s.pastTotal + 1;
      const pct = Math.round((attended / total) * 100);
      const atRisk = pct < 75;

      return `
        <tr>
          <td><strong>${s.id}</strong></td>
          <td>${s.name}</td>
          <td>${attended} / ${total}</td>
          <td>${pct}%</td>
          <td>
            <span class="badge ${atRisk ? "badge-absent" : "badge-present"}">
              ${atRisk ? "At Risk (<75%)" : "Good Standing"}
            </span>
          </td>
        </tr>
      `;
    })
    .join("");

  sessionLogList.innerHTML = state.sessionLogs
    .map(
      (log) => `
      <li class="log-item">
        <strong>${log.course}</strong> — ${log.summary}
        <small>${log.timestamp}</small>
      </li>
    `
    )
    .join("");
}

function renderAll() {
  renderSessionControls();
  renderKpisAndRoster();
  renderAnalytics();
}

function startTimer() {
  stopTimer();
  timerId = setInterval(async () => {
    if (!state.sessionActive) return;
    state.secondsLeft--;
    if (state.secondsLeft <= 0) {
      try {
        const rotated = await apiRequest("/session/rotate", { method: "POST" });
        state.sessionActive = rotated.sessionActive;
        state.currentCode = rotated.currentCode;
        state.secondsLeft = rotated.secondsLeft;
      } catch (err) {
        console.error("Failed to sync rotating code:", err);
      }
    }
    renderSessionControls();
  }, 1000);
}

function stopTimer() {
  if (timerId) {
    clearInterval(timerId);
    timerId = null;
  }
}

window.overrideStatus = async function (studentId, status) {
  try {
    const updated = await apiRequest(
      `/attendance/${encodeURIComponent(state.selectedCourse)}/${encodeURIComponent(studentId)}`,
      {
        method: "PUT",
        body: JSON.stringify({ status })
      }
    );
    if (!state.records[state.selectedCourse]) state.records[state.selectedCourse] = {};
    state.records[state.selectedCourse][studentId] = {
      status: updated.status,
      time: updated.time,
      method: updated.method
    };
    renderAll();
  } catch (err) {
    alert(err.message);
  }
};

async function processCheckin(studentId, code) {
  try {
    const res = await apiRequest("/checkin", {
      method: "POST",
      body: JSON.stringify({ studentId, code })
    });
    if (res.record) {
      if (!state.records[res.record.courseId]) state.records[res.record.courseId] = {};
      state.records[res.record.courseId][res.record.studentId] = {
        status: res.record.status,
        time: res.record.time,
        method: res.record.method
      };
      renderAll();
    }
    return { ok: true, message: res.message };
  } catch (err) {
    return { ok: false, message: err.message };
  }
}

// Event Listeners
tabBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    tabBtns.forEach((b) => {
      b.classList.toggle("active", b === btn);
      b.setAttribute("aria-selected", String(b === btn));
    });
    tabPanels.forEach((p) => p.classList.toggle("active", p.id === `tab-${target}`));
  });
});

courseSelect.addEventListener("change", async () => {
  try {
    state = await apiRequest("/state", {
      method: "PATCH",
      body: JSON.stringify({ selectedCourse: courseSelect.value })
    });
    renderAll();
  } catch (err) {
    alert(err.message);
  }
});

startSessionBtn.addEventListener("click", async () => {
  try {
    state = await apiRequest("/session/start", {
      method: "POST",
      body: JSON.stringify({ courseId: state.selectedCourse })
    });
    startTimer();
    renderAll();
  } catch (err) {
    alert(err.message);
  }
});

endSessionBtn.addEventListener("click", async () => {
  try {
    stopTimer();
    state = await apiRequest("/session/end", { method: "POST" });
    renderAll();
  } catch (err) {
    alert(err.message);
  }
});

lateModeToggle.addEventListener("change", async () => {
  try {
    state = await apiRequest("/state", {
      method: "PATCH",
      body: JSON.stringify({ lateMode: lateModeToggle.checked })
    });
  } catch (err) {
    alert(err.message);
  }
});

copyCodeBtn.addEventListener("click", () => {
  if (!state.currentCode) return;
  navigator.clipboard?.writeText(state.currentCode);
  copyCodeBtn.textContent = "Copied!";
  setTimeout(() => (copyCodeBtn.textContent = "Copy"), 1200);
});

rosterSearch.addEventListener("input", renderKpisAndRoster);

simulateScanBtn.addEventListener("click", async () => {
  if (!state.sessionActive) {
    alert("Start a session first to simulate a student scan.");
    return;
  }
  const courseRecords = state.records[state.selectedCourse] || {};
  const absentStudents = state.students.filter(
    (s) => (courseRecords[s.id]?.status || "Absent") === "Absent"
  );
  if (absentStudents.length === 0) {
    alert("All students are already checked in!");
    return;
  }
  const pick = absentStudents[Math.floor(Math.random() * absentStudents.length)];
  await processCheckin(pick.id, state.currentCode);
});

exportCsvBtn.addEventListener("click", () => {
  window.location.href = `${API_BASE}/export/${encodeURIComponent(state.selectedCourse)}`;
});

studentSelect.addEventListener("change", () => {
  studentIdInput.value = studentSelect.value;
});

studentCheckinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const res = await processCheckin(studentIdInput.value, codeInput.value);
  checkinFeedback.textContent = res.message;
  checkinFeedback.className = `feedback ${res.ok ? "success" : "error"}`;
  if (res.ok) codeInput.value = "";
});

resetDemoBtn.addEventListener("click", async () => {
  try {
    stopTimer();
    state = await apiRequest("/reset", { method: "POST" });
    populateSelects();
    renderAll();
  } catch (err) {
    alert(err.message);
  }
});

// Initialize from backend API
async function init() {
  try {
    state = await apiRequest("/state");
    populateSelects();
    renderAll();
    if (state.sessionActive) {
      startTimer();
    }
  } catch (err) {
    console.error("Failed to connect to backend:", err);
    checkinFeedback.textContent = "Unable to connect to backend server at http://localhost:5000.";
    checkinFeedback.className = "feedback error";
  }
}

init();
