import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import {
  generateChangelogFromWorkflow,
  generateReviewFromWorkflow,
} from "./core.js";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json({ limit: "6mb" }));

async function handleGenerateChangelogFromWorkflow(req, res) {
  const result = await generateChangelogFromWorkflow(req.body || {});
  return res.status(result.statusCode).json(result.body);
}

async function handleGenerateReviewFromWorkflow(req, res) {
  const result = await generateReviewFromWorkflow(req.body || {});
  return res.status(result.statusCode).json(result.body);
}

app.post("/api/generate-from-workflow", handleGenerateChangelogFromWorkflow);
app.post("/api/review-from-workflow", handleGenerateReviewFromWorkflow);

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
