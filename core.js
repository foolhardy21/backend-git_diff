import fetch from "node-fetch";

const STYLE_DESCRIPTIONS = {
  keepachangelog:
    "Keep a Changelog format (https://keepachangelog.com) with markdown sections like ### Added, ### Fixed, ### Changed, ### Removed, ### Breaking Changes",
  conventional:
    "Conventional Commits style - use feat:, fix:, chore:, perf:, refactor:, docs:, security: prefixes in a bulleted list",
  "release-notes":
    "Friendly release notes - human-readable narrative paragraphs aimed at developers consuming the library/app",
  "user-facing":
    "User-facing changelog only - skip internal refactors, dependency bumps, and dev tooling. Write for end users, not developers",
};

function truncateDiff(diff, maxChars = 12000) {
  if (diff.length <= maxChars) return diff;
  return diff.slice(0, maxChars) + "\n\n[diff truncated for length...]";
}

function normalizeMeta(meta = {}) {
  return {
    title: meta.title || "Pull request",
    body: meta.body || "",
    author: meta.author || "unknown",
    labels: Array.isArray(meta.labels)
      ? meta.labels.join(", ") || "none"
      : meta.labels || "none",
    filesChanged: meta.filesChanged ?? "unknown",
    additions: meta.additions ?? "unknown",
    deletions: meta.deletions ?? "unknown",
  };
}

async function generateTextWithGemini(prompt, maxOutputTokens = 1000) {
  const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
  const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";

  if (!GEMINI_API_KEY) {
    return {
      statusCode: 500,
      body: { error: "GEMINI_API_KEY not set on server" },
    };
  }

  try {
    const aiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": GEMINI_API_KEY,
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: prompt }],
            },
          ],
          generationConfig: {
            maxOutputTokens,
          },
        }),
      }
    );

    const aiData = await aiResponse.json();
    if (!aiResponse.ok) {
      return {
        statusCode: 500,
        body: { error: aiData.error?.message || "Gemini error" },
      };
    }

    const text =
      aiData.candidates?.[0]?.content?.parts
        ?.map((part) => part.text || "")
        .join("")
        .trim() || "";

    return {
      statusCode: 200,
      body: { text },
    };
  } catch (error) {
    return { statusCode: 500, body: { error: error.message } };
  }
}

async function generateChangelogFromDiff({ diff, meta, style, sections }) {
  const styleDesc = STYLE_DESCRIPTIONS[style] || STYLE_DESCRIPTIONS.keepachangelog;
  const sectionsStr = (sections || []).join(", ");

  const prompt = `You are a senior engineer writing a release changelog entry from a GitHub Pull Request.

PR Title: ${meta.title}
PR Description: ${meta.body}
Author: ${meta.author}
Labels: ${meta.labels}
Files changed: ${meta.filesChanged} (+${meta.additions} / -${meta.deletions})

Diff:
${truncateDiff(diff)}

Generate a changelog entry using the ${styleDesc} format.
Only include these sections (skip others entirely): ${sectionsStr}.
Be slightly descriptive and verbose. Give enough context for each change to make the impact clear in 1-2 sentences or detailed bullets where appropriate. Use past tense. Group related changes. Omit trivial changes, but include meaningful implementation details when they help explain the outcome.
Output only the changelog markdown, no preamble or explanation.`;

  const result = await generateTextWithGemini(prompt);
  if (result.statusCode !== 200) return result;

  return {
    statusCode: 200,
    body: { changelog: result.body.text, meta },
  };
}

async function generateReviewFromDiff({ diff, meta }) {
  const prompt = `You are a senior engineer reviewing a GitHub Pull Request diff.

PR Title: ${meta.title}
PR Description: ${meta.body}
Author: ${meta.author}
Labels: ${meta.labels}
Files changed: ${meta.filesChanged} (+${meta.additions} / -${meta.deletions})

Diff:
${truncateDiff(diff)}

Review the code changes and write the PR review comment that should be posted under the pull request.
Focus on correctness bugs, regressions, edge cases, security or performance risks, missing tests, and confusing maintainability issues.
Keep the review balanced: neither terse nor exhaustive.
Prefer 1-4 actionable findings. For each finding, use a short markdown bullet with the file or area, the concrete concern, and the recommended fix in 1-3 sentences total.
Skip speculative future-proofing, broad best-practice advice, praise, and consistency suggestions unless they point to a likely real defect in this diff.
Do not summarize the PR unless it helps explain a concrete review point.
Output should be in raw markdown code.
If there are no meaningful issues, output exactly: No review comments.
Output only the review comment text, no preamble or explanation.`;

  const result = await generateTextWithGemini(prompt, 1200);
  if (result.statusCode !== 200) return result;

  return {
    statusCode: 200,
    body: { review: result.body.text, meta },
  };
}

export async function generateChangelog({
  prDiff,
  prMeta,
  prUrl,
  style,
  sections,
}) {
  const GITHUB_TOKEN = process.env.GITHUB_TOKEN;

  if (!prDiff?.trim() && !prUrl) {
    return {
      statusCode: 400,
      body: { error: "prDiff is required" },
    };
  }

  let diff = prDiff?.trim();
  let meta = normalizeMeta(prMeta);

  if (!diff && prUrl) {
    const result = await getDiffFromUrl(prUrl, GITHUB_TOKEN);
    if (result.error) return result.error;

    diff = result.diff;
    meta = result.meta;
  }

  return generateChangelogFromDiff({ diff, meta, style, sections });
}

export async function generateChangelogFromWorkflow({
  prDiff,
  prMeta,
  style,
  sections,
}) {
  const diff = prDiff?.trim();

  if (!diff) {
    return {
      statusCode: 400,
      body: { error: "prDiff is required" },
    };
  }

  return generateChangelogFromDiff({
    diff,
    meta: normalizeMeta(prMeta),
    style,
    sections,
  });
}

export async function generateReviewFromWorkflow({ prDiff, prMeta }) {
  const diff = prDiff?.trim();

  if (!diff) {
    return {
      statusCode: 400,
      body: { error: "prDiff is required" },
    };
  }

  return generateReviewFromDiff({
    diff,
    meta: normalizeMeta(prMeta),
  });
}
