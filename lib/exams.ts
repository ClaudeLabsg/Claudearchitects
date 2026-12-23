import type { ExamId, ExamMeta, Question } from "./types";

import ccaof from "@/content/CCAO-F.json";
import ccarf from "@/content/CCAR-F.json";
import ccarp from "@/content/CCAR-P.json";
import ccdvf from "@/content/CCDV-F.json";
import ccdvp from "@/content/CCDV-P.json";

// Ordered easiest → hardest.
export const EXAMS: ExamMeta[] = [
  {
    id: "CCAO-F",
    code: "CCAO-F",
    name: "Claude Certified Associate — Foundations",
    level: "Foundation",
    track: "Associate",
    difficulty: "Beginner",
    difficultyRank: 1,
    tagline: "Using Claude well: Projects, prompting, context & responsible use.",
    description:
      "The entry-level certification for everyday Claude users. Covers configuring Projects, prompting fundamentals, managing context and memory, using Claude's interfaces, and responsible-use principles.",
    passingScore: 72,
    mockCount: 70,
    mockMinutes: 120,
    accent: "from-[#0e7490] to-[#0891b2]",
    neon: "#22d3ee",
    deep: "#0e7490",
    badge: "/badges/claude-certified-associate.webp",
    priceUsd: "$99 USD",
    delivery: "Pearson VUE (proctored)",
    validity: "~12 months",
  },
  {
    id: "CCDV-F",
    code: "CCDV-F",
    name: "Claude Certified Developer — Foundations",
    level: "Foundation",
    track: "Developer",
    difficulty: "Easy",
    difficultyRank: 2,
    tagline: "Building with Claude: the API, Agent SDK, tools & MCP.",
    description:
      "For developers building on Claude. Covers the Messages API, the Claude Agent SDK, tool use and MCP, prompt engineering for code, streaming, and evaluation and testing. A good place to start if you're new to building on the platform.",
    passingScore: 72,
    mockCount: 70,
    mockMinutes: 120,
    accent: "from-[#047857] to-[#059669]",
    neon: "#4ade80",
    deep: "#047857",
    badge: "/badges/claude-certified-developer.webp",
    priceUsd: "$125 USD",
    delivery: "Pearson VUE (proctored)",
    validity: "~12 months",
  },
  {
    id: "CCAR-F",
    code: "CCAR-F",
    name: "Claude Certified Architect — Foundations",
    level: "Foundation",
    track: "Architect",
    difficulty: "Hard",
    difficultyRank: 3,
    tagline: "Designing with Claude: Claude Code, context engineering & agents.",
    description:
      "The deeper foundation exam — architecture, design decisions and the trade-offs behind them. Covers Claude Code and developer tooling, prompt and context engineering, agentic patterns, integration, and governance foundations.",
    passingScore: 72,
    mockCount: 60,
    mockMinutes: 120,
    accent: "from-[#5b3fe0] to-[#7c5cff]",
    neon: "#7c5cff",
    deep: "#5b3fe0",
    badge: "/badges/claude-certified-architect.webp",
    priceUsd: "$125 USD",
    delivery: "Pearson VUE (proctored)",
    validity: "~12 months",
  },
  {
    id: "CCDV-P",
    code: "CCDV-P",
    name: "Claude Certified Developer — Professional",
    level: "Professional",
    track: "Developer",
    difficulty: "Advanced",
    difficultyRank: 4,
    tagline: "Running Claude in production: reliability, observability & guardrails.",
    description:
      "The advanced developer certification, for operating Claude applications and agents in production at scale. Covers multi-agent orchestration, reliability and retrieval grounding, observability, incident response, evaluation engineering, cost and latency, runtime guardrails, and fleet operations for software delivery.",
    passingScore: 72,
    mockCount: 70,
    mockMinutes: 120,
    accent: "from-[#065f46] to-[#047857]",
    neon: "#34d399",
    deep: "#065f46",
    // Built the same way as the Architect Professional stand-in: the arc word
    // is transplanted from that badge onto the Developer Foundations artwork.
    // The two share the arc pixel for pixel, so this is the real lettering, not
    // redrawn. Still a stand-in - the official Professional badge is a shield,
    // not a decagon - so replace it when the official file is available.
    badge: "/badges/claude-certified-developer-professional.webp",
    priceUsd: "$175 USD",
    delivery: "Pearson VUE (proctored)",
    validity: "~12 months",
    note: "Practice bank written from the Version 1.0 guide effective November 2026.",
  },
  {
    id: "CCAR-P",
    code: "CCAR-P",
    name: "Claude Certified Architect — Professional",
    level: "Professional",
    track: "Architect",
    difficulty: "Advanced",
    difficultyRank: 5,
    tagline: "Advanced architecture: complex agents, scale, evaluation & safety.",
    description:
      "The advanced architect certification. Covers designing complex multi-agent systems, production scale and reliability, evaluation strategy, cost and performance trade-offs, and enterprise governance.",
    passingScore: 72,
    mockCount: 70,
    mockMinutes: 120,
    accent: "from-[#be185d] to-[#db2777]",
    neon: "#f43f7e",
    deep: "#be185d",
    // Built from the Foundations artwork with the level word swapped, since we
    // don't hold the official Professional asset. The real badge is a shield,
    // not a decagon — replace this when the official file is available.
    badge: "/badges/claude-certified-architect-professional.webp",
    priceUsd: "$175 USD",
    delivery: "Pearson VUE (proctored)",
    validity: "~12 months",
  },
];

// Partial: EXAMS documents the whole programme, and an exam we have not
// written questions for simply has no entry here. getQuestions falls back
// to an empty bank, and PRACTICE_EXAMS filters those exams out.
const BANKS: Partial<Record<ExamId, Question[]>> = {
  "CCAO-F": ccaof as Question[],
  "CCAR-F": ccarf as Question[],
  "CCAR-P": ccarp as Question[],
  "CCDV-F": ccdvf as Question[],
  "CCDV-P": ccdvp as Question[],
};

