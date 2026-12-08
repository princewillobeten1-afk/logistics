import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LOGISTICS_LOCAL_STORE_PATH = join(
  tmpdir(),
  "logistics-simulation-sandbox.json",
);
