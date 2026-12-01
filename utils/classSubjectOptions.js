/**
 * Single source of truth for Class / Level and Subject options.
 * Keep in sync with frontend src/utils/classOptions.js
 */

const UNIFIED_CLASS_OPTIONS = [
  "Nursery–UKG",
  "1-5",
  "6-8",
  "9-10",
  "11-12",
  "Diploma",
  "Graduation",
  "Post Graduation",
  "Certificate",
];

const UNIFIED_SUBJECT_OPTIONS = [
  "Math",
  "Science",
  "English",
  "Hindi",
  "Physics",
  "Chemistry",
  "Biology",
  "Computer",
  "Social Studies",
  "Accountancy",
  "Economics",
  "History",
  "Geography",
  "Sanskrit",
  "Spoken English",
  "Coding",
  "Yoga",
  "Music",
  "Dance",
  "Fitness",
  "Drawing",
];

const CLASS_ALIASES = {
  nursery: "Nursery–UKG",
  lkg: "Nursery–UKG",
  ukg: "Nursery–UKG",
  "nursery-ukg": "Nursery–UKG",
  "nursery–ukg": "Nursery–UKG",
  college: "Graduation",
  "freelancing course": "Certificate",
  freelancing: "Certificate",
  certificate: "Certificate",
  "1": "1-5",
  "2": "1-5",
  "3": "1-5",
  "4": "1-5",
  "5": "1-5",
  "6": "6-8",
  "7": "6-8",
  "8": "6-8",
  "9": "9-10",
  "10": "9-10",
  "11": "11-12",
  "12": "11-12",
};

const RANGE_MEMBERS = {
  "1-5": ["1", "2", "3", "4", "5", "1-5"],
  "6-8": ["6", "7", "8", "6-8", "6-9"],
  "9-10": ["9", "10", "9-10"],
  "11-12": ["11", "12", "11-12"],
  "Nursery–UKG": ["Nursery", "LKG", "UKG", "Nursery–UKG", "Nursery-UKG"],
  Certificate: ["Certificate", "Freelancing Course"],
  Graduation: ["Graduation", "College"],
};

const normalizeClassLabel = (raw) => {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (UNIFIED_CLASS_OPTIONS.includes(s)) return s;
  const mapped = CLASS_ALIASES[s.toLowerCase()];
  if (mapped) return mapped;
  const hit = UNIFIED_CLASS_OPTIONS.find(
    (o) => o.toLowerCase() === s.toLowerCase()
  );
  return hit || s;
};

const mapClassToEducationEnum = (classname) => {
  const c = normalizeClassLabel(classname);
  if (c === "Nursery–UKG" || c === "1-5") return "Below 8th Standard";
  if (c === "6-8") return "8th Standard";
  if (c === "9-10") return "High School";
  if (c === "11-12") return "Intermediate";
  if (c === "Graduation") return "Graduation";
  if (c === "Post Graduation") return "Post Graduation";
  if (c === "Diploma" || c === "Certificate") return "Diploma";
  const n = Number(String(classname || "").trim());
  if (!Number.isNaN(n) && n >= 1 && n <= 7) return "Below 8th Standard";
  if (n === 8) return "8th Standard";
  if (n === 9) return "9th Standard";
  if (n === 10) return "High School";
  if (n === 11 || n === 12) return "Intermediate";
  return null;
};

/**
 * Expand a filter value so "1-5" matches legacy "1"…"5" and vice versa.
 */
const expandClassFilterValues = (classFilter) => {
  const classVal = String(classFilter || "").trim();
  if (!classVal) return [];
  const normalized = normalizeClassLabel(classVal);
  const set = new Set([classVal, normalized]);

  if (RANGE_MEMBERS[normalized]) {
    RANGE_MEMBERS[normalized].forEach((v) => set.add(v));
  }
  if (RANGE_MEMBERS[classVal]) {
    RANGE_MEMBERS[classVal].forEach((v) => set.add(v));
  }

  // Digit → ranges that contain it
  if (/^\d+$/.test(classVal)) {
    const n = Number(classVal);
    ["1-5", "6-8", "6-9", "9-10", "11-12"].forEach((range) => {
      const [a, b] = range.split("-").map(Number);
      if (n >= a && n <= b) set.add(range);
    });
  }

  return [...set].filter(Boolean);
};

const sortClassOptions = (list) => {
  const rank = (c) => {
    const s = normalizeClassLabel(c);
    const i = UNIFIED_CLASS_OPTIONS.indexOf(s);
    if (i >= 0) return i;
    return 1000;
  };
  return [...new Set(list.map((c) => normalizeClassLabel(c)).filter(Boolean))].sort(
    (a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    }
  );
};

module.exports = {
  UNIFIED_CLASS_OPTIONS,
  UNIFIED_SUBJECT_OPTIONS,
  STANDARD_CLASS_OPTIONS: UNIFIED_CLASS_OPTIONS,
  normalizeClassLabel,
  mapClassToEducationEnum,
  expandClassFilterValues,
  sortClassOptions,
};