/**
 * The exams this site can actually drill. EXAMS documents the whole published
 * programme, including credentials we have not written questions for; anything
 * that renders a quiz, a mock paper or a per-exam route must use this instead,
 * or it will offer an empty paper. Derived from the banks rather than a flag,
 * so an exam turns on as soon as it has BOTH an import above and an entry
 * in BANKS. Writing content/<id>.json alone is NOT enough - CCDV-P had 81
 * questions and still rendered "No practice bank yet" until it was added here.
 */
export const PRACTICE_EXAMS: ExamMeta[] = EXAMS.filter(
  (e) => (BANKS[e.id]?.length ?? 0) > 0,
);

/**
 * The guide each exam's blueprint was read from. Read the EFFECTIVE DATE, not
 * the version number: CCAO-F, CCDV-F and CCAR-P are "Version 1.1 · Effective
 * December 7, 2026", while CCAR-F is a DIFFERENT Version 1.1 effective
 * November 2026 and was not part of that update. Two exams sharing a version
 * number does not mean they share a blueprint.
 */
export const GUIDE: Record<ExamId, { version: string; effective: string }> = {
  "CCAO-F": { version: "1.1", effective: "7 December 2026" },
  "CCDV-F": { version: "1.1", effective: "7 December 2026" },
  "CCAR-P": { version: "1.1", effective: "7 December 2026" },
  "CCAR-F": { version: "1.1", effective: "November 2026" },
  "CCDV-P": { version: "1.0", effective: "November 2026" },
};

/** When the banks were last checked against the guides. Update with the work. */
export const BANK_REVIEWED = "16 December 2026";

export function getExam(id: string): ExamMeta | undefined {
  return EXAMS.find((e) => e.id === id);
}

export function getQuestions(id: ExamId): Question[] {
  return BANKS[id] ?? [];
}

export function getDomains(id: ExamId): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const q of getQuestions(id)) {
    counts.set(q.domain, (counts.get(q.domain) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function examStats(id: ExamId) {
  const qs = getQuestions(id);
  return {
    total: qs.length,
    domains: getDomains(id).length,
    multi: qs.filter((q) => q.type === "multi").length,
  };
}

/**
 * Official exam-guide blueprint weights, per exam.
 *
 * The real score report is broken down by these domains, so a mock sitting is
 * only a fair rehearsal if its question mix matches them. Our banks are
 * uneven — CCDV-F holds ~9% of its questions in a domain the exam weights at
 * 20% — so sampling straight from the pool would misrepresent the exam.
 * buildQuiz uses these to allocate slots instead.
 *
 * CCAO-F, CCDV-F and CCAR-P follow the guides effective 7 December 2026
 * (each "Version 1.1 · Effective December 7, 2026", Section 6). CCAR-F is a
 * different Version 1.1, "Effective November 2026", and was not part of that
 * update — so check a guide's effective date, never its version number.
 */
export const BLUEPRINT: Record<ExamId, { domain: string; weight: number }[]> = {
  "CCAO-F": [
    { domain: "Task Definition and Prompting", weight: 15 },
    { domain: "Output Evaluation and Quality Control", weight: 20 },
    { domain: "Capability, Model, and Context Selection", weight: 15 },
    { domain: "Workflow Design and Integration", weight: 18 },
    { domain: "Configuration and Knowledge Management", weight: 15 },
    { domain: "Responsible Use, Data Protection, and Governance", weight: 17 },
  ],
  "CCDV-F": [
    { domain: "Agents and Workflows", weight: 17 },
    { domain: "Applications and Integration", weight: 20 },
    { domain: "Claude Code", weight: 8 },
    { domain: "Eval, Testing, and Debugging", weight: 10 },
    { domain: "Model Selection and Optimization", weight: 12 },
    { domain: "Prompt and Context Engineering", weight: 15 },
    { domain: "Security and Safety", weight: 8 },
    { domain: "Tools and MCP", weight: 10 },
  ],
  "CCAR-F": [
    { domain: "Agentic Architecture & Orchestration", weight: 27 },
    { domain: "Tool Design & MCP Integration", weight: 18 },
    { domain: "Claude Code Configuration & Workflows", weight: 20 },
    { domain: "Prompt Engineering & Structured Output", weight: 20 },
    { domain: "Context Management & Reliability", weight: 15 },
  ],
  "CCDV-P": [
    { domain: "Advanced Agent Architecture and Orchestration", weight: 17 },
    { domain: "Production Integration, Reliability, and Knowledge Grounding", weight: 20 },
    { domain: "Observability and Production Monitoring", weight: 12 },
    { domain: "Advanced Debugging and Incident Response", weight: 10 },
    { domain: "Evaluation Engineering and Quality Assurance", weight: 12 },
    { domain: "Cost and Latency Optimization at Scale", weight: 8 },
    { domain: "Runtime Guardrails and Production Security", weight: 11 },
    { domain: "Agent Fleet Operations for Software Delivery", weight: 10 },
  ],
  "CCAR-P": [
    { domain: "Solution Design and Architecture", weight: 18 },
    { domain: "Claude Models, Prompting, and Context Engineering", weight: 13 },
    { domain: "Integration", weight: 21 },
    { domain: "Evaluation, Testing, and Optimization", weight: 17 },
    { domain: "Governance, Safety, and Risk Management", weight: 16 },
    { domain: "Stakeholder Communication and Lifecycle Management", weight: 7 },
    { domain: "Developer Productivity and Operational Enablement", weight: 8 },
  ],
};
