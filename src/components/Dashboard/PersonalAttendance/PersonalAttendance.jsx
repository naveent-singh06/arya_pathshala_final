import React from "react";
import { Link, useNavigate } from "react-router-dom";
import styles from "./PersonalAttendance.module.css";

// Attendance is not built yet, so this page shows no numbers and no charts. (It used to show sample figures, which looked like
// real attendance.) Lecture watch progress is a different thing: it only says how much of a lecture the browser played.
const PersonalAttendance = () => {
  const navigate = useNavigate();

  return (
    <div className={styles.container}>
      <button onClick={() => navigate("/dashboard")} className={styles.dashboardButton}>
        ← Dashboard
      </button>

      <section className={styles.card} aria-labelledby="pa-soon" data-testid="attendance-coming-soon">
        <h2 id="pa-soon">Attendance feature coming soon</h2>
        <p>No attendance data is available yet. Nothing is recorded or shown on this page.</p>
        <p>
          Your lecture watch progress is separate. It shows how much of a lecture your browser played and is not your attendance.
          You can find it in the <Link to="/hub">Study Hub</Link>.
        </p>
      </section>
    </div>
  );
};

export default PersonalAttendance;
