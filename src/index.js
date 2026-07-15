import { cancel, fork, join, takeEvery } from "redux-saga/effects";

function assertFunction(value, name) {
  if (typeof value !== "function") {
    throw new TypeError(`${name} must be a function`);
  }
}

function selectKey(keySelector, item) {
  const key = keySelector(item);

  if (
    key !== null &&
    (typeof key === "object" || typeof key === "function") &&
    typeof key.then === "function"
  ) {
    throw new TypeError("keySelector must return a key synchronously");
  }

  return key;
}

function* trackTask(tasks, key, task) {
  try {
    yield join(task);
  } finally {
    if (tasks.get(key) === task) {
      tasks.delete(key);
    }
  }
}

function* runLatestPerKey(tasks, worker, keySelector, args, item) {
  const key = selectKey(keySelector, item);
  const previousTask = tasks.get(key);

  if (previousTask?.isRunning()) {
    yield cancel(previousTask);
  }

  const task = yield fork(worker, ...args, item);
  tasks.set(key, task);
  yield* trackTask(tasks, key, task);
}

function* watchLatestPerKey(patternOrChannel, worker, keySelector, args) {
  const tasks = new Map();
  yield takeEvery(patternOrChannel, runLatestPerKey, tasks, worker, keySelector, args);
}

function* runLeadingPerKey(tasks, worker, keySelector, args, item) {
  const key = selectKey(keySelector, item);
  const previousTask = tasks.get(key);

  if (previousTask?.isRunning()) {
    return;
  }

  const task = yield fork(worker, ...args, item);
  tasks.set(key, task);
  yield* trackTask(tasks, key, task);
}

function* watchLeadingPerKey(patternOrChannel, worker, keySelector, args) {
  const tasks = new Map();
  yield takeEvery(patternOrChannel, runLeadingPerKey, tasks, worker, keySelector, args);
}

export function takeLatestPerKey(patternOrChannel, worker, keySelector, ...args) {
  assertFunction(worker, "worker");
  assertFunction(keySelector, "keySelector");

  return fork(watchLatestPerKey, patternOrChannel, worker, keySelector, args);
}

export function takeLeadingPerKey(patternOrChannel, worker, keySelector, ...args) {
  assertFunction(worker, "worker");
  assertFunction(keySelector, "keySelector");

  return fork(watchLeadingPerKey, patternOrChannel, worker, keySelector, args);
}
