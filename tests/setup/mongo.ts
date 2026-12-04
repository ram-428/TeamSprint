import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { TestProject } from 'vitest/node';

declare module 'vitest' { export interface ProvidedContext { mongoUri: string } }

/** Uses a MongoDB already installed on Windows, so the first run does not download one. Elsewhere it is downloaded once. */
function installedMongod(): string | undefined {
  const root = 'C:/Program Files/MongoDB/Server';
  if (process.platform !== 'win32' || !fs.existsSync(root)) return undefined;
  // Only use one that actually starts: some versions crash on older Windows builds, and then a download is the better choice.
  const runs = (p: string) => fs.existsSync(p) && spawnSync(p, ['--version'], { timeout: 15000 }).status === 0;
  return fs.readdirSync(root).sort((a, b) => parseFloat(b) - parseFloat(a)).map((v) => `${root}/${v}/bin/mongod.exe`).find(runs);
}

/** Starts one throw-away MongoDB (random port, temporary folder) for the whole test run. */
export default async function setup(project: TestProject) {
  const systemBinary = process.env.MONGOMS_SYSTEM_BINARY || installedMongod();
  const mongo = await MongoMemoryServer.create(systemBinary ? { binary: { systemBinary, checkMD5: false } } : {});
  project.provide('mongoUri', mongo.getUri());
  return async () => { await mongo.stop(); };
}
