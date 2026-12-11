const mysql = require("mysql2/promise");

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

const CREATE_EQUIPMENT_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS equipment (
    equipmentId VARCHAR(50) PRIMARY KEY,
    equipmentName VARCHAR(255) NOT NULL,
    category VARCHAR(100) NOT NULL,
    brand VARCHAR(100) NOT NULL,
    availability ENUM('AVAILABLE', 'BORROWED', 'MAINTENANCE', 'DAMAGED') NOT NULL DEFAULT 'AVAILABLE',
    borrowerName VARCHAR(255) NULL,
    borrowerId VARCHAR(100) NULL,
    borrowDate DATETIME NULL,
    dueDate DATETIME NULL,
    createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
    updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )
`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function initDB(maxRetries = 10, retryDelayMs = 3000) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      await pool.query("SELECT 1");
      await pool.query(CREATE_EQUIPMENT_TABLE_SQL);
      console.log("Database connected and equipment table verified.");
      return;
    } catch (err) {
      console.error(
        `Database connection attempt ${attempt}/${maxRetries} failed: ${err.message}`
      );
      if (attempt === maxRetries) {
        throw err;
      }
      await sleep(retryDelayMs);
    }
  }
}

module.exports = { pool, initDB };
