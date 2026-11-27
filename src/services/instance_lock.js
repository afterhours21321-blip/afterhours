const { mkdirSync: mkdir_sync } = require("node:fs");
const { dirname } = require("node:path");
const { DatabaseSync: database_sync } = require("node:sqlite");

function acquire_instance_lock(path) {
  mkdir_sync(dirname(path), { recursive: true });
  const database = new database_sync(path);
  try {
    database.exec("PRAGMA busy_timeout = 0; BEGIN IMMEDIATE;");
  } catch (error) {
    database.close();
    if ([5, 6].includes(error.errcode & 255)) {
      const lock_error = new Error("Afterhours is already running from this folder. Stop the existing instance before starting another.");
      lock_error.code = "AFTERHOURS_ALREADY_RUNNING";
      throw lock_error;
    }
    throw error;
  }

  let released = false;
  return () => {
    if (released) return;
    database.close();
    released = true;
  };
}

module.exports = { acquire_instance_lock };
