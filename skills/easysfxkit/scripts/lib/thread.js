"use strict";

// One function of the kit's in a thread of its own. A stop (Ctrl-C, or the
// signal a supervisor sends) is heard only while the main thread is free, so
// work that holds it for more than a moment and cannot be cut into blocks
// (breathe.js) runs here, and the main thread waits for it.

const path = require("node:path");
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");

if (!isMainThread && workerData && workerData.easysfxkit) {
  const { file, name, args } = workerData.easysfxkit;
  Promise.resolve(require(path.join(__dirname, file))[name](...args)).then((result) => parentPort.postMessage(result));
}

// What `name`, a function `file` in this folder exports, gives for `args`,
// which are copied to the thread, but for the buffers in `transfer`, which are
// handed over: the caller cannot use them after. An error of the function is
// the call's.
function inThread(file, name, args, transfer = []) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { easysfxkit: { file, name, args } }, transferList: transfer });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", (code) => reject(new Error(`A part of the work stopped before its end (exit ${code})`)));
  });
}

module.exports = { inThread };
