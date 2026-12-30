-- What users wrote about mistakes in the program. `contact` only when they gave one; `diagnostics` is gzip in base64.
CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  version TEXT NOT NULL,
  text TEXT NOT NULL,
  contact TEXT NOT NULL,
  diagnostics TEXT
);
