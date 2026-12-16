// Generate ORIGINAL practice questions from the official exam objectives.
//
// Reads data/objectives.json and, for each objective, asks a Claude model
// (via the Vercel AI Gateway) to write fresh multiple-choice questions with
// explanations. Writes the app's content/*.json. Nothing here is derived from
// any third-party question bank — questions are authored from the objectives.
//
// HOW A QUESTION IS KEYED
//
// Three passes, deliberately separated:
//
//   1. WRITE   the model writes the stem, the options and its intended key.
//   2. SOLVE   a SEPARATE request sees only the stem and the options — never
//              the intended key, never an explanation, never the writer's
//              reasoning — and answers the question cold.
//   3. EXPLAIN only once the two agree, a third request writes the
//              explanation FROM the agreed key.
//
// If the blind solve disagrees with the writer, the item is discarded. A
// disagreement means the item is either miskeyed or ambiguous, and neither
// belongs in the bank. This is the point of the whole script: a single pass
// that writes a question and its answer together will confidently key its own
// mistakes, and no amount of later review reliably catches them.
//
// Writing the explanation last, from the agreed key, is what stops an
// explanation from arguing for a different letter than the one keyed.
//
// DUPLICATE DETECTION
//
// Exact-text matching alone let clone sets through: several items asking one
// question in different words, keyed inconsistently. Word-overlap scoring does
// not fix that on its own. Measured against the seven known clone pairs in the
// bank, token Jaccard scores them 0.21-0.53 — a threshold high enough to be
// safe (0.82) catches NONE of them, because a reworded clone shares few words
// with its twin.
//
// So overlap is used only as a cheap prefilter. A candidate scoring above
// --dup-floor against ANY existing question has its three nearest neighbours
// put to a model, which is asked whether any of them asks the same thing.
// Selection is by RANK, not score: two of the seven known clone pairs score
// only 0.21 and 0.26 against their twin, yet both rank first or second. The
// floor is set low (0.12) and only skips a candidate with nothing related in
// the bank at all, so in practice almost every candidate costs one such call.
// Domain is not used to narrow this: the known clone sets span three
// different domains. Above --dup-threshold (0.82) it is thrown out as
// a literal restatement without spending a request.
//
// Usage:
//   AI_GATEWAY_API_KEY=...  npm run generate                 # all exams
//   AI_GATEWAY_API_KEY=...  npm run generate -- --exam CCAO-F
//   ... --per 4              questions per objective (default 3)
//   ... --limit 2            only the first N objectives per exam (cheap trial)
//   ... --append             add to the existing bank instead of replacing it
//   ... --dry                no API calls; just print the plan and validate inputs
//   ... --concurrency 4      parallel requests (default 4)
//   ... --no-verify          skip the blind solve (NOT recommended; marks items unverified)
//   ... --dup-threshold 0.82 overlap above which an item is thrown out unread
//   ... --dup-floor 0.12     below this nothing in the bank is even related, so no call
//                            (compared across ALL domains, not just the candidate's)
//   ... --report             write the per-item verification log next to the bank
//
// Model: set GENERATE_MODEL (or REWRITE_MODEL); default "anthropic/claude-sonnet-4.5".
//        set VERIFY_MODEL to solve with a different model than the writer.
// Auth:  set AI_GATEWAY_API_KEY (Vercel AI Gateway) or ANTHROPIC_API_KEY.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const OBJECTIVES = join(ROOT, "data", "objectives.json");
const OUT_DIR = join(ROOT, "content");

