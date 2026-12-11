const path = require("path");
const Database = require("better-sqlite3");

const dbPath = path.join(__dirname, "database.sqlite");
const db = new Database(dbPath);

db.pragma("journal_mode = WAL");

const DEFAULT_COURSES = [
  { id: "CS101", name: "CS101 — Intro to Programming" },
  { id: "MATH201", name: "MATH201 — Linear Algebra" },
  { id: "PHYS105", name: "PHYS105 — Applied Physics" }
];

const DEFAULT_STUDENTS = [
  { id: "STU-101", name: "Aarav Patel", past_attended: 9, past_total: 10 },
  { id: "STU-102", name: "Maya Lin", past_attended: 10, past_total: 10 },
  { id: "STU-103", name: "Liam O'Connor", past_attended: 6, past_total: 10 },
  { id: "STU-104", name: "Sofia Rossi", past_attended: 8, past_total: 10 },
  { id: "STU-105", name: "Noah Kim", past_attended: 7, past_total: 10 },
  { id: "STU-106", name: "Zara Ahmed", past_attended: 9, past_total: 10 },
  { id: "STU-107", name: "Ethan Brooks", past_attended: 5, past_total: 10 },
  { id: "STU-108", name: "Chloe Dubois", past_attended: 8, past_total: 10 }
];

db.exec(`
  CREATE TABLE IF NOT EXISTS courses (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS students (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    past_attended INTEGER NOT NULL DEFAULT 0,
    past_total INTEGER NOT NULL DEFAULT 10
  );

  CREATE TABLE IF NOT EXISTS app_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    selected_course TEXT NOT NULL,
    session_active INTEGER NOT NULL DEFAULT 0,
    late_mode INTEGER NOT NULL DEFAULT 0,
    current_code TEXT NOT NULL DEFAULT '',
    code_updated_at INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS attendance_records (
    course_id TEXT NOT NULL,
    student_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('Present', 'Late', 'Absent')),
    time_label TEXT NOT NULL DEFAULT '-',
    method TEXT NOT NULL DEFAULT '-',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (course_id, student_id),
    FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS session_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL,
    summary TEXT NOT NULL,
    timestamp_label TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL,
    student_id TEXT NOT NULL,
    student_name TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('Present', 'Late', 'Absent')),
    method TEXT NOT NULL DEFAULT 'API',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

function seedDefaults() {
  const courseCount = db.prepare("SELECT COUNT(*) AS count FROM courses").get().count;
  if (courseCount === 0) {
    const insertCourse = db.prepare("INSERT INTO courses (id, name) VALUES (@id, @name)");
    db.transaction((rows) => rows.forEach((r) => insertCourse.run(r)))(DEFAULT_COURSES);
  }

  const studentCount = db.prepare("SELECT COUNT(*) AS count FROM students").get().count;
  if (studentCount === 0) {
    const insertStudent = db.prepare(
      "INSERT INTO students (id, name, past_attended, past_total) VALUES (@id, @name, @past_attended, @past_total)"
    );
    db.transaction((rows) => rows.forEach((r) => insertStudent.run(r)))(DEFAULT_STUDENTS);
  }

  const stateRow = db.prepare("SELECT id FROM app_state WHERE id = 1").get();
  if (!stateRow) {
    db.prepare(`
      INSERT INTO app_state (id, selected_course, session_active, late_mode, current_code, code_updated_at)
      VALUES (1, 'CS101', 0, 0, '', 0)
    `).run();
  }

  const recordCount = db.prepare("SELECT COUNT(*) AS count FROM attendance_records").get().count;
  if (recordCount === 0) {
    const insertRecord = db.prepare(`
      INSERT INTO attendance_records (course_id, student_id, status, time_label, method)
      VALUES (?, ?, 'Absent', '-', '-')
    `);
    db.transaction(() => {
      for (const c of DEFAULT_COURSES) {
        for (const s of DEFAULT_STUDENTS) {
          insertRecord.run(c.id, s.id);
        }
      }
    })();
  }

  const logCount = db.prepare("SELECT COUNT(*) AS count FROM session_logs").get().count;
  if (logCount === 0) {
    db.prepare(`
      INSERT INTO session_logs (course_id, summary, timestamp_label)
      VALUES ('CS101', 'Previous Lecture — 7/8 Present', 'Yesterday, 10:00 AM')
    `).run();
  }

  const itemCount = db.prepare("SELECT COUNT(*) AS count FROM items").get().count;
  if (itemCount === 0) {
    const insertItem = db.prepare(`
      INSERT INTO items (course_id, student_id, student_name, status, method)
      VALUES (@course_id, @student_id, @student_name, @status, @method)
    `);
    db.transaction((rows) => rows.forEach((r) => insertItem.run(r)))([
      {
        course_id: "CS101",
        student_id: "STU-101",
        student_name: "Aarav Patel",
        status: "Present",
        method: "QR/Code"
      },
      {
        course_id: "CS101",
        student_id: "STU-102",
        student_name: "Maya Lin",
        status: "Late",
        method: "Manual"
      }
    ]);
  }
}

function resetAttendanceData() {
  db.transaction(() => {
    db.prepare(`
      UPDATE app_state
      SET selected_course = 'CS101',
          session_active = 0,
          late_mode = 0,
          current_code = '',
          code_updated_at = 0
      WHERE id = 1
    `).run();

    db.prepare(`
      UPDATE attendance_records
      SET status = 'Absent',
          time_label = '-',
          method = '-',
          updated_at = CURRENT_TIMESTAMP
    `).run();

    db.prepare("DELETE FROM session_logs").run();
    db.prepare(`
      INSERT INTO session_logs (course_id, summary, timestamp_label)
      VALUES ('CS101', 'Previous Lecture — 7/8 Present', 'Yesterday, 10:00 AM')
    `).run();
  })();
}

seedDefaults();

module.exports = {
  db,
  resetAttendanceData
};
