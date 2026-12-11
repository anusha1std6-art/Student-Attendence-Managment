const path = require("path");
const express = require("express");
const cors = require("cors");
const { db, resetAttendanceData } = require("./db");

const app = express();
const PORT = process.env.PORT || 5000;
const ROTATE_SECONDS = 15;
const VALID_STATUSES = new Set(["Present", "Late", "Absent"]);

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "../frontend")));

function generateCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function formatTimeLabel(date = new Date()) {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatLogTimestamp(date = new Date()) {
  return date.toLocaleString([], { dateStyle: "short", timeStyle: "short" });
}

/**
 * Ensures active session codes rotate every ROTATE_SECONDS seconds
 * and returns the current app_state row with computed secondsLeft.
 */
function syncRotatingCode(forceRotate = false) {
  const state = db.prepare("SELECT * FROM app_state WHERE id = 1").get();
  if (!state.session_active) {
    return { ...state, secondsLeft: ROTATE_SECONDS };
  }

  const now = Date.now();
  const elapsedSec = Math.floor((now - state.code_updated_at) / 1000);

  if (forceRotate || !state.current_code || elapsedSec >= ROTATE_SECONDS) {
    const newCode = generateCode();
    db.prepare(
      "UPDATE app_state SET current_code = ?, code_updated_at = ? WHERE id = 1"
    ).run(newCode, now);
    return {
      ...state,
      current_code: newCode,
      code_updated_at: now,
      secondsLeft: ROTATE_SECONDS
    };
  }

  return {
    ...state,
    secondsLeft: Math.max(1, ROTATE_SECONDS - elapsedSec)
  };
}

/**
 * Builds the full state object matching the frontend's expected structure.
 */
function buildFullState() {
  const appState = syncRotatingCode(false);
  const courses = db.prepare("SELECT id, name FROM courses ORDER BY id").all();
  const students = db
    .prepare(
      "SELECT id, name, past_attended AS pastAttended, past_total AS pastTotal FROM students ORDER BY id"
    )
    .all();

  const rawRecords = db
    .prepare("SELECT course_id, student_id, status, time_label, method FROM attendance_records")
    .all();

  const records = {};
  for (const c of courses) {
    records[c.id] = {};
  }
  for (const r of rawRecords) {
    if (!records[r.course_id]) records[r.course_id] = {};
    records[r.course_id][r.student_id] = {
      status: r.status,
      time: r.time_label,
      method: r.method
    };
  }

  const sessionLogs = db
    .prepare(
      "SELECT id, course_id AS course, summary, timestamp_label AS timestamp FROM session_logs ORDER BY id DESC"
    )
    .all();

  return {
    courses,
    students,
    selectedCourse: appState.selected_course,
    sessionActive: Boolean(appState.session_active),
    lateMode: Boolean(appState.late_mode),
    currentCode: appState.current_code,
    secondsLeft: appState.secondsLeft,
    rotateSeconds: ROTATE_SECONDS,
    records,
    sessionLogs
  };
}

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

// Full frontend state snapshot
app.get("/api/state", (req, res) => {
  try {
    res.json(buildFullState());
  } catch (err) {
    res.status(500).json({ error: "Failed to load state", details: err.message });
  }
});

// Update selectedCourse or lateMode
app.patch("/api/state", (req, res) => {
  const { selectedCourse, lateMode } = req.body || {};

  try {
    if (typeof selectedCourse === "string" && selectedCourse.trim()) {
      const course = db
        .prepare("SELECT id FROM courses WHERE id = ?")
        .get(selectedCourse.trim());
      if (!course) {
        return res.status(404).json({ error: `Course '${selectedCourse}' not found.` });
      }
      db.prepare("UPDATE app_state SET selected_course = ? WHERE id = 1").run(course.id);
    }

    if (typeof lateMode === "boolean") {
      db.prepare("UPDATE app_state SET late_mode = ? WHERE id = 1").run(lateMode ? 1 : 0);
    }

    res.json(buildFullState());
  } catch (err) {
    res.status(500).json({ error: "Failed to update state", details: err.message });
  }
});

// Start an attendance session
app.post("/api/session/start", (req, res) => {
  const { courseId } = req.body || {};

  try {
    if (typeof courseId === "string" && courseId.trim()) {
      const course = db
        .prepare("SELECT id FROM courses WHERE id = ?")
        .get(courseId.trim());
      if (!course) {
        return res.status(404).json({ error: `Course '${courseId}' not found.` });
      }
      db.prepare("UPDATE app_state SET selected_course = ? WHERE id = 1").run(course.id);
    }

    const code = generateCode();
    db.prepare(
      "UPDATE app_state SET session_active = 1, current_code = ?, code_updated_at = ? WHERE id = 1"
    ).run(code, Date.now());

    res.json(buildFullState());
  } catch (err) {
    res.status(500).json({ error: "Failed to start session", details: err.message });
  }
});

// End the active attendance session and record a session log
app.post("/api/session/end", (req, res) => {
  try {
    const state = db.prepare("SELECT * FROM app_state WHERE id = 1").get();
    const totalStudents = db.prepare("SELECT COUNT(*) AS count FROM students").get().count;
    const attendedCount = db
      .prepare(
        "SELECT COUNT(*) AS count FROM attendance_records WHERE course_id = ? AND status != 'Absent'"
      )
      .get(state.selected_course).count;

    db.transaction(() => {
      db.prepare(
        "UPDATE app_state SET session_active = 0, current_code = '', code_updated_at = 0 WHERE id = 1"
      ).run();

      db.prepare(
        "INSERT INTO session_logs (course_id, summary, timestamp_label) VALUES (?, ?, ?)"
      ).run(
        state.selected_course,
        `Session Ended — ${attendedCount}/${totalStudents} Attended`,
        formatLogTimestamp()
      );
    })();

    res.json(buildFullState());
  } catch (err) {
    res.status(500).json({ error: "Failed to end session", details: err.message });
  }
});

// Get or force-rotate current session code
app.post("/api/session/rotate", (req, res) => {
  try {
    const force = Boolean(req.body?.force);
    const state = syncRotatingCode(force);
    res.json({
      sessionActive: Boolean(state.session_active),
      currentCode: state.current_code,
      secondsLeft: state.secondsLeft
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to rotate code", details: err.message });
  }
});

// Student check-in using rotating session code
app.post("/api/checkin", (req, res) => {
  const { studentId, code } = req.body || {};
  const state = syncRotatingCode(false);

  if (!state.session_active) {
    return res.status(400).json({ ok: false, message: "No active attendance session right now." });
  }

  if (typeof studentId !== "string" || !studentId.trim()) {
    return res.status(400).json({ ok: false, message: "Student ID is required." });
  }

  const normalizedId = studentId.trim().toUpperCase();
  const student = db.prepare("SELECT id, name FROM students WHERE id = ?").get(normalizedId);
  if (!student) {
    return res.status(404).json({
      ok: false,
      message: `Student ID "${normalizedId}" not found in roster.`
    });
  }

  const normalizedCode = typeof code === "string" ? code.trim().toUpperCase() : "";
  if (normalizedCode !== state.current_code) {
    return res.status(400).json({
      ok: false,
      message: "Invalid or expired session code. Please scan the latest code."
    });
  }

  const existing = db
    .prepare(
      "SELECT status FROM attendance_records WHERE course_id = ? AND student_id = ?"
    )
    .get(state.selected_course, normalizedId);

  if (existing && existing.status !== "Absent") {
    return res.status(409).json({
      ok: false,
      message: `${student.name} is already marked ${existing.status}.`
    });
  }

  const status = state.late_mode ? "Late" : "Present";
  const timeLabel = formatTimeLabel();

  db.prepare(`
    INSERT INTO attendance_records (course_id, student_id, status, time_label, method, updated_at)
    VALUES (?, ?, ?, ?, 'QR/Code', CURRENT_TIMESTAMP)
    ON CONFLICT(course_id, student_id) DO UPDATE SET
      status = excluded.status,
      time_label = excluded.time_label,
      method = excluded.method,
      updated_at = CURRENT_TIMESTAMP
  `).run(state.selected_course, normalizedId, status, timeLabel);

  res.status(200).json({
    ok: true,
    message: `${student.name} (${normalizedId}) checked in as ${status} at ${timeLabel}.`,
    record: {
      courseId: state.selected_course,
      studentId: normalizedId,
      status,
      time: timeLabel,
      method: "QR/Code"
    }
  });
});

// Teacher manual status override
app.put("/api/attendance/:courseId/:studentId", (req, res) => {
  const courseId = req.params.courseId.trim();
  const studentId = req.params.studentId.trim().toUpperCase();
  const { status } = req.body || {};

  if (typeof status !== "string" || !VALID_STATUSES.has(status.trim())) {
    return res.status(400).json({
      error: "Invalid status. Must be 'Present', 'Late', or 'Absent'."
    });
  }

  const course = db.prepare("SELECT id FROM courses WHERE id = ?").get(courseId);
  const student = db.prepare("SELECT id FROM students WHERE id = ?").get(studentId);
  if (!course || !student) {
    return res.status(404).json({ error: "Course or student not found." });
  }

  const cleanStatus = status.trim();
  const timeLabel = cleanStatus === "Absent" ? "-" : formatTimeLabel();

  db.prepare(`
    INSERT INTO attendance_records (course_id, student_id, status, time_label, method, updated_at)
    VALUES (?, ?, ?, ?, 'Manual', CURRENT_TIMESTAMP)
    ON CONFLICT(course_id, student_id) DO UPDATE SET
      status = excluded.status,
      time_label = excluded.time_label,
      method = 'Manual',
      updated_at = CURRENT_TIMESTAMP
  `).run(courseId, studentId, cleanStatus, timeLabel);

  res.json({
    courseId,
    studentId,
    status: cleanStatus,
    time: timeLabel,
    method: "Manual"
  });
});

// Course KPIs and student analytics
app.get("/api/analytics/:courseId", (req, res) => {
  const courseId = req.params.courseId.trim();
  const course = db.prepare("SELECT id, name FROM courses WHERE id = ?").get(courseId);
  if (!course) {
    return res.status(404).json({ error: `Course '${courseId}' not found.` });
  }

  const rows = db
    .prepare(`
      SELECT s.id, s.name, s.past_attended, s.past_total,
             COALESCE(ar.status, 'Absent') AS status
      FROM students s
      LEFT JOIN attendance_records ar
        ON ar.student_id = s.id AND ar.course_id = ?
      ORDER BY s.id
    `)
    .all(courseId);

  let present = 0;
  let late = 0;
  let absent = 0;

  const studentAnalytics = rows.map((r) => {
    if (r.status === "Present") present++;
    else if (r.status === "Late") late++;
    else absent++;

    const todayAttended = r.status !== "Absent" ? 1 : 0;
    const attended = r.past_attended + todayAttended;
    const total = r.past_total + 1;
    const percentage = Math.round((attended / total) * 100);

    return {
      id: r.id,
      name: r.name,
      attended,
      total,
      percentage,
      atRisk: percentage < 75
    };
  });

  const total = rows.length;
  const rate = total ? Math.round(((present + late) / total) * 100) : 0;

  res.json({
    course,
    kpis: { total, present, late, absent, rate },
    students: studentAnalytics
  });
});

// Export course attendance as CSV
app.get("/api/export/:courseId", (req, res) => {
  const courseId = req.params.courseId.trim();
  const course = db.prepare("SELECT id FROM courses WHERE id = ?").get(courseId);
  if (!course) {
    return res.status(404).json({ error: `Course '${courseId}' not found.` });
  }

  const rows = db
    .prepare(`
      SELECT s.id AS student_id, s.name,
             COALESCE(ar.status, 'Absent') AS status,
             COALESCE(ar.time_label, '-') AS time_label,
             COALESCE(ar.method, '-') AS method
      FROM students s
      LEFT JOIN attendance_records ar
        ON ar.student_id = s.id AND ar.course_id = ?
      ORDER BY s.id
    `)
    .all(courseId);

  const csvRows = [["Course", "Student ID", "Name", "Status", "Check-In Time", "Method"]];
  for (const r of rows) {
    csvRows.push([courseId, r.student_id, r.name, r.status, r.time_label, r.method]);
  }

  const csv = csvRows
    .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
    .join("\n");

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${courseId}_attendance.csv"`);
  res.send(csv);
});

// Reset demo data
app.post("/api/reset", (req, res) => {
  try {
    resetAttendanceData();
    res.json(buildFullState());
  } catch (err) {
    res.status(500).json({ error: "Failed to reset data", details: err.message });
  }
});

// Generic items endpoints (preserved)
app.get("/api/items", (req, res) => {
  try {
    const items = db
      .prepare("SELECT * FROM items ORDER BY created_at DESC, id DESC")
      .all();
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch items", details: err.message });
  }
});

app.post("/api/items", (req, res) => {
  const { course_id, student_id, student_name, status, method } = req.body || {};

  if (
    typeof course_id !== "string" || !course_id.trim() ||
    typeof student_id !== "string" || !student_id.trim() ||
    typeof student_name !== "string" || !student_name.trim() ||
    typeof status !== "string" || !VALID_STATUSES.has(status.trim())
  ) {
    return res.status(400).json({
      error: "Invalid input. Required: course_id, student_id, student_name, and status ('Present', 'Late', or 'Absent')."
    });
  }

  const cleanMethod = typeof method === "string" && method.trim() ? method.trim() : "API";

  try {
    const result = db
      .prepare(`
        INSERT INTO items (course_id, student_id, student_name, status, method)
        VALUES (?, ?, ?, ?, ?)
      `)
      .run(
        course_id.trim(),
        student_id.trim(),
        student_name.trim(),
        status.trim(),
        cleanMethod
      );

    const created = db
      .prepare("SELECT * FROM items WHERE id = ?")
      .get(result.lastInsertRowid);

    res.status(201).json(created);
  } catch (err) {
    res.status(500).json({ error: "Failed to create item", details: err.message });
  }
});

app.delete("/api/items/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: "Invalid item ID" });
  }

  try {
    const result = db.prepare("DELETE FROM items WHERE id = ?").run(id);
    if (result.changes === 0) {
      return res.status(404).json({ error: "Item not found" });
    }
    res.json({ deleted: true, id });
  } catch (err) {
    res.status(500).json({ error: "Failed to delete item", details: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Backend server listening on http://localhost:${PORT}`);
});
