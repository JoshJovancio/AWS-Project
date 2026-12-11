const express = require("express");
const { pool } = require("../config/db");

const router = express.Router();

const VALID_STATUSES = ["AVAILABLE", "BORROWED", "MAINTENANCE", "DAMAGED"];

function isNonEmptyString(val) {
  return typeof val === "string" && val.trim().length > 0;
}

function formatDateTimeForMySQL(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

function validateBorrowingFields({ borrowerName, borrowerId, borrowDate, dueDate }) {
  const missing = [];
  if (!isNonEmptyString(borrowerName)) missing.push("borrowerName");
  if (!isNonEmptyString(borrowerId)) missing.push("borrowerId");
  if (!borrowDate) missing.push("borrowDate");
  if (!dueDate) missing.push("dueDate");

  if (missing.length > 0) {
    return {
      error: `When availability is BORROWED, the following fields are required: ${missing.join(", ")}`,
    };
  }

  const formattedBorrowDate = formatDateTimeForMySQL(borrowDate);
  const formattedDueDate = formatDateTimeForMySQL(dueDate);

  if (formattedBorrowDate === undefined) {
    return { error: "Invalid borrowDate format. Use ISO 8601 or YYYY-MM-DD HH:MM:SS." };
  }
  if (formattedDueDate === undefined) {
    return { error: "Invalid dueDate format. Use ISO 8601 or YYYY-MM-DD HH:MM:SS." };
  }
  if (new Date(borrowDate).getTime() > new Date(dueDate).getTime()) {
    return { error: "dueDate must be on or after borrowDate." };
  }

  return {
    borrowerName: borrowerName.trim(),
    borrowerId: borrowerId.trim(),
    borrowDate: formattedBorrowDate,
    dueDate: formattedDueDate,
  };
}

// CREATE: POST /equipment
router.post("/", async (req, res) => {
  const {
    equipmentId,
    equipmentName,
    category,
    brand,
    availability = "AVAILABLE",
    borrowerName,
    borrowerId,
    borrowDate,
    dueDate,
  } = req.body || {};

  if (
    !isNonEmptyString(equipmentId) ||
    !isNonEmptyString(equipmentName) ||
    !isNonEmptyString(category) ||
    !isNonEmptyString(brand)
  ) {
    return res.status(400).json({
      error: "Missing or invalid required fields: equipmentId, equipmentName, category, brand",
    });
  }

  if (!VALID_STATUSES.includes(availability)) {
    return res.status(400).json({
      error: `Invalid availability status. Allowed values: ${VALID_STATUSES.join(", ")}`,
    });
  }

  let finalBorrowerName = null;
  let finalBorrowerId = null;
  let finalBorrowDate = null;
  let finalDueDate = null;

  if (availability === "BORROWED") {
    const validated = validateBorrowingFields({
      borrowerName,
      borrowerId,
      borrowDate,
      dueDate,
    });
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }
    finalBorrowerName = validated.borrowerName;
    finalBorrowerId = validated.borrowerId;
    finalBorrowDate = validated.borrowDate;
    finalDueDate = validated.dueDate;
  }

  try {
    await pool.query(
      `INSERT INTO equipment
        (equipmentId, equipmentName, category, brand, availability, borrowerName, borrowerId, borrowDate, dueDate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        equipmentId.trim(),
        equipmentName.trim(),
        category.trim(),
        brand.trim(),
        availability,
        finalBorrowerName,
        finalBorrowerId,
        finalBorrowDate,
        finalDueDate,
      ]
    );

    const [rows] = await pool.query("SELECT * FROM equipment WHERE equipmentId = ?", [
      equipmentId.trim(),
    ]);
    return res.status(201).json({
      message: "Equipment created",
      equipmentId: equipmentId.trim(),
      data: rows[0],
    });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        error: `Equipment with ID '${equipmentId.trim()}' already exists`,
      });
    }
    return res.status(500).json({ error: err.message });
  }
});

// READ ALL: GET /equipment (optional filters: availability, status, category, search)
router.get("/", async (req, res) => {
  const statusFilter = req.query.availability || req.query.status;
  const categoryFilter = req.query.category;
  const searchFilter = req.query.search;

  const conditions = [];
  const params = [];

  if (statusFilter) {
    if (!VALID_STATUSES.includes(statusFilter)) {
      return res.status(400).json({
        error: `Invalid status filter. Allowed values: ${VALID_STATUSES.join(", ")}`,
      });
    }
    conditions.push("availability = ?");
    params.push(statusFilter);
  }

  if (categoryFilter) {
    conditions.push("category = ?");
    params.push(categoryFilter);
  }

  if (searchFilter) {
    const pattern = `%${searchFilter}%`;
    conditions.push(
      "(equipmentId LIKE ? OR equipmentName LIKE ? OR brand LIKE ? OR category LIKE ? OR borrowerName LIKE ?)"
    );
    params.push(pattern, pattern, pattern, pattern, pattern);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  try {
    const [rows] = await pool.query(
      `SELECT * FROM equipment ${whereClause} ORDER BY createdAt DESC`,
      params
    );
    return res.json(rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// READ ONE: GET /equipment/:equipmentId
router.get("/:equipmentId", async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM equipment WHERE equipmentId = ?", [
      req.params.equipmentId,
    ]);
    if (rows.length === 0) {
      return res.status(404).json({ error: "Equipment not found" });
    }
    return res.json(rows[0]);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// UPDATE: PUT /equipment/:equipmentId
router.put("/:equipmentId", async (req, res) => {
  const { equipmentId } = req.params;
  const {
    equipmentName,
    category,
    brand,
    availability,
    borrowerName,
    borrowerId,
    borrowDate,
    dueDate,
  } = req.body || {};

  try {
    const [existingRows] = await pool.query(
      "SELECT * FROM equipment WHERE equipmentId = ?",
      [equipmentId]
    );
    if (existingRows.length === 0) {
      return res.status(404).json({ error: "Equipment not found" });
    }
    const existing = existingRows[0];

    if (availability !== undefined && !VALID_STATUSES.includes(availability)) {
      return res.status(400).json({
        error: `Invalid availability status. Allowed values: ${VALID_STATUSES.join(", ")}`,
      });
    }

    if (equipmentName !== undefined && !isNonEmptyString(equipmentName)) {
      return res.status(400).json({ error: "equipmentName cannot be empty" });
    }
    if (category !== undefined && !isNonEmptyString(category)) {
      return res.status(400).json({ error: "category cannot be empty" });
    }
    if (brand !== undefined && !isNonEmptyString(brand)) {
      return res.status(400).json({ error: "brand cannot be empty" });
    }

    const nextName =
      equipmentName !== undefined ? equipmentName.trim() : existing.equipmentName;
    const nextCategory = category !== undefined ? category.trim() : existing.category;
    const nextBrand = brand !== undefined ? brand.trim() : existing.brand;
    const nextAvailability =
      availability !== undefined ? availability : existing.availability;

    let nextBorrowerName = existing.borrowerName;
    let nextBorrowerId = existing.borrowerId;
    let nextBorrowDate = existing.borrowDate
      ? formatDateTimeForMySQL(existing.borrowDate)
      : null;
    let nextDueDate = existing.dueDate
      ? formatDateTimeForMySQL(existing.dueDate)
      : null;

    if (nextAvailability === "AVAILABLE") {
      // Returned: clear all borrower details
      nextBorrowerName = null;
      nextBorrowerId = null;
      nextBorrowDate = null;
      nextDueDate = null;
    } else if (nextAvailability === "BORROWED") {
      const candidate = {
        borrowerName:
          borrowerName !== undefined ? borrowerName : existing.borrowerName,
        borrowerId: borrowerId !== undefined ? borrowerId : existing.borrowerId,
        borrowDate: borrowDate !== undefined ? borrowDate : existing.borrowDate,
        dueDate: dueDate !== undefined ? dueDate : existing.dueDate,
      };
      const validated = validateBorrowingFields(candidate);
      if (validated.error) {
        return res.status(400).json({ error: validated.error });
      }
      nextBorrowerName = validated.borrowerName;
      nextBorrowerId = validated.borrowerId;
      nextBorrowDate = validated.borrowDate;
      nextDueDate = validated.dueDate;
    } else {
      // MAINTENANCE or DAMAGED: allow explicit clearing or updating of optional fields
      if (borrowerName !== undefined) {
        nextBorrowerName = isNonEmptyString(borrowerName) ? borrowerName.trim() : null;
      }
      if (borrowerId !== undefined) {
        nextBorrowerId = isNonEmptyString(borrowerId) ? borrowerId.trim() : null;
      }
      if (borrowDate !== undefined) {
        const formatted = formatDateTimeForMySQL(borrowDate);
        if (formatted === undefined) {
          return res.status(400).json({ error: "Invalid borrowDate format." });
        }
        nextBorrowDate = formatted;
      }
      if (dueDate !== undefined) {
        const formatted = formatDateTimeForMySQL(dueDate);
        if (formatted === undefined) {
          return res.status(400).json({ error: "Invalid dueDate format." });
        }
        nextDueDate = formatted;
      }
    }

    await pool.query(
      `UPDATE equipment
       SET equipmentName = ?,
           category = ?,
           brand = ?,
           availability = ?,
           borrowerName = ?,
           borrowerId = ?,
           borrowDate = ?,
           dueDate = ?
       WHERE equipmentId = ?`,
      [
        nextName,
        nextCategory,
        nextBrand,
        nextAvailability,
        nextBorrowerName,
        nextBorrowerId,
        nextBorrowDate,
        nextDueDate,
        equipmentId,
      ]
    );

    const [updatedRows] = await pool.query(
      "SELECT * FROM equipment WHERE equipmentId = ?",
      [equipmentId]
    );
    return res.json({
      message: "Equipment updated",
      equipmentId,
      data: updatedRows[0],
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// DELETE: DELETE /equipment/:equipmentId
router.delete("/:equipmentId", async (req, res) => {
  try {
    const [result] = await pool.query(
      "DELETE FROM equipment WHERE equipmentId = ?",
      [req.params.equipmentId]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Equipment not found" });
    }
    return res.json({
      message: "Equipment deleted",
      equipmentId: req.params.equipmentId,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
