// Medicine names a printed prescription is checked against after OCR. It is a reading aid only:
// a name that is not on this list is still shown (marked "not on our list, please check"), and a
// name that is only close to one on the list is never replaced; the user is offered the listed
// spelling and decides. Common generic medicines prescribed in India, the UK and the U.S., plus
// the Indian brand names in meds.ts. Written for this project; not a drug database.

export const RX_GENERICS: string[] = [
  // diabetes
  "metformin", "glimepiride", "gliclazide", "glipizide", "glibenclamide", "glyburide", "sitagliptin", "vildagliptin", "teneligliptin", "linagliptin", "saxagliptin",
  "dapagliflozin", "empagliflozin", "canagliflozin", "pioglitazone", "voglibose", "acarbose", "insulin", "liraglutide", "semaglutide",
  // heart, blood pressure, cholesterol
  "atorvastatin", "rosuvastatin", "simvastatin", "pravastatin", "fenofibrate", "ezetimibe", "amlodipine", "cilnidipine", "nifedipine", "telmisartan", "losartan",
  "olmesartan", "valsartan", "irbesartan", "candesartan", "ramipril", "enalapril", "lisinopril", "perindopril", "metoprolol", "atenolol", "bisoprolol", "carvedilol",
  "nebivolol", "propranolol", "labetalol", "hydrochlorothiazide", "chlorthalidone", "indapamide", "furosemide", "frusemide", "torsemide", "spironolactone",
  "eplerenone", "clonidine", "prazosin", "hydralazine", "isosorbide", "nitroglycerin", "ranolazine", "trimetazidine", "ivabradine", "digoxin", "amiodarone",
  "aspirin", "clopidogrel", "prasugrel", "ticagrelor", "warfarin", "acenocoumarol", "apixaban", "rivaroxaban", "dabigatran", "sacubitril",
  // stomach
  "pantoprazole", "omeprazole", "esomeprazole", "rabeprazole", "lansoprazole", "famotidine", "ranitidine", "domperidone", "ondansetron", "metoclopramide",
  "itopride", "sucralfate", "lactulose", "bisacodyl", "loperamide", "mesalamine", "ursodeoxycholic",
  // pain, fever, inflammation
  "paracetamol", "acetaminophen", "ibuprofen", "diclofenac", "aceclofenac", "naproxen", "etoricoxib", "celecoxib", "tramadol", "tapentadol", "mefenamic",
  "nimesulide", "piroxicam", "colchicine", "allopurinol", "febuxostat", "prednisolone", "prednisone", "methylprednisolone", "dexamethasone", "hydrocortisone",
  "deflazacort", "methotrexate", "hydroxychloroquine", "sulfasalazine", "leflunomide",
  // antibiotics, antivirals, antifungals
  "amoxicillin", "clavulanate", "azithromycin", "clarithromycin", "erythromycin", "doxycycline", "cefixime", "cefuroxime", "cefpodoxime", "ceftriaxone", "cephalexin",
  "cefalexin", "ciprofloxacin", "levofloxacin", "ofloxacin", "moxifloxacin", "norfloxacin", "nitrofurantoin", "metronidazole", "tinidazole", "ornidazole",
  "linezolid", "cotrimoxazole", "trimethoprim", "sulfamethoxazole", "rifampicin", "isoniazid", "pyrazinamide", "ethambutol", "acyclovir", "valacyclovir",
  "oseltamivir", "fluconazole", "itraconazole", "terbinafine", "clotrimazole", "albendazole", "ivermectin",
  // lungs, allergy
  "salbutamol", "albuterol", "levosalbutamol", "budesonide", "formoterol", "salmeterol", "fluticasone", "tiotropium", "ipratropium", "montelukast",
  "theophylline", "doxofylline", "cetirizine", "levocetirizine", "fexofenadine", "loratadine", "desloratadine", "bilastine", "chlorpheniramine", "ambroxol",
  "guaifenesin", "dextromethorphan",
  // thyroid, hormones, bone
  "levothyroxine", "thyroxine", "carbimazole", "methimazole", "propylthiouracil", "cholecalciferol", "calcitriol", "alendronate", "estradiol", "progesterone",
  "medroxyprogesterone", "norethisterone", "dydrogesterone", "letrozole", "tamoxifen", "finasteride", "tamsulosin", "silodosin", "alfuzosin", "dutasteride",
  "tolterodine", "solifenacin", "sildenafil", "tadalafil",
  // brain, nerves, mood, sleep
  "gabapentin", "pregabalin", "amitriptyline", "nortriptyline", "duloxetine", "sertraline", "escitalopram", "citalopram", "fluoxetine", "paroxetine",
  "venlafaxine", "mirtazapine", "trazodone", "bupropion", "alprazolam", "clonazepam", "lorazepam", "diazepam", "zolpidem", "melatonin", "olanzapine",
  "quetiapine", "risperidone", "aripiprazole", "haloperidol", "lithium", "levetiracetam", "phenytoin", "carbamazepine", "oxcarbazepine", "valproate",
  "lamotrigine", "topiramate", "donepezil", "memantine", "levodopa", "carbidopa", "pramipexole", "ropinirole", "betahistine", "cinnarizine", "flunarizine",
  "sumatriptan", "baclofen", "tizanidine", "thiocolchicoside", "methocarbamol",
  // vitamins, minerals, blood
  "folic", "methylcobalamin", "cyanocobalamin", "pyridoxine", "thiamine", "ferrous", "calcium", "magnesium", "zinc", "potassium", "vitamin", "multivitamin",
  "biotin", "iron", "erythropoietin", "tranexamic",
];