// ---------- args ----------
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const ONLY_EXAM = opt("exam", null);
const PER = Math.max(1, parseInt(opt("per", "3"), 10));
const LIMIT = parseInt(opt("limit", "0"), 10);
const APPEND = flag("append");
const FORCE_REPLACE = flag("replace-bank");
// Target the objectives this run should cover.
//   --new-since <git-ref>  only objectives absent from data/objectives.json at that ref
//   --only-uncovered       only objectives no question in the bank records
const NEW_SINCE = opt("new-since", "");
const ONLY_UNCOVERED = flag("only-uncovered");
// --domain <substring>  repeatable; only objectives whose domain matches.
//   Used to deepen a thin domain: the generator works per objective, so
//   without this the only way to add to one domain is to regenerate all.
const DOMAINS = args.reduce(
  (a, v, i) => (v === "--domain" ? [...a, args[i + 1].toLowerCase()] : a),
  [],
);
const DRY = flag("dry");
const CONCURRENCY = Math.max(1, parseInt(opt("concurrency", "4"), 10));
const VERIFY = !flag("no-verify");
const REPORT = flag("report");
const DUP_THRESHOLD = Math.min(
  1,
  Math.max(0.5, parseFloat(opt("dup-threshold", "0.82"))),
);
const DUP_FLOOR = Math.min(
  DUP_THRESHOLD,
  Math.max(0.05, parseFloat(opt("dup-floor", "0.12"))),
);
const MODEL =
  process.env.GENERATE_MODEL ||
  process.env.REWRITE_MODEL ||
  "anthropic/claude-sonnet-4.5";
const VERIFY_MODEL = process.env.VERIFY_MODEL || MODEL;

const objectives = JSON.parse(readFileSync(OBJECTIVES, "utf-8"));
const EXAM_IDS = Object.keys(objectives);

function slug(s) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

// ---------- near-duplicate detection ----------
const STOP = new Set([
  "the", "and", "for", "that", "this", "with", "from", "which", "when", "what",
  "your", "their", "would", "should", "could", "about", "into", "than", "then",
  "they", "them", "have", "has", "been", "being", "are", "was", "were", "you",
  "a", "an", "of", "to", "in", "on", "is", "it", "as", "at", "by", "or", "be",
]);

