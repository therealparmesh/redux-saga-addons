import { describe, expect, test } from "bun:test";

import { channel, END, runSaga, stdChannel } from "redux-saga";
import { all, cancelled, put } from "redux-saga/effects";

import { takeLatestPerKey, takeLeadingPerKey } from "../src/index.js";

function deferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}

function createRuntime(root) {
  const sagaChannel = stdChannel();
  const errors = [];
  const task = runSaga(
    {
      channel: sagaChannel,
      dispatch(action) {
        sagaChannel.put(action);
        return action;
      },
      getState() {
        return undefined;
      },
      onError(error) {
        errors.push(error);
      },
    },
    root,
  );

  return {
    dispatch(action) {
      sagaChannel.put(action);
    },
    errors,
    task,
  };
}

async function cancelRuntime(runtime) {
  runtime.task.cancel();
  await runtime.task.toPromise();
}

describe("takeLatestPerKey", () => {
  test("cancels only the previous worker with the same key", async () => {
    const starts = [];
    const completions = [];
    const cancellations = [];
    const first = deferred();
    const second = deferred();
    const other = deferred();

    function* worker(prefix, action) {
      starts.push(`${prefix}:${action.id}`);

      try {
        yield action.gate.promise;
        completions.push(action.id);
      } finally {
        if (yield cancelled()) {
          cancellations.push(action.id);
        }
      }
    }

    const runtime = createRuntime(function* root() {
      yield takeLatestPerKey("WORK", worker, (action) => action.key, "start");
    });

    runtime.dispatch({ type: "WORK", id: "first", key: "same", gate: first });
    runtime.dispatch({ type: "WORK", id: "other", key: "other", gate: other });
    runtime.dispatch({ type: "WORK", id: "second", key: "same", gate: second });

    expect(starts).toEqual(["start:first", "start:other", "start:second"]);
    expect(cancellations).toEqual(["first"]);

    second.resolve();
    other.resolve();
    await flushPromises();

    expect(completions).toEqual(["second", "other"]);
    expect(cancellations).toEqual(["first"]);
    await cancelRuntime(runtime);
  });

  test("captures a same-turn burst without dropping differently keyed actions", async () => {
    const starts = [];
    const never = new Promise(() => {});

    function* worker(action) {
      starts.push(action.key);
      yield never;
    }

    const runtime = createRuntime(function* root() {
      yield takeLatestPerKey("WORK", worker, (action) => action.key);
      yield all([put({ type: "WORK", key: "first" }), put({ type: "WORK", key: "second" })]);
    });

    expect(starts).toEqual(["first", "second"]);
    await cancelRuntime(runtime);
  });

  test("keeps replacement tasks registered across repeated cancellation", async () => {
    const starts = [];
    const cancellations = [];
    const gates = [deferred(), deferred(), deferred()];

    function* worker(action) {
      starts.push(action.id);

      try {
        yield action.gate.promise;
      } finally {
        if (yield cancelled()) {
          cancellations.push(action.id);
        }
      }
    }

    const runtime = createRuntime(function* root() {
      yield takeLatestPerKey("WORK", worker, (action) => action.key);
    });

    gates.forEach((gate, id) => {
      runtime.dispatch({ type: "WORK", key: "same", id, gate });
    });

    expect(starts).toEqual([0, 1, 2]);
    expect(cancellations).toEqual([0, 1]);
    await cancelRuntime(runtime);
    expect(cancellations).toEqual([0, 1, 2]);
  });
});

describe("takeLeadingPerKey", () => {
  test("ignores a busy key while allowing other keys", async () => {
    const starts = [];
    const first = deferred();
    const other = deferred();
    const next = deferred();

    function* worker(action) {
      starts.push(action.id);
      yield action.gate.promise;
    }

    const runtime = createRuntime(function* root() {
      yield takeLeadingPerKey("WORK", worker, (action) => action.key);
    });

    runtime.dispatch({ type: "WORK", id: "first", key: "same", gate: first });
    runtime.dispatch({ type: "WORK", id: "ignored", key: "same", gate: next });
    runtime.dispatch({ type: "WORK", id: "other", key: "other", gate: other });

    expect(starts).toEqual(["first", "other"]);

    first.resolve();
    await flushPromises();
    runtime.dispatch({ type: "WORK", id: "next", key: "same", gate: next });

    expect(starts).toEqual(["first", "other", "next"]);
    await cancelRuntime(runtime);
  });

  test("removes synchronously completed tasks", async () => {
    const starts = [];

    function worker(action) {
      starts.push(action.id);
    }

    const runtime = createRuntime(function* root() {
      yield takeLeadingPerKey("WORK", worker, (action) => action.key);
    });

    runtime.dispatch({ type: "WORK", id: "first", key: "same" });
    runtime.dispatch({ type: "WORK", id: "second", key: "same" });

    expect(starts).toEqual(["first", "second"]);
    await cancelRuntime(runtime);
  });
});