/** Words that start lines on a prescription but are never a medicine name. */
export const NOT_MEDICINE = new Set([
  "patient", "name", "age", "sex", "date", "dr", "doctor", "clinic", "hospital", "review", "follow", "next", "visit", "advice", "advised", "diagnosis",
  "complaints", "weight", "height", "bp", "pulse", "temp", "spo2", "rx", "address", "phone", "mobile", "reg", "regd", "signature", "sign", "diet", "investigations",
  "tests", "test", "report", "reports", "total", "page", "mrn", "uhid", "id", "ref", "referred", "time", "morning", "night", "after", "before", "take", "continue",
]);

/** Indian brand names (lower case) and the generic they stand for. Kept in sync with meds.ts. */
export const RX_BRANDS: Record<string, string> = {
  dolo: "paracetamol", crocin: "paracetamol", calpol: "paracetamol", glycomet: "metformin", thyronorm: "levothyroxine", eltroxin: "levothyroxine", telma: "telmisartan",
  ecosprin: "aspirin", atorva: "atorvastatin", amlong: "amlodipine", pan: "pantoprazole", rosuvas: "rosuvastatin", losar: "losartan",
};

export type LexMatch =
  | { kind: "exact"; name: string }
  /** Close to a listed name, but not the same. The listed name is only offered, never applied. */
  | { kind: "similar"; name: string; distance: number }
  | { kind: "none" };

let all: string[] | null = null;
function lexicon(): string[] {
  all ??= [...new Set([...RX_GENERICS, ...Object.keys(RX_BRANDS)])];
  return all;
}

/** Optimal string alignment distance (Levenshtein plus swapping two neighbouring letters). */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

/** How many edits a word of this length may be from a listed name and still be offered as "did you mean". */
function allowed(len: number): number {
  if (len < 5) return 0;
  if (len < 8) return 1;
  return 2;
}

/**
 * Checks one word against the list. Exact only when the letters are the same (case ignored).
 * A close word gets the listed spelling as a suggestion, and only when exactly one listed name is
 * closest; two equally close names give no suggestion at all.
 */
export function matchMedicine(word: string): LexMatch {
  const w = word.toLowerCase().replace(/[^a-z-]/g, "");
  if (w.length < 3) return { kind: "none" };
  const lex = lexicon();
  if (lex.includes(w)) return { kind: "exact", name: w };
  const max = allowed(w.length);
  if (!max) return { kind: "none" };
  let best = max + 1;
  let names: string[] = [];
  for (const n of lex) {
    if (allowed(n.length) === 0) continue;
    const dist = editDistance(w, n, max);
    if (dist < best) {
      best = dist;
      names = [n];
    }
    else if (dist === best) names.push(n);
  }
  if (best > max || names.length !== 1) return { kind: "none" };
  return { kind: "similar", name: names[0], distance: best };
}

/** "atorvastatin" -> "Atorvastatin", in the same letter case style as the word that was read. */
export function styleLike(listed: string, read: string): string {
  if (read === read.toUpperCase() && /[A-Z]/.test(read)) return listed.toUpperCase();
  return listed.charAt(0).toUpperCase() + listed.slice(1);
}
