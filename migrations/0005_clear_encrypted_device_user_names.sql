-- Clear encrypted/binary base64 blobs previously stored as device_users.name
-- while preserving raw_name and raw_meta for auditability.
UPDATE device_users
SET name = NULL,
    updated_at = now()
WHERE name IS NOT NULL
  AND name = raw_name
  AND length(name) >= 16
  AND length(name) % 4 = 0
  AND (
    name ~ '^[A-Za-z0-9+/]+={1,2}$'
    OR (length(name) >= 24 AND name ~ '^[A-Za-z0-9+/]+$' AND name ~ '[+/]')
  );
