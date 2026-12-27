import React from "react";
import { Link, useNavigate } from "react-router-dom";
import styles from "./Attendance.module.css";

// Attendance is not built yet, so this page shows no numbers, names or charts. (It used to show sample figures and student names,
// which looked like real attendance.) Lecture watch progress is a different thing and has its own admin page.
const Attendance = () => {
  const navigate = useNavigate();

  return (
    <div className={styles.container}>
      <button onClick={() => navigate("/dashboardadmin")} className={styles.dashboardButton}>
        ← Dashboard
      </button>

      <section className={styles.card} aria-labelledby="att-soon" data-testid="attendance-coming-soon">
        <h2 id="att-soon">Attendance feature coming soon</h2>
        <p>No attendance data is available yet. Nothing is recorded or shown on this page.</p>
        <p>
          Lecture watch progress is separate and is not attendance. It has its own page:{" "}
          <Link to="/admin/content/watch-progress">Lecture watch progress</Link>.
        </p>
      </section>
    </div>
  );
};

export default Attendance;
