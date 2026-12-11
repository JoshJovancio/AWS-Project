require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { pool, initDB } = require("./config/db");
const equipmentRoutes = require("./routes/equipment");

const app = express();
app.use(cors());
app.use(express.json());

// Handle malformed JSON payloads cleanly with 400 Bad Request
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({ error: "Invalid JSON payload" });
  }
  return next(err);
});

// Health check for RDS connectivity & container recovery evidence
app.get("/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    return res.json({
      status: "ok",
      database: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(503).json({
      status: "error",
      database: "disconnected",
      error: err.message,
      timestamp: new Date().toISOString(),
    });
  }
});

// Equipment CRUD routes
app.use("/equipment", equipmentRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: `Route ${req.method} ${req.originalUrl} not found` });
});

const PORT = Number(process.env.PORT) || 3000;

if (require.main === module) {
  initDB()
    .then(() => {
      app.listen(PORT, "0.0.0.0", () => {
        console.log(`Equipment API running on port ${PORT}`);
      });
    })
    .catch((err) => {
      console.error("Failed to initialize DB after retries:", err);
      process.exit(1);
    });
}

module.exports = app;
