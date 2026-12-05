/**
 * Local-only: seed 3 jobs, 3 admissions, 3 events for an institute.
 * Usage: node scripts/seed-institute-demo.js [instituteId]
 */
const { mysqlcon } = require("../model/db");

const run = (sql, params = []) =>
  new Promise((resolve, reject) => {
    mysqlcon.query(sql, params, (err, results) => {
      if (err) reject(err);
      else resolve(results);
    });
  });

(async () => {
  try {
    const argId = process.argv[2] ? Number(process.argv[2]) : null;
    let instituteId = argId;
    let instituteName = "Demo Institute";
    let email = "institute@example.com";
    let phone = "9876543210";
    let pocName = "Campus Coordinator";

    if (!instituteId) {
      const rows = await run(
        `SELECT i.id, i.name, i.email, i.mobile,
                ip.pocname, ip.pocemail, ip.pocphone, ip.city, ip.state
         FROM institutes i
         LEFT JOIN institute_profiles ip ON ip.institute_id = i.id
         ORDER BY i.id DESC
         LIMIT 1`
      );
      if (!rows?.length) {
        console.error("No institute found. Pass an instituteId.");
        process.exit(1);
      }
      instituteId = rows[0].id;
      instituteName = rows[0].name || instituteName;
      email = rows[0].pocemail || rows[0].email || email;
      phone = String(rows[0].pocphone || rows[0].mobile || phone)
        .replace(/\D/g, "")
        .slice(-10) || phone;
      pocName = rows[0].pocname || pocName;
    } else {
      const rows = await run(
        `SELECT i.id, i.name, i.email, i.mobile,
                ip.pocname, ip.pocemail, ip.pocphone
         FROM institutes i
         LEFT JOIN institute_profiles ip ON ip.institute_id = i.id
         WHERE i.id = ?
         LIMIT 1`,
        [instituteId]
      );
      if (!rows?.length) {
        console.error("Institute not found:", instituteId);
        process.exit(1);
      }
      instituteName = rows[0].name || instituteName;
      email = rows[0].pocemail || rows[0].email || email;
      phone = String(rows[0].pocphone || rows[0].mobile || phone)
        .replace(/\D/g, "")
        .slice(-10) || phone;
      pocName = rows[0].pocname || pocName;
    }

    console.log(`Seeding demo data for institute #${instituteId} (${instituteName})`);

    const now = new Date();
    const in30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const in60 = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);
    const in90 = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
    const fmt = (d) => d.toISOString().slice(0, 19).replace("T", " ");
    const fmtDate = (d) => d.toISOString().slice(0, 10);

    const jobs = [
      {
        title: "Mathematics Teacher",
        desc: "<p>Looking for a passionate Mathematics teacher for secondary classes.</p>",
        subjects: ["Mathematics"],
        salary: "35000",
        location: "Sector 62, Noida, Uttar Pradesh",
        slug: `mathematics-teacher-demo-${Date.now()}-a`,
      },
      {
        title: "Science Teacher",
        desc: "<p>Science faculty for middle school — Physics and Chemistry preferred.</p>",
        subjects: ["Science", "Physics", "Chemistry"],
        salary: "40000",
        location: "Connaught Place, New Delhi, Delhi",
        slug: `science-teacher-demo-${Date.now()}-b`,
      },
      {
        title: "English Teacher",
        desc: "<p>English language and literature teacher for senior secondary.</p>",
        subjects: ["English"],
        salary: "38000",
        location: "Salt Lake, Kolkata, West Bengal",
        slug: `english-teacher-demo-${Date.now()}-c`,
      },
    ];

    for (const job of jobs) {
      await run(
        `INSERT INTO job_descriptions
          (job_category_id, institute_id, name, email, phone, job_title, job_description,
           employment_type, work_schedule, salary_range, subjects, minimum_qualification,
           experience, job_location, designation, vacancies, special_note, short_description,
           createdAt, updatedAt, expiry_date, status, slug)
         VALUES
          (NULL, ?, ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?, NULL,
           ?, ?, ?, 'active', ?)`,
        [
          instituteId,
          pocName,
          email,
          phone,
          job.title,
          job.desc,
          JSON.stringify(["Full-Time", "Part-Time"]),
          JSON.stringify({}),
          job.salary,
          JSON.stringify(job.subjects),
          JSON.stringify({ degree: "B.Ed", subject: job.subjects[0], year: "" }),
          "0-2 Years",
          job.location,
          "Teacher",
          2,
          "Demo listing for local testing",
          fmt(now),
          fmt(now),
          fmt(in60),
          job.slug,
        ]
      );
    }
    console.log("Inserted 3 jobs");

    const admissions = [
      {
        course: "B.Sc Computer Science",
        duration: "yearly",
        courseDuration: 36,
        seats: 60,
        fees: 85000,
      },
      {
        course: "Diploma in Education",
        duration: "semester",
        courseDuration: 24,
        seats: 40,
        fees: 45000,
      },
      {
        course: "Certificate in Digital Teaching",
        duration: "semester",
        courseDuration: 6,
        seats: 80,
        fees: 12000,
      },
    ];

    for (const adm of admissions) {
      const admissionId = Math.floor(10000000 + Math.random() * 90000000);
      await run(
        `INSERT INTO admissions
          (institute_id, admission_id, course_name, duration, batch_start, course_duration,
           seats, fees, status, last_date, course_mode, course_type, created_at, updated_at)
         VALUES
          (?, ?, ?, ?, ?, ?,
           ?, ?, 'active', ?, ?, ?, ?, ?)`,
        [
          instituteId,
          admissionId,
          adm.course,
          adm.duration,
          fmt(in30),
          String(adm.courseDuration),
          adm.seats,
          adm.fees,
          fmt(in30),
          JSON.stringify(["online", "offline"]),
          JSON.stringify(["full-time"]),
          fmt(now),
          fmt(now),
        ]
      );
    }
    console.log("Inserted 3 admissions");

    const events = [
      {
        title: "Open House for Parents",
        description: "Campus tour and interaction with faculty.",
        location: "Main Auditorium",
        start: in30,
        end: in30,
      },
      {
        title: "Science Fair Showcase",
        description: "Student projects and guest jury.",
        location: "Innovation Lab",
        start: in60,
        end: in60,
      },
      {
        title: "Career Guidance Workshop",
        description: "Guidance session for senior students.",
        location: "Seminar Hall",
        start: in90,
        end: in90,
      },
    ];

    for (const ev of events) {
      await run(
        `INSERT INTO events
          (institute_id, instituteName, title, description, coordinatorName, email,
           contactNumber, eventStartDate, eventEndDate, registrationLink, location,
           chiefGuest, fees, award, remarks, createdAt, updatedAt)
         VALUES
          (?, ?, ?, ?, ?, ?,
           ?, ?, ?, NULL, ?,
           NULL, 0, NULL, 'Demo event', ?, ?)`,
        [
          instituteId,
          instituteName,
          ev.title,
          ev.description,
          pocName,
          email,
          phone,
          fmtDate(ev.start),
          fmtDate(ev.end),
          ev.location,
          fmt(now),
          fmt(now),
        ]
      );
    }
    console.log("Inserted 3 events");
    console.log("Done.");
    process.exit(0);
  } catch (err) {
    console.error("Seed failed:", err.message || err);
    process.exit(1);
  }
})();
