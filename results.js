// Runs on StudentWeb pages (fsweb.no and studentweb.uio.no).
// - On resultater.jsf: calculates the credit-weighted grade average and saves
//   it for the popup. Nothing is added to the page itself.
// - Elsewhere: if the popup's "Update" button was just used,
//   continue to resultater.jsf once logged in.
// Firefox provides `browser`, Chrome provides `chrome`.
const api = globalThis.browser ?? globalThis.chrome;

const PENDING_MAX_AGE = 10 * 60_000;
const GRADE_POINTS = { A: 5, B: 4, C: 3, D: 2, E: 1 };
const LETTERS = ["F", "E", "D", "C", "B", "A"];

(async () => {
  const page = location.pathname.split("/").pop();

  //Checks if the user on the resultater page
  if (page !== "resultater.jsf") {
    // The login and institution pages are handled by login.js / content.js.
    if (page === "login.jsf" || page === "velgInstitusjon.jsf") return;
    const { pendingResults = 0 } = await api.storage.local.get("pendingResults");
    if (Date.now() - pendingResults < PENDING_MAX_AGE) {
      await api.storage.local.remove("pendingResults");
      location.assign("resultater.jsf");
    }
    return;
  }

  await api.storage.local.remove("pendingResults");

  const form = document.getElementById("resultatlisteForm");
  if (!form) return;

  const update = () => {
    // Only the student's own results table; results from other institutions
    // ("Eksterne resultater") are listed in a separate panel and never count.
    const table = [...form.querySelectorAll("table.table-standard")].find(
      (tb) => !tb.closest('[id$=":eksterneResultaterPanel"]')
    );
    if (!table) return;
    saveForPopup(computeAverage(readCourses(table)));
  };

  update();
  // StudentWeb re-renders the table when the filter ("Bare gyldige" etc.)
  // changes; recalculate then.
  let pending = 0;
  new MutationObserver(() => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(update);
  }).observe(form, { childList: true, subtree: true });
})();

// The popup shows the last average per institution. Only the summary is
// stored, not the courses or grades themselves.
async function saveForPopup({ average, letter, courses, credits }) {
  // Which institution: from the logo's address (inst=…), as on the login
  // page, else the one saved in the popup.
  const logo = document.querySelector("img.logo");
  let inst = logo && new URL(logo.src).searchParams.get("inst");
  if (location.hostname === "studentweb.uio.no" && inst === "FSPROD") inst = "FSUIO";
  const { averageByInst = {}, inst: savedInst } = await api.storage.local.get(["averageByInst", "inst"]);
  inst ||= savedInst;
  if (!inst) return;
  averageByInst[inst] = { average, letter, courses, credits, updated: Date.now() };
  await api.storage.local.set({ averageByInst });
}

// One entry per course row. Rows without a course name are parts of the
// course above (delresultater) and don't count on their own.
function readCourses(table) {
  const text = (el) => (el ? el.textContent.trim() : "");
  const courses = [];
  for (const row of table.querySelectorAll("tbody > tr")) {
    const emne = row.querySelector("td.col2Emne");
    const name = text(emne?.querySelector(".column-info .infoLinje:not([aria-hidden])"));
    if (!name) continue;
    courses.push({
      code: text(emne.querySelector(".column-info .uuHidden")) || name,
      result: text(row.querySelector("td.col6Resultat .infoLinje span")).toUpperCase(),
      credits: parseFloat(text(row.querySelector("td.col7Studiepoeng span")).replace(",", ".")) || 0,
    });
  }
  return courses;
}

// Norwegian standard: A=5 … E=1, weighted by credits. Pass/fail results and
// F don't count, and for a retaken course only the best grade counts.
// With the page's "Alle" filter, old attempts are listed without credits,
// so only results with credits count.
function computeAverage(courses) {
  const best = new Map();
  for (const c of courses) {
    const points = GRADE_POINTS[c.result];
    if (!points || !c.credits) continue;
    const prev = best.get(c.code);
    if (!prev || points > prev.points) best.set(c.code, { points, credits: Math.max(c.credits, prev?.credits || 0) });
  }
  let sum = 0;
  let credits = 0;
  for (const g of best.values()) {
    sum += g.points * g.credits;
    credits += g.credits;
  }
  const average = credits ? sum / credits : null;
  return {
    average,
    letter: average === null ? null : LETTERS[Math.round(average)],
    courses: best.size,
    credits,
  };
}