describe("key behavior", () => {
  test("supports arbitrary key identity without prototype collisions", async () => {
    const firstObject = {};
    const secondObject = {};
    const symbol = Symbol("key");
    const keys = [
      "__proto__",
      "constructor",
      "toString",
      undefined,
      null,
      false,
      0,
      "",
      Number.NaN,
      1,
      "1",
      firstObject,
      secondObject,
      symbol,
    ];
    const starts = [];
    const never = new Promise(() => {});

    function* worker(action) {
      starts.push(action.id);
      yield never;
    }

    const runtime = createRuntime(function* root() {
      yield takeLeadingPerKey("WORK", worker, (action) => action.key);
    });

    keys.forEach((key, id) => {
      runtime.dispatch({ type: "WORK", id, key });
    });
    runtime.dispatch({ type: "WORK", id: "duplicate", key: firstObject });

    expect(starts).toEqual(keys.map((_, id) => id));
    expect(runtime.errors).toEqual([]);
    await cancelRuntime(runtime);
  });

  test("rejects asynchronous key selectors instead of reordering actions", async () => {
    const runtime = createRuntime(function* root() {
      yield takeLatestPerKey(
        "WORK",
        function* worker() {},
        async () => "key",
      );
    });
    const result = runtime.task.toPromise().catch((error) => error);

    runtime.dispatch({ type: "WORK" });

    const error = await result;
    expect(error).toBeInstanceOf(TypeError);
    expect(error.message).toBe("keySelector must return a key synchronously");
    expect(runtime.errors).toEqual([error]);
  });
});

describe("watcher lifecycle", () => {
  test("supports channels and preserves worker argument order", async () => {
    const input = channel();
    const calls = [];

    function worker(first, second, item) {
      calls.push([first, second, item]);
    }

    const task = runSaga({}, function* root() {
      yield takeLatestPerKey(input, worker, (item) => item.key, "a", "b");
    });

    const item = { key: "key", value: 1 };
    input.put(item);
    input.close();
    await task.toPromise();

    expect(calls).toEqual([["a", "b", item]]);
  });

  test("cancels active workers and stops accepting actions", async () => {
    const starts = [];
    const cancellations = [];
    const never = new Promise(() => {});
    let watcherTask;

    function* worker(action) {
      starts.push(action.id);

      try {
        yield never;
      } finally {
        if (yield cancelled()) {
          cancellations.push(action.id);
        }
      }
    }

    const runtime = createRuntime(function* root() {
      watcherTask = yield takeLatestPerKey("WORK", worker, (action) => action.key);
    });

    runtime.dispatch({ type: "WORK", id: "active", key: "key" });
    watcherTask.cancel();
    await watcherTask.toPromise();
    await runtime.task.toPromise();
    runtime.dispatch({ type: "WORK", id: "late", key: "key" });

    expect(starts).toEqual(["active"]);
    expect(cancellations).toEqual(["active"]);
  });

  test("terminates cleanly on END", async () => {
    const starts = [];
    const runtime = createRuntime(function* root() {
      yield takeLeadingPerKey(
        "WORK",
        function worker() {
          starts.push(true);
        },
        () => "key",
      );
    });

    runtime.dispatch(END);
    await runtime.task.toPromise();
    runtime.dispatch({ type: "WORK" });

    expect(starts).toEqual([]);
    expect(runtime.task.isRunning()).toBe(false);
  });

  test("propagates worker errors through attached task semantics", async () => {
    const failure = new Error("worker failed");
    const runtime = createRuntime(function* root() {
      yield takeLeadingPerKey(
        "WORK",
        function worker() {
          throw failure;
        },
        () => "key",
      );
    });
    const result = runtime.task.toPromise().catch((error) => error);

    runtime.dispatch({ type: "WORK" });

    expect(await result).toBe(failure);
    expect(runtime.errors).toEqual([failure]);
  });

  test("validates workers and key selectors when creating effects", () => {
    expect(() => takeLatestPerKey("WORK", null, () => "key")).toThrow("worker must be a function");
    expect(() => takeLeadingPerKey("WORK", function* worker() {}, null)).toThrow(
      "keySelector must be a function",
    );
  });
});
