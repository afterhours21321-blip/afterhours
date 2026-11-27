const assert = require("node:assert/strict");
const { mkdtempSync: make_temp_directory, rmSync: remove_path } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");
const { acquire_instance_lock } = require("../src/services/instance_lock");

test("a second instance in the same installation is blocked until the lock is released", context => {
  const directory = make_temp_directory(join(tmpdir(), "afterhours-instance-"));
  const path = join(directory, "data", "instance_lock.sqlite");
  const release = acquire_instance_lock(path);
  context.after(() => {
    release();
    remove_path(directory, { recursive: true, force: true });
  });

  assert.throws(() => acquire_instance_lock(path), { code: "AFTERHOURS_ALREADY_RUNNING" });
  release();
  const release_reopened = acquire_instance_lock(path);
  release_reopened();
});