function tokens(s) {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

// ---------- plan ----------
// Objectives already covered by a question in the bank, and (with --new-since)
// objectives that already existed at a git ref. Questions written before this
// flag existed carry no "objective" field, so coverage is only known for items
// this script wrote — which is why --new-since exists as well.
function coveredObjectives(examId) {
  const covered = new Set();
  try {
    const p = join(OUT_DIR, `${examId}.json`);
    if (!existsSync(p)) return covered;
    const raw = JSON.parse(readFileSync(p, "utf-8"));
    const qs = Array.isArray(raw) ? raw : raw.questions;
    for (const q of qs) if (q.objective) covered.add(q.objective);
  } catch {}
  return covered;
}

function objectivesAtRef(examId, ref) {
  const out = new Set();
  try {
    const txt = execFileSync("git", ["show", `${ref}:data/objectives.json`], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    for (const d of JSON.parse(txt)[examId]?.domains || []) {
      for (const o of d.objectives) out.add(o);
    }
  } catch (e) {
    console.error(`  !! could not read objectives.json at "${ref}": ${e.message}`);
    process.exit(1);
  }
  return out;
}

function planFor(examId) {
  const exam = objectives[examId];
  const skipOld = NEW_SINCE ? objectivesAtRef(examId, NEW_SINCE) : null;
  const skipCovered = ONLY_UNCOVERED ? coveredObjectives(examId) : null;
  let tasks = [];
  let skipped = 0;
  for (const domain of exam.domains) {
    for (const objective of domain.objectives) {
      if (skipOld && skipOld.has(objective)) { skipped++; continue; }
      if (skipCovered && skipCovered.has(objective)) { skipped++; continue; }
      if (
        DOMAINS.length &&
        !DOMAINS.some((d) => domain.name.toLowerCase().includes(d))
      ) { skipped++; continue; }
      tasks.push({ examId, level: exam.level, domain: domain.name, objective });
    }
  }
  if (skipped) {
    console.log(`  ${examId}: skipping ${skipped} objective(s) already accounted for`);
  }
  if (LIMIT > 0) tasks = tasks.slice(0, LIMIT);
  return tasks;
}

function printPlan(list) {
  let grand = 0;
  for (const examId of list) {
    const tasks = planFor(examId);
    const n = tasks.length * PER;
    grand += n;
    console.log(
      `  ${examId}: ${tasks.length} objectives x ${PER} = ~${n} questions`,
    );
  }
  console.log(`  TOTAL: ~${grand} questions (model: ${MODEL})`);
  if (VERIFY) {
    console.log(
      `  Each candidate costs up to 4 requests: write, blind solve (${VERIFY_MODEL}),`,
    );
    console.log(
      "  duplicate check, explain. Rejected candidates stop early and cost less.",
    );
  } else {
    console.log("  !! --no-verify: keys are NOT independently checked.");
  }
}

// ---------- generation ----------
async function run() {
  const list = ONLY_EXAM ? [ONLY_EXAM] : EXAM_IDS;
  for (const e of list) {
    if (!EXAM_IDS.includes(e)) {
      console.log(`  unknown exam "${e}" (known: ${EXAM_IDS.join(", ")})`);
      return;
    }
  }

  console.log(`Plan${DRY ? " (dry run)" : ""}:`);
  printPlan(list);
  if (DRY) {
    console.log("\nDry run only — no questions generated.");
    return;
  }

  if (!process.env.AI_GATEWAY_API_KEY && !process.env.ANTHROPIC_API_KEY) {
    console.error(
      "\n  Missing API key. Set AI_GATEWAY_API_KEY (Vercel AI Gateway) or ANTHROPIC_API_KEY.\n" +
        '  Example (PowerShell):  $env:AI_GATEWAY_API_KEY="..."; npm run generate\n',
    );
    process.exit(1);
  }

  const { generateObject } = await import("ai");
  const { z } = await import("zod");

  // Pass 1 — the writer proposes the item AND its key.
  const QSchema = z.object({
    question: z.string().describe("A self-contained, scenario-based question stem."),
    type: z.enum(["single", "multi"]),
    options: z
      .array(z.object({ id: z.string(), text: z.string() }))
      .min(4)
      .max(5)
      .describe("Options labeled A, B, C, D (optionally E)."),
    correct: z.array(z.string()).min(1).describe("The correct option id(s)."),
    basis: z
      .string()
      .describe(
        "The documented Claude/Anthropic behaviour this item turns on, named specifically.",
      ),
  });
  const BatchSchema = z.object({ questions: z.array(QSchema) });

  // Pass 2 — the solver sees ONLY the stem and options.
  const SolveSchema = z.object({
    reasoning: z
      .string()
      .describe("Work the question through before naming an answer."),
    answer: z.array(z.string()).min(1).describe("The option id(s) you choose."),
    confidence: z.enum(["low", "medium", "high"]),
    ambiguous: z
      .boolean()
      .describe("True if more than one option could defensibly be correct."),
  });

  // Pass 3 — the explainer is TOLD the agreed key.
  const ExplainSchema = z.object({
    explanation: z
      .string()
      .describe("Why the given answer is right and each other option is wrong."),
  });

  // Duplicate judge — asked only about candidates the prefilter surfaced.
  const DupSchema = z.object({
    same: z
      .boolean()
      .describe(
        "True if the new question tests the same knowledge as one of the existing ones, even if worded differently.",
      ),
    which: z
      .string()
      .describe("The id of the question it duplicates, or an empty string."),
  });

  if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true });

  // Without --append the bank is REPLACED. That silently destroyed 81 CCDV-P
  // questions once: a targeted top-up run (--domain) rewrote the file with
  // only the 37 it generated, and restarting the id counter made every new id
  // collide with a discarded one. Checked BEFORE any request, so refusing
  // costs nothing - the first version of this guard ran after generating.
  if (!APPEND && !FORCE_REPLACE) {
    for (const examId of list) {
      const p = join(OUT_DIR, `${examId}.json`);
      if (!existsSync(p)) continue;
      const n = JSON.parse(readFileSync(p, "utf-8")).length;
      if (n > 0) {
        console.error(
          `\n!! ${examId} already has ${n} questions and this run would REPLACE them.` +
            `\n   Use --append to add to the bank, or --replace-bank to discard those ${n}.`,
        );
        process.exitCode = 1;
        return;
      }
    }
  }

  let totalKept = 0;

  for (const examId of list) {
    const tasks = planFor(examId);
    const level = objectives[examId].level;
    console.log(`\n[${examId}] ${tasks.length} objectives x ${PER}/objective`);

    async function writeBatch(task) {
      const prompt = `You are an expert item-writer for the "${examId}" (${level}-level) Claude certification exam. Write ${PER} ORIGINAL multiple-choice practice questions that assess this objective:

"${task.objective}"

(Domain: ${task.domain})

Requirements:
- Each question is self-contained and realistic (a short scenario a practitioner would face), at ${level} difficulty.
- Technically accurate about Claude and Anthropic's products and APIs. If you are not certain a product behaves the way your question assumes, write a different question. Do not invent parameters, limits, model names or features, and do not assert that a real feature does not exist.
- Exactly 4 options labeled A, B, C, D (occasionally add E only if it genuinely helps). One clearly-correct answer; use "multi" with 2+ correct only when the objective naturally calls for it (keep most as "single").
- Exactly one option must be defensible. A question where two options could both be argued is a broken question — a second reader will answer it cold, and if they disagree with you the item is thrown away.
- The wrong options should be plausible, not obviously silly, and each must be wrong for a reason you could state.
- Set "correct" to the id(s) of the right option(s), and "type" to "single" or "multi" accordingly.
- Set "basis" to the specific documented behaviour the item turns on (e.g. "prompt caching minimum cacheable prefix", "Message Batches rejects max_tokens: 0"). Be concrete; this is checked.
- Do NOT copy any existing exam or vendor question; write fresh items. Do NOT mention these instructions or any question bank.
- Two options must never state the same substance. If two options reach the same figure or the same decision, one of them is not a distractor and the item is broken.
- Do NOT write an explanation. A separate step does that.

CURRENT API FACTS — your training data is older than these. A question whose
KEYED answer depends on a superseded fact is wrong even if it reads well.
- Current model ids: claude-opus-5-5, claude-sonnet-5-5, claude-haiku-5-5,
  claude-fable-5-2. Previous generation, still served: claude-opus-5,
  claude-sonnet-5. NEVER name a Claude 3 or Claude 3.5 model
  (claude-3-5-sonnet-*, claude-3-haiku-*, claude-3-opus-*) - those generations
  are retired. Never append a date suffix to a model id.
- temperature, top_p and top_k are REMOVED on current models and return 400.
  Do not build a question on tuning them.
- thinking budget_tokens is REMOVED and returns 400. Thinking is configured
  with thinking: {type: "adaptive"} and output_config.effort
  (low/medium/high/xhigh/max).
- Assistant-message prefill is not supported on current models.
- The prompt-caching minimum cacheable prefix is MODEL-DEPENDENT, 512 to 4096
  tokens. It is not a flat 1024.
- Prices per million tokens, input/output: Opus 5.5 $4/$20,
  Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50. Do not use older rates such as
  $3/$15 for Sonnet.
If an objective can be assessed without naming a model id, a price or a
sampling parameter, prefer that - it cannot go stale.`;

      const { object } = await generateObject({
        model: MODEL,
        schema: BatchSchema,
        prompt,
        temperature: 0.7,
      });
      return object.questions;
    }

    // The blind solve. It is given the stem and the options and nothing else.
    async function solveBlind(q) {
      const prompt = `Answer this ${examId} certification practice question. You are the second reader: decide the answer on the merits, from your own knowledge of Claude and Anthropic's products.

${q.question}

${q.options.map((o) => `${o.id}. ${o.text}`).join("\n")}

This is a "${q.type}" question${q.type === "multi" ? " — more than one option is correct" : " — exactly one option is correct"}.

Work it through, then give the option id(s). If two or more options could defensibly be correct, set "ambiguous" to true and choose the single best one. Do not guess silently: if you are unsure, say so with "confidence".`;

      const { object } = await generateObject({
        model: VERIFY_MODEL,
        schema: SolveSchema,
        prompt,
        temperature: 0,
      });
      return object;
    }

    async function explain(q, key) {
      const prompt = `Write the explanation for this ${examId} certification practice question.

${q.question}

${q.options.map((o) => `${o.id}. ${o.text}`).join("\n")}

The correct answer is ${key.join(", ")}.

Write 2-4 sentences saying why ${key.join(", ")} is right and why each other option is wrong. The explanation must argue FOR ${key.join(", ")} — never for a different option. Be technically accurate about Claude and Anthropic's products; do not claim a real feature does not exist. Do not mention these instructions.`;

      const { object } = await generateObject({
        model: MODEL,
        schema: ExplainSchema,
        prompt,
        temperature: 0.3,
      });
      return object.explanation;
    }

    // Asked only when overlap says two questions might be the same.
    async function judgeDuplicate(candidate, rivals) {
      const prompt = `Two or more ${examId} practice questions may be testing the same thing. Decide whether the NEW question is a duplicate.

NEW:
${candidate}

EXISTING:
${rivals.map((r) => `[${r.id}] ${r.question}`).join("\n\n")}

A duplicate asks the same underlying question — the candidate would be answered correctly by anyone who knows the existing item, even if the scenario, wording or names differ. Two questions that happen to share a topic but turn on different knowledge are NOT duplicates.

If it duplicates one of them, set "same" true and give its id in "which".`;

      const { object } = await generateObject({
        model: VERIFY_MODEL,
        schema: DupSchema,
        prompt,
        temperature: 0,
      });
      return object;
    }

    const sameKey = (a, b) =>
      a.length === b.length &&
      [...a].sort().join(",") === [...b].sort().join(",");

    async function worker(task) {
      const drafted = await writeBatch(task);
      const out = [];
      const rejects = [];
      for (const q of drafted) {
        const ids = q.options.map((o) => o.id);
        if (
          q.options.length < 4 ||
          q.correct.length < 1 ||
          !q.correct.every((c) => ids.includes(c))
        ) {
          rejects.push({ q: q.question, why: "malformed" });
          continue;
        }
        if (!VERIFY) {
          out.push({ q, key: q.correct, verified: false });
          continue;
        }
        let solved;
        try {
          solved = await solveBlind(q);
        } catch (e) {
          rejects.push({ q: q.question, why: `solve failed: ${e?.message || e}` });
          continue;
        }
        if (!sameKey(solved.answer, q.correct)) {
          rejects.push({
            q: q.question,
            why: `key disputed — writer ${q.correct.join(",")}, solver ${solved.answer.join(",")} (${solved.confidence})`,
          });
          continue;
        }
        if (solved.ambiguous) {
          rejects.push({ q: q.question, why: "solver flagged it ambiguous" });
          continue;
        }
        out.push({ q, key: q.correct, verified: true, solved });
      }
      return { task, accepted: out, rejects };
    }

    // simple concurrency pool
    const results = [];
    let idx = 0;
    let done = 0;
    async function pump() {
      while (idx < tasks.length) {
        const my = idx++;
        try {
          results[my] = await worker(tasks[my]);
        } catch (e) {
          results[my] = { task: tasks[my], error: e?.message || String(e) };
        }
        done++;
        process.stdout.write(`\r    ${done}/${tasks.length} objectives`);
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, tasks.length) }, pump),
    );
    process.stdout.write("\n");

    // collect + dedupe + explain
    const outPath = join(OUT_DIR, `${examId}.json`);
    let bank = [];
    const seen = new Set();
    const fingerprints = [];
    if (APPEND && existsSync(outPath)) {
      bank = JSON.parse(readFileSync(outPath, "utf-8"));
      for (const q of bank) {
        seen.add(slug(q.question));
        fingerprints.push({
          id: q.id,
          domain: q.domain,
          question: q.question,
          tok: tokens(q.question),
        });
      }
    }
    let seq = bank.length;
    let kept = 0;
    let disputed = 0;
    let duped = 0;
    let malformed = 0;
    const log = [];

    for (const r of results) {
      if (!r || r.error) {
        if (r?.error) console.log(`    ! ${r.task.objective.slice(0, 60)}: ${r.error}`);
        continue;
      }
      for (const rej of r.rejects) {
        if (rej.why === "malformed") malformed++;
        else disputed++;
        log.push({ domain: r.task.domain, outcome: "rejected", ...rej });
      }
      for (const item of r.accepted) {
        const q = item.q;
        const key = slug(q.question);
        if (seen.has(key)) {
          duped++;
          log.push({ domain: r.task.domain, outcome: "duplicate", q: q.question, why: "exact" });
          continue;
        }
        const fp = tokens(q.question);
        // Deliberately NOT filtered by domain: the clone sets found in the
        // bank span three different domains, so a same-domain comparison
        // would miss precisely the duplicates this is here to catch.
        const scored = fingerprints
          .map((prev) => ({ prev, s: jaccard(fp, prev.tok) }))
          .sort((a, b) => b.s - a.s);
        const best = scored.length ? scored[0].s : 0;

        if (best >= DUP_THRESHOLD) {
          duped++;
          log.push({
            domain: r.task.domain,
            outcome: "duplicate",
            q: q.question,
            why: `restates ${scored[0].prev.id} (overlap ${best.toFixed(2)})`,
          });
          continue;
        }

        // Overlap cannot see a reworded clone, so anything above the floor is
        // put to a model that can.
        if (VERIFY && best >= DUP_FLOOR) {
          // Ranked, not thresholded. Two of the seven known clone pairs score
          // only 0.21 and 0.26 against their twin, under any threshold safe
          // enough to use — but both rank first or second by overlap. Taking
          // the top few regardless of score is what reaches them.
          const rivals = scored.slice(0, 3).map((x) => x.prev);
          let verdict = null;
          try {
            verdict = await judgeDuplicate(q.question, rivals);
          } catch (e) {
            log.push({
              domain: r.task.domain,
              outcome: "dup-check-failed",
              q: q.question,
              why: e?.message || String(e),
            });
          }
          if (verdict && verdict.same) {
            duped++;
            log.push({
              domain: r.task.domain,
              outcome: "duplicate",
              q: q.question,
              why: `same question as ${verdict.which || "an existing item"} (judged; overlap ${best.toFixed(2)})`,
            });
            continue;
          }
        }

        let explanation;
        try {
          explanation = await explain(q, item.key);
        } catch (e) {
          disputed++;
          log.push({
            domain: r.task.domain,
            outcome: "rejected",
            q: q.question,
            why: `explain failed: ${e?.message || e}`,
          });
          continue;
        }

        seen.add(key);
        fingerprints.push({
          id: `${examId}-G${String(seq + 1).padStart(3, "0")}`,
          domain: r.task.domain,
          question: q.question,
          tok: fp,
        });
        seq++;
        bank.push({
          id: `${examId}-G${String(seq).padStart(3, "0")}`,
          exam: examId,
          type: item.key.length > 1 ? "multi" : "single",
          domain: r.task.domain,
          // Recorded so a later run can target objectives with no coverage
          // without diffing data/objectives.json against git history.
          objective: r.task.objective,
          question: q.question.trim(),
          options: q.options.map((o) => ({ id: o.id, text: o.text.trim() })),
          correct: item.key,
          explanation: explanation.trim(),
          generated: true,
          basis: q.basis,
          keyVerified: item.verified,
          verifier: item.verified
            ? { model: VERIFY_MODEL, agreed: true, confidence: item.solved.confidence }
            : null,
        });
        kept++;
        log.push({ domain: r.task.domain, outcome: "kept", q: q.question });
      }
    }

    totalKept += kept;
    writeFileSync(outPath, JSON.stringify(bank, null, 2), "utf-8");
    console.log(
      `    wrote ${outPath} — ${kept} kept, ${disputed} rejected on the key, ${duped} duplicates, ${malformed} malformed, ${bank.length} total`,
    );
    if (REPORT) {
      const rp = join(OUT_DIR, `${examId}.verification.json`);
      writeFileSync(rp, JSON.stringify(log, null, 2), "utf-8");
      console.log(`    verification log: ${rp}`);
    }
  }

  // A run where every request failed - an exhausted gateway balance, a bad key,
  // a network outage - otherwise prints "0 kept" and exits 0, which reads as a
  // clean run that happened to produce nothing. Fail loudly instead.
  if (totalKept === 0) {
    console.error(
      "\n!! Nothing was generated. Every candidate failed or was rejected.",
    );
    console.error(
      "   If the messages above mention a credit balance or an API key, this is",
      "\n   a billing or auth failure, not a question-quality result.",
    );
    process.exitCode = 1;
    return;
  }
  console.log("\nDone. Run `npm run audit` then `npm run dev`.");
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
