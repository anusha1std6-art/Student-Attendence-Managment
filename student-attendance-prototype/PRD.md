# Product Requirements Document (PRD): Student Attendance Management System

**Version:** 1.0 (Prototype)  
**Date:** December 10, 2026  
**Target Users:** Teachers / Instructors, Students, Academic Administrators

---

## 1. Problem Statement
Manual roll-call and paper attendance sheets are slow, error-prone, vulnerable to proxy attendance, and difficult to aggregate into actionable reports. Instructors need a fast, tamper-resistant, and real-time way to capture and manage attendance, while administrators need automated reporting and early-warning visibility into low-attendance students.

## 2. Goals & Success Metrics
- **Speed:** Complete check-in for a 60-student class in under 60 seconds.
- **Accuracy:** Eliminate duplicate entries and reduce proxy attendance using time-bound rotating session codes.
- **Usability:** Zero-friction check-in for students; one-click CSV export and manual override for teachers.
- **Visibility:** Automatic flagging of students falling below the 75% attendance threshold.

## 3. User Personas
1. **Teacher (Primary):** Starts/stops attendance sessions, displays the rotating check-in code/QR, handles exceptions (late arrivals, device issues), and exports reports.
2. **Student:** Checks into an active session using the rotating code/QR within the allowed window and views personal attendance status.
3. **Administrator (Future Phase):** Manages rosters, courses, and institution-wide compliance dashboards.

## 4. Functional Requirements

| ID | Feature | Priority | Description |
|---|---|---|---|
| FR-1 | Course & Session Management | P0 | Teachers can select a course and start/stop an attendance session. |
| FR-2 | Rotating Check-In Code (Anti-Proxy) | P0 | Active sessions generate a 6-character code (and visual QR representation) that rotates every 15 seconds. |
| FR-3 | Student Check-In | P0 | Students submit their Student ID + current session code. Valid submissions mark them `Present` (or `Late` after grace period). |
| FR-4 | Duplicate & Expiry Validation | P0 | System rejects expired/invalid codes and prevents duplicate check-ins for the same session. |
| FR-5 | Manual Override | P1 | Teachers can manually toggle any student between `Present`, `Late`, and `Absent`. |
| FR-6 | Live Roster & Stats | P0 | Real-time counts and percentages for Present, Late, and Absent students. |
| FR-7 | CSV Report Export | P1 | Export current session or course attendance roster as a `.csv` file. |
| FR-8 | Low-Attendance Alerts | P1 | Highlight students whose overall attendance drops below 75%. |

## 5. Non-Functional Requirements
- **Performance:** UI updates and check-in validation must complete in `< 200ms`.
- **Persistence:** Prototype persists state in browser `localStorage` (production will use PostgreSQL + REST/GraphQL API).
- **Accessibility & Responsiveness:** Usable on desktop projectors (Teacher view) and mobile screens (Student view).
- **Security (Production):** Role-based access control (JWT/OAuth2), HTTPS, and server-side timestamp validation.

## 6. System Architecture (Prototype vs. Production)
- **Prototype:** Single-page web app (`index.html`, `styles.css`, `app.js`) with client-side state, simulated rotating QR/OTP engine, and `localStorage` persistence.
- **Production:** React/Next.js frontend → Node.js/FastAPI backend → PostgreSQL database + Redis for ephemeral rotating tokens.

## 7. Out of Scope (v1 Prototype)
- Institutional SSO / LDAP integration
- Hardware RFID/biometric scanner integration
- Automated SMS/Email parent notifications
