/** Flatten skill rows, JSON arrays, or GROUP_CONCAT leftovers into unique names. */
function flattenSkills(raw) {
  const names = [];

  const add = (item) => {
    if (item == null || item === "") return;
    if (Array.isArray(item)) {
      item.forEach(add);
      return;
    }
    if (typeof item === "object") {
      if (item.skill_name != null) add(item.skill_name);
      else if (item.name != null) add(item.name);
      return;
    }
    const text = String(item).trim();
    if (!text) return;
    if (text.startsWith("[") || text.startsWith("{") || text.startsWith('"')) {
      try {
        add(JSON.parse(text));
        return;
      } catch {
        /* keep walking broken JSON pieces below */
      }
    }
    const cleaned = text.replace(/^\[?"|"\]$/g, "").replace(/^"|"$/g, "").trim();
    if (cleaned && !names.includes(cleaned)) names.push(cleaned);
  };

  add(raw);
  return names;
}

module.exports = { flattenSkills };
