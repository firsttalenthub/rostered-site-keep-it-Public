// lib/db.js
// Minimal file-backed JSON "database". No external dependencies required.
// Good enough for launch / low volume. Swap for Postgres later without
// changing the route handlers much — just reimplement these functions.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const FILES = {
  organizations: path.join(DATA_DIR, 'organizations.json'),
  talent: path.join(DATA_DIR, 'talent.json'),
  roles: path.join(DATA_DIR, 'roles.json'),
  sessions: path.join(DATA_DIR, 'sessions.json'),
};

function readAll(name) {
  const file = FILES[name];
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf8').trim();
  if (!raw) return [];
  return JSON.parse(raw);
}

function writeAll(name, records) {
  fs.writeFileSync(FILES[name], JSON.stringify(records, null, 2));
}

function insert(name, record) {
  const records = readAll(name);
  const withId = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...record };
  records.push(withId);
  writeAll(name, records);
  return withId;
}

function find(name, predicate) {
  return readAll(name).find(predicate) || null;
}

function findAll(name, predicate) {
  const records = readAll(name);
  return predicate ? records.filter(predicate) : records;
}

function update(name, id, patch) {
  const records = readAll(name);
  const idx = records.findIndex((r) => r.id === id);
  if (idx === -1) return null;
  records[idx] = { ...records[idx], ...patch };
  writeAll(name, records);
  return records[idx];
}

module.exports = { readAll, writeAll, insert, find, findAll, update };
