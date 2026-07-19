-- Add parts_json column to session_message table for structured message parts
ALTER TABLE session_message ADD COLUMN parts_json TEXT NOT NULL DEFAULT '[]';
