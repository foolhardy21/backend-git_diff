import express from "express";
import cors from "cors";
import fetch from "node-fetch";
import dotenv from "dotenv";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;

function parsePRUrl(url) {
  const m = url.trim().match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  if (!m) return null;
  return { owner: m[1], repo: m[2], number: m[3] };
}

async function fetchGitHub(path, token) {
  const headers = { Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`https://api.github.com${path}`, { headers });
  if (!response.ok) {
    throw new Error(
      `GitHub API error ${response.status}: ${await response.text()}`
    );
  }

  return response.json();
}

async function fetchDiff(owner, repo, number, token) {
  const headers = { Accept: "application/vnd.github.diff" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/pulls/${number}`,
    { headers }
  );
  if (!response.ok) {
    throw new Error(`GitHub diff error ${response.status}`);
  }

  return response.text();
}

function truncateDiff(diff, maxChars = 12000) {
  if (diff.length <= maxChars) return diff;
  return diff.slice(0, maxChars) + "\n\n[diff truncated for length...]";
}

const STYLE_DESCRIPTIONS = {
  keepachangelog:
    "Keep a Changelog format (https://keepachangelog.com) with markdown sections like ### Added, ### Fixed, ### Changed, ### Removed, ### Breaking Changes",
  conventional:
    "Conventional Commits style — use feat:, fix:, chore:, perf:, refactor:, docs:, security: prefixes in a bulleted list",
  "release-notes":
    "Friendly release notes — human-readable narrative paragraphs aimed at developers consuming the library/app",
  "user-facing":
    "User-facing changelog only — skip internal refactors, dependency bumps, and dev tooling. Write for end users, not developers",
};

app.post("/api/generate", async (req, res) => {
  const { prUrl, style, sections } = req.body;

  if (!prUrl) {
    return res.status(400).json({ error: "prUrl is required" });
  }

  if (!GEMINI_API_KEY) {
    return res.status(500).json({ error: "GEMINI_API_KEY not set on server" });
  }

  if (!GITHUB_TOKEN) {
    return res.status(500).json({ error: "GITHUB_TOKEN not set on server" });
  }

  const parsed = parsePRUrl(prUrl);
  if (!parsed) {
    return res.status(400).json({ error: "Could not parse PR URL" });
  }

  const { owner, repo, number } = parsed;

  let pr;
  let diff;

  try {
    [pr, diff] = await Promise.all([
      fetchGitHub(`/repos/${owner}/${repo}/pulls/${number}`, GITHUB_TOKEN),
      fetchDiff(owner, repo, number, GITHUB_TOKEN),
    ]);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  const prMeta = {
    title: pr.title,
    body: pr.body || "",
    author: pr.user?.login || "unknown",
    labels: (pr.labels || []).map((label) => label.name).join(", ") || "none",
    filesChanged: pr.changed_files,
    additions: pr.additions,
    deletions: pr.deletions,
  };

  const styleDesc =
    STYLE_DESCRIPTIONS[style] || STYLE_DESCRIPTIONS.keepachangelog;
  const sectionsStr = (sections || []).join(", ");

  const prompt = `You are a senior engineer writing a release changelog entry from a GitHub Pull Request.

PR Title: ${prMeta.title}
PR Description: ${prMeta.body}
Author: ${prMeta.author}
Labels: ${prMeta.labels}
Files changed: ${prMeta.filesChanged} (+${prMeta.additions} / -${prMeta.deletions})

Diff:
${truncateDiff(diff)}

Generate a changelog entry using the ${styleDesc} format.
Only include these sections (skip others entirely): ${sectionsStr}.
Be concise but slightly descriptive. Give enough context for each change to make the impact clear in 1-2 sentences or detailed bullets where appropriate. Use past tense. Group related changes. Omit trivial changes, but include meaningful implementation details when they help explain the outcome.
Output only the changelog markdown, no preamble or explanation.`;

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
            maxOutputTokens: 1000,
          },
        }),
      }
    );

    const aiData = await aiResponse.json();
    if (!aiResponse.ok) {
      return res
        .status(500)
        .json({ error: aiData.error?.message || "Gemini error" });
    }

    const changelog =
      aiData.candidates?.[0]?.content?.parts
        ?.map((part) => part.text || "")
        .join("")
        .trim() || "";
    return res.json({ changelog, meta: prMeta });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
